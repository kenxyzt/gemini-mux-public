// E2E live: launch app hasil build dengan data dir scratch + remote debugging, drive via CDP.
// Butuh cookie JSON buat seed akun: env E2E_COOKIE_JSON (path file cookie.json / export Cookie-Editor).
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const electronExe = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe')
const port = Number(process.env.E2E_PORT || 9224)
const gwPort = Number(process.env.E2E_GATEWAY_PORT || 18791)
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'geminimux-e2e-'))
const shots = path.join(root, 'tests', 'e2e-shots')
fs.mkdirSync(shots, { recursive: true })
const cookiePath = process.env.E2E_COOKIE_JSON || ''
if (!cookiePath || !fs.existsSync(cookiePath)) {
  console.error('E2E_COOKIE_JSON belum di-set / file gak ada — isi path cookie JSON akun Gemini (export Cookie-Editor / cookie.json).')
  process.exit(2)
}
// Seed vault kosong dengan port gateway sendiri (biar gak bentrok sama instance asli yang lagi jalan)
fs.writeFileSync(
  path.join(dataDir, 'vault.json'),
  JSON.stringify({ version: 1, accounts: [], apiKeys: [], settings: { gatewayPort: gwPort, autoStart: false, temporaryChats: false }, stats: {} })
)

const results = []
let failed = 0
function check(name, cond, extra = '') {
  const ok = !!cond
  if (!ok) failed++
  results.push({ name, ok, extra })
  console.log(`${ok ? 'PASS' : 'FAIL'} - ${name}${extra ? ' :: ' + extra : ''}`)
}

const child = spawn(electronExe, ['.'], {
  cwd: root,
  env: { ...process.env, GEMINIMUX_DATA_DIR: dataDir, GEMINIMUX_DEBUG_PORT: String(port) },
  stdio: 'ignore'
})

async function waitFor(fn, timeoutMs = 30000, every = 400) {
  const end = Date.now() + timeoutMs
  let last = ''
  while (Date.now() < end) {
    try {
      const v = await fn()
      if (v) return v
    } catch (e) {
      last = String(e?.message || e)
    }
    await sleep(every)
  }
  throw new Error('timeout: ' + last)
}

let ws = null
let seq = 0
const pending = new Map()
function send(method, params = {}) {
  const id = ++seq
  return new Promise((resolve) => {
    pending.set(id, resolve)
    ws.send(JSON.stringify({ id, method, params }))
  })
}
async function ev(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.result?.exceptionDetails) {
    throw new Error('eval: ' + String(r.result.exceptionDetails.exception?.description || JSON.stringify(r.result.exceptionDetails)).slice(0, 500))
  }
  return r.result?.result?.value
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' })
  const file = path.join(shots, name)
  fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'))
  return file
}
async function setTextarea(selector, text) {
  await ev(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
    set.call(el, ${JSON.stringify(text)})
    el.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
}

async function main() {
  const target = await waitFor(async () => {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
    return list.find((t) => t.type === 'page' && (String(t.url).includes('index.html') || t.title === 'GeminiMux'))
  }, 30000, 500)
  ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((res, rej) => {
    ws.addEventListener('open', res)
    ws.addEventListener('error', rej)
  })
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m)
      pending.delete(m.id)
    }
  })

  await sleep(1200)
  await waitFor(() => ev('typeof window.geminimux === "object"'), 20000, 300)
  check('preload API kebaca di renderer', true)

  const s0 = await ev('window.geminimux.getState()')
  check('gateway jalan di state awal', s0.gateway.running === true, s0.gateway.baseUrl)
  check('state awal kosong (akun 0, key 0)', s0.accounts.length === 0 && s0.apiKeys.length === 0)
  await shot('01-empty.png')

  await ev(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Tambah Akun')).click()`)
  await sleep(400)
  check('modal Tambah Akun kebuka', (await ev(`!!document.querySelector('.modal')`)) === true)
  await shot('02-add-modal.png')
  await ev(`document.querySelector('.modal-backdrop').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`)
  await sleep(300)
  check('modal ketutup lewat backdrop', (await ev(`!!document.querySelector('.modal')`)) === false)

  // --- import akun dari cookie.json ---
  const cookieJson = fs.readFileSync(cookiePath, 'utf8')
  const info = await ev(`window.geminimux.importAccount({ label: 'Akun Uji', cookieJson: ${JSON.stringify(cookieJson)} })`)
  check('import cookie -> loggedIn', info.loggedIn === true, info.loggedIn ? 'ok' : 'gagal login')
  const expectedEmail = process.env.E2E_EMAIL || ''
  const gotEmail = String(info.email || '')
  const emailOk = expectedEmail ? gotEmail === expectedEmail : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(gotEmail)
  check('email akun kebaca dari cookie', emailOk, expectedEmail ? 'cocok dengan E2E_EMAIL: ' + emailOk : 'format email valid: ' + emailOk)

  const st = await waitFor(async () => {
    const s = await ev('window.geminimux.getState()')
    const a = s.accounts[0]
    return a && a.engine && a.engine.healthy ? s : null
  }, 45000, 700)
  check('engine sidecar sehat', st.accounts[0].engine.healthy === true, 'port ' + st.accounts[0].engine.port)
  await shot('03-account-ready.png')

  await ev(`window.geminimux.selectAccount(${JSON.stringify(info.id)})`)
  await sleep(1200)
  const s2 = await ev('window.geminimux.getState()')
  check('selectAccount -> activeAccountId', s2.activeAccountId === info.id)

  // --- API key + gateway HTTP ---
  const k = await ev(`window.geminimux.createKey({ label: 'e2e', hourlyLimit: 50, dailyLimit: 200 })`)
  check('createKey -> secret gm_', typeof k.key === 'string' && k.key.startsWith('gm_'))
  const base = s0.gateway.baseUrl.replace(/\/$/, '')
  const H = { authorization: 'Bearer ' + k.key }

  check('GET /v1/models tanpa key -> 401', (await fetch(base + '/models')).status === 401)
  const r1 = await fetch(base + '/models', { headers: H })
  const models = await r1.json()
  check('GET /v1/models -> 200 + gemini-4-argon', r1.status === 200 && models.data.some((m) => m.id === 'gemini-4-argon'))

  const chatBody = { model: 'gemini-4-argon', messages: [{ role: 'user', content: 'Reply with exactly one word: E2E-OK' }] }
  const t0 = Date.now()
  const rc = await fetch(base + '/chat/completions', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(chatBody) })
  const cj = await rc.json()
  const ctext = cj?.choices?.[0]?.message?.content || ''
  check('chat completion non-stream -> E2E-OK', rc.status === 200 && ctext.includes('E2E-OK'), `${Date.now() - t0} ms`)

  const rs = await fetch(base + '/chat/completions', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ ...chatBody, stream: true }) })
  const stext = await rs.text()
  check(
    'chat completion stream (SSE)',
    rs.status === 200 && String(rs.headers.get('content-type')).includes('text/event-stream') && stext.includes('data:') && stext.includes('[DONE]')
  )

  const ru = await fetch(base + '/usage', { headers: H })
  const uj = await ru.json()
  check('GET /v1/usage -> counter & pool', ru.status === 200 && uj.key.limits.hourUsed >= 2 && uj.pool.ready >= 1, JSON.stringify(uj.key.limits))

  // --- Playground streaming lewat IPC (window.geminimux.playground + onPlayEvent) ---
  const ps = await ev(`(async () => {
    const requestId = 'e2e-' + Date.now()
    let deltas = ''
    const off = window.geminimux.onPlayEvent((e) => { if (e.requestId === requestId) deltas += e.text })
    const r = await window.geminimux.playground({ requestId, model: 'gemini-4-argon', accountId: null, messages: [{ role: 'user', content: 'Reply with exactly one word: STREAM-OK' }] })
    off()
    return { ok: r.ok, text: r.text, deltas, deltasKe: deltas.length > 0, match: String(r.text).includes('STREAM-OK') }
  })()`)
  check(
    'playground streaming IPC: delta events + hasil akhir',
    ps && ps.ok === true && ps.deltasKe === true && ps.match === true,
    JSON.stringify(ps).slice(0, 140)
  )

  // --- Cancel di tengah jalan (tombol "Hentikan") ---
  const pc = await ev(`(async () => {
    const requestId = 'cancel-' + Date.now()
    const p = window.geminimux.playground({ requestId, model: 'gemini-4-argon', accountId: null, messages: [{ role: 'user', content: 'Hitung angka 1 sampai 50, satu per baris.' }] })
    await new Promise((r) => setTimeout(r, 400))
    const cancelled = await window.geminimux.cancelRun(requestId)
    const res = await p
    const again = await window.geminimux.cancelRun(requestId)
    return { cancelled, ok: res.ok, error: res.error, again }
  })()`)
  check(
    'cancelRun: playground dibatalkan di tengah jalan',
    pc && pc.cancelled === true && pc.ok === false && pc.error === 'dibatalkan' && pc.again === false,
    JSON.stringify(pc)
  )

  // --- MCP server: tools/call gemini_ask lewat gateway ---
  const mcp = spawn(process.execPath, [path.join(root, 'mcp', 'geminimux-mcp.mjs')], {
    env: { ...process.env, GEMINIMUX_KEY: k.key, GEMINIMUX_URL: base },
    stdio: ['pipe', 'pipe', 'inherit']
  })
  const mcpLines = []
  readline.createInterface({ input: mcp.stdout }).on('line', (l) => mcpLines.push(l))
  const sendMcp = (o) => mcp.stdin.write(JSON.stringify(o) + '\n')
  sendMcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } } })
  sendMcp({ jsonrpc: '2.0', method: 'notifications/initialized' })
  sendMcp({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'gemini_ask', arguments: { prompt: 'Reply with exactly one word: MCP-OK' } } })
  const mcpRes = await waitFor(
    () => {
      const m = mcpLines
        .map((l) => {
          try {
            return JSON.parse(l)
          } catch {
            return null
          }
        })
        .find((x) => x && x.id === 2)
      return m || null
    },
    90000,
    300
  ).catch(() => null)
  const mcpText = mcpRes?.result?.content?.[0]?.text || ''
  check('MCP gemini_ask (stdio) -> MCP-OK via gateway', mcpText.includes('MCP-OK'), mcpText.slice(0, 80))
  mcp.kill()

  // --- Panel via UI modal ---
  await ev(`[...document.querySelectorAll('.topbar button')].find(b => b.textContent.includes('Panel')).click()`)
  await sleep(350)
  check('modal Panel kebuka', (await ev(`!!document.querySelector('.modal')`)) === true)
  await setTextarea('.modal textarea', 'Reply with exactly one word: PANEL-OK')
  await sleep(150)
  await shot('05-panel-modal.png')
  await ev(`[...document.querySelectorAll('.modal button')].find(b => b.textContent.includes('Jalankan Panel')).click()`)
  const panelDone = await waitFor(
    () => ev(`document.querySelectorAll('.modal .judge-card').length`),
    120000,
    800
  ).catch(() => 0)
  const panelText = await ev(`document.querySelector('.modal')?.innerText || ''`)
  check('panel UI: jawaban + juri muncul', panelDone >= 1 && panelText.includes('JURI'), `judgeCards=${panelDone}`)
  await shot('06-panel-result.png')
  await ev(`document.querySelector('.modal .icon-btn').click()`)
  await sleep(300)
  check('modal Panel ketutup', (await ev(`!!document.querySelector('.modal')`)) === false)

  // --- Ruang Grup via IPC langsung ---
  const gr = await ev(`window.geminimux.groupRun({ model: 'gemini-4-argon', topic: 'Sebutkan satu manfaat API dalam 1 kalimat', accountIds: [${JSON.stringify(info.id)}], rounds: 1, summarize: true })`)
  check(
    'groupRun: 1 giliran + ringkasan',
    Array.isArray(gr.turns) && gr.turns.length === 1 && gr.turns[0].ok === true && !!gr.final && gr.final.ok === true,
    `turns=${gr.turns?.length}`
  )

  // --- rate limit ---
  const k2 = await ev(`window.geminimux.createKey({ label: 'limit-test', hourlyLimit: 1, dailyLimit: 0 })`)
  const H2 = { authorization: 'Bearer ' + k2.key, 'content-type': 'application/json' }
  const l1 = await fetch(base + '/chat/completions', { method: 'POST', headers: H2, body: JSON.stringify({ model: 'gemini-4-argon', messages: [{ role: 'user', content: 'Reply with exactly one word: LIMIT-OK' }] }) })
  const l2 = await fetch(base + '/chat/completions', { method: 'POST', headers: H2, body: JSON.stringify({ model: 'gemini-4-argon', messages: [{ role: 'user', content: 'Reply with exactly one word: LIMIT-OK' }] }) })
  const l2j = await l2.json().catch(() => ({}))
  check(
    'rate limit: request ke-2 -> 429 key_rate_limited + Retry-After',
    l1.status === 200 && l2.status === 429 && l2j?.error?.message === 'key_rate_limited' && !!l2.headers.get('retry-after'),
    `first=${l1.status} second=${l2.status}`
  )

  // --- scope API key: endpoint & model enforcement ---
  const ks = await ev(`window.geminimux.createKey({ label: 'scope-test', models: ['gemini-helium'], endpoints: ['chat'] })`)
  const HS = { authorization: 'Bearer ' + ks.key, 'content-type': 'application/json' }
  const sp1 = await fetch(base + '/panel', {
    method: 'POST',
    headers: HS,
    body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] })
  })
  const sp1j = await sp1.json().catch(() => ({}))
  check(
    'scope: key chat-only ditolak di /v1/panel (403 endpoint_not_allowed)',
    sp1.status === 403 && sp1j?.error?.type === 'endpoint_not_allowed',
    `status=${sp1.status}`
  )
  const sm1 = await fetch(base + '/chat/completions', {
    method: 'POST',
    headers: HS,
    body: JSON.stringify({ model: 'gemini-4-argon', messages: [{ role: 'user', content: 'hi' }] })
  })
  const sm1j = await sm1.json().catch(() => ({}))
  check(
    'scope: model di luar scope ditolak (403 model_not_allowed)',
    sm1.status === 403 && sm1j?.error?.type === 'model_not_allowed',
    `status=${sm1.status}`
  )
  const mm = await fetch(base + '/models', { headers: HS })
  const mmj = await mm.json().catch(() => ({}))
  check(
    'scope: /v1/models cuma model yang diizinkan',
    mm.status === 200 && Array.isArray(mmj.data) && mmj.data.length === 1 && mmj.data[0].id === 'gemini-helium',
    'ids=' + (mmj.data || []).map((m) => m.id).join(',')
  )

  // --- v0.5.0: roster dinamis + validasi model + pin akun ---
  const sRoster = await waitFor(async () => {
    const stt = await ev('window.geminimux.getState()')
    return stt.models && stt.models.length >= 6 && stt.accounts[0]?.modelCount > 0 ? stt : null
  }, 10000, 400).catch(() => null)
  check(
    'roster: state.models dari engine (>= 6) + tier & modelCount akun',
    !!sRoster && (sRoster.models?.length || 0) >= 6 && !!sRoster.accounts[0].tier && sRoster.accounts[0].modelCount > 6,
    `models=${sRoster?.models?.length} tier=${sRoster?.accounts?.[0]?.tier} count=${sRoster?.accounts?.[0]?.modelCount}`
  )
  const rm = await fetch(base + '/models', { headers: H })
  const rmj = await rm.json().catch(() => ({}))
  const rmIds = (rmj.data || []).map((m) => m.id)
  check('GET /v1/models pakai roster engine (neon + helium ada)', rmIds.includes('gemini-4-neon') && rmIds.includes('gemini-helium'), rmIds.slice(0, 8).join(','))
  const badModel = await fetch(base + '/chat/completions', {
    method: 'POST',
    headers: { ...H, 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'model-ngawur-xyz', messages: [{ role: 'user', content: 'hi' }] })
  })
  const badModelJ = await badModel.json().catch(() => ({}))
  check('model gak ada di roster -> 400 model_not_found', badModel.status === 400 && badModelJ?.error?.type === 'model_not_found', `status=${badModel.status}`)

  const pinOk = await fetch(base + '/chat/completions', {
    method: 'POST',
    headers: { ...H, 'content-type': 'application/json', 'x-geminimux-account': 'Akun Uji' },
    body: JSON.stringify({ model: 'gemini-4-neon', messages: [{ role: 'user', content: 'Reply with exactly one word: PIN-OK' }] })
  })
  const pinJ = await pinOk.json().catch(() => ({}))
  check('X-GeminiMux-Account pin -> 200 + PIN-OK', pinOk.status === 200 && String(pinJ?.choices?.[0]?.message?.content || '').includes('PIN-OK'), `status=${pinOk.status}`)
  const pinBad = await fetch(base + '/chat/completions', {
    method: 'POST',
    headers: { ...H, 'content-type': 'application/json', 'x-geminimux-account': 'akun-hantu' },
    body: JSON.stringify({ model: 'gemini-4-neon', messages: [{ role: 'user', content: 'hi' }] })
  })
  const pinBadJ = await pinBad.json().catch(() => ({}))
  check('pin akun gak ada -> 400 account_not_found', pinBad.status === 400 && pinBadJ?.error?.type === 'account_not_found', `status=${pinBad.status}`)

  // --- Anthropic /v1/messages (x-api-key) ---
  const am = await fetch(base + '/messages', {
    method: 'POST',
    headers: { 'x-api-key': k.key, 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-4-neon', max_tokens: 64, messages: [{ role: 'user', content: 'Reply with exactly one word: ANTH-OK' }] })
  })
  const amJ = await am.json().catch(() => ({}))
  check('/v1/messages (Anthropic) non-stream -> 200 + ANTH-OK', am.status === 200 && amJ?.type === 'message' && String(amJ?.content?.[0]?.text || '').includes('ANTH-OK'), `status=${am.status}`)
  const ams = await fetch(base + '/messages', {
    method: 'POST',
    headers: { 'x-api-key': k.key, 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-4-neon', max_tokens: 64, stream: true, messages: [{ role: 'user', content: 'Reply with exactly one word: ANTH-SSE' }] })
  })
  const amsText = await ams.text()
  check(
    '/v1/messages stream -> SSE Anthropic (message_start / content_block_delta / message_stop)',
    ams.status === 200 && amsText.includes('event: message_start') && amsText.includes('content_block_delta') && amsText.includes('message_stop'),
    `status=${ams.status}`
  )

  // --- OpenAI /v1/responses ---
  const rp = await fetch(base + '/responses', {
    method: 'POST',
    headers: { ...H, 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-4-neon', input: 'Reply with exactly one word: RESP-OK' })
  })
  const rpJ = await rp.json().catch(() => ({}))
  check(
    '/v1/responses non-stream -> 200 + RESP-OK',
    rp.status === 200 && rpJ?.object === 'response' && String(rpJ?.output_text || rpJ?.output?.[0]?.content?.[0]?.text || '').includes('RESP-OK'),
    `status=${rp.status}`
  )

  // --- JSON mode (response_format json_object) ---
  const jr = await fetch(base + '/chat/completions', {
    method: 'POST',
    headers: { ...H, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'gemini-4-neon',
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: 'Balas HANYA JSON: {"status":"json-ok","angka":42}' }]
    })
  })
  const jrJ = await jr.json().catch(() => ({}))
  let jsonOk = false
  try {
    const parsed = JSON.parse(String(jrJ?.choices?.[0]?.message?.content || '').replace(/^```(json)?\s*|\s*```$/g, ''))
    jsonOk = parsed?.status === 'json-ok' && parsed?.angka === 42
  } catch {
    jsonOk = false
  }
  check('response_format json_object -> konten JSON valid', jr.status === 200 && jsonOk, `status=${jr.status}`)

  // --- v0.6.0: cache respons ---
  await ev(`window.geminimux.updateSettings({ cacheTtlSec: 60 })`)
  const cacheBody = JSON.stringify({ model: 'gemini-4-neon', messages: [{ role: 'user', content: 'Reply with exactly one word: CACHE-OK' }] })
  const cc1 = await fetch(base + '/chat/completions', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: cacheBody })
  const cc1t = await cc1.text()
  const cc2 = await fetch(base + '/chat/completions', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: cacheBody })
  const cc2t = await cc2.text()
  check('cache respons: request identik kedua -> x-geminimux-cache: hit', cc1.status === 200 && cc2.status === 200 && cc2.headers.get('x-geminimux-cache') === 'hit' && cc1t === cc2t, `h=${cc2.headers.get('x-geminimux-cache')}`)
  await ev(`window.geminimux.updateSettings({ cacheTtlSec: 0 })`)

  // --- v0.6.0: tool calling OpenAI (forced -> tool_calls, lalu hasil tool -> jawaban normal) ---
  const wTool = {
    type: 'function',
    function: {
      name: 'get_weather',
      description: 'Ambil cuaca kota tertentu',
      parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] }
    }
  }
  const tResp = await fetch(base + '/chat/completions', {
    method: 'POST',
    headers: { ...H, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'gemini-4-neon',
      tools: [wTool],
      tool_choice: { type: 'function', function: { name: 'get_weather' } },
      messages: [{ role: 'user', content: 'Cek cuaca di Bogor sekarang.' }]
    })
  })
  const tJ = await tResp.json().catch(() => ({}))
  let toolArgs = {}
  try {
    toolArgs = JSON.parse(tJ?.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments || '{}')
  } catch {
    toolArgs = {}
  }
  check(
    'tools OpenAI: tool_choice wajib -> finish_reason tool_calls + nama & argumen valid',
    tResp.status === 200 &&
      tJ?.choices?.[0]?.finish_reason === 'tool_calls' &&
      tJ?.choices?.[0]?.message?.tool_calls?.[0]?.function?.name === 'get_weather' &&
      typeof toolArgs.city === 'string' &&
      toolArgs.city.toLowerCase().includes('bogor'),
    JSON.stringify(tJ?.choices?.[0]?.finish_reason) + ' ' + JSON.stringify(toolArgs)
  )
  const t2Resp = await fetch(base + '/chat/completions', {
    method: 'POST',
    headers: { ...H, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'gemini-4-neon',
      tools: [wTool],
      messages: [
        { role: 'user', content: 'Cek cuaca di Bogor sekarang.' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'call_e2e', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Bogor"}' } }] },
        { role: 'tool', tool_call_id: 'call_e2e', name: 'get_weather', content: '{"temp_c":24,"kondisi":"hujan ringan"}' }
      ]
    })
  })
  const t2J = await t2Resp.json().catch(() => ({}))
  const t2Text = String(t2J?.choices?.[0]?.message?.content || '')
  check(
    'tools OpenAI: hasil tool dikirim balik -> jawaban normal memakai data tool',
    t2Resp.status === 200 && t2J?.choices?.[0]?.finish_reason === 'stop' && t2Text.includes('24'),
    `finish=${t2J?.choices?.[0]?.finish_reason} text=${t2Text.slice(0, 60)}`
  )

  // --- v0.6.0: tool_use Anthropic ---
  const aToolResp = await fetch(base + '/messages', {
    method: 'POST',
    headers: { 'x-api-key': k.key, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'gemini-4-neon',
      max_tokens: 256,
      tools: [{ name: 'get_weather', description: 'Ambil cuaca kota tertentu', input_schema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } }],
      tool_choice: { type: 'tool', name: 'get_weather' },
      messages: [{ role: 'user', content: 'Cek cuaca di Bogor sekarang.' }]
    })
  })
  const aToolJ = await aToolResp.json().catch(() => ({}))
  const tu = Array.isArray(aToolJ?.content) ? aToolJ.content.find((b) => b?.type === 'tool_use') : null
  check(
    'tools Anthropic: /v1/messages -> stop_reason tool_use + block tool_use (input.city)',
    aToolResp.status === 200 && aToolJ?.stop_reason === 'tool_use' && tu?.name === 'get_weather' && String(tu?.input?.city || '').toLowerCase().includes('bogor'),
    `stop=${aToolJ?.stop_reason} block=${JSON.stringify(tu?.input || null)}`
  )

  // --- v0.6.0: Arena + Elo lokal ---
  const ar = await ev(`(async () => {
    const r = await window.geminimux.arenaRun({ requestId: 'e2e-arena', prompt: 'Hitung 17*23. Jawab satu angka saja.', modelA: 'gemini-4-neon', modelB: 'gemini-helium', judgeModel: 'gemini-4-neon', judge: true })
    let decided = r.winner
    if (!r.winner) {
      const ok = await window.geminimux.arenaDecide(r.id, 'a')
      decided = ok ? 'a' : null
    }
    const st = await window.geminimux.getState()
    return { r, decided, arena: st.arena }
  })()`)
  const ra = ar?.r
  const rateA = ar?.arena?.ratings?.['gemini-4-neon']?.rating
  const rateB = ar?.arena?.ratings?.['gemini-helium']?.rating
  check(
    'arena: 2 model jawab + juri + Elo tersimpan di state.arena',
    ra?.object === 'arena' &&
      ra?.answers?.length === 2 &&
      ra.answers.every((a) => a.ok) &&
      !!ra?.judge?.ok &&
      !!ar?.decided &&
      (ar.arena.matches || []).length >= 1 &&
      typeof rateA === 'number' &&
      typeof rateB === 'number' &&
      (ar.decided === 'draw' || rateA !== 1500 || rateB !== 1500),
    `winner=${ar?.decided} eloA=${rateA} eloB=${rateB} judge=${ra?.judge?.ok}`
  )

  // --- v0.6.0: bind host 0.0.0.0 (restart) lalu balik 127.0.0.1 ---
  await ev(`window.geminimux.updateSettings({ gatewayHost: '0.0.0.0' })`)
  await sleep(1200)
  const hostState = await waitFor(async () => {
    const st = await ev('window.geminimux.getState()')
    return st.gateway.running && st.gateway.host === '0.0.0.0' && st.settings.gatewayHost === '0.0.0.0' ? st : null
  }, 8000, 400).catch(() => null)
  const hostTry = await fetch(base + '/models', { headers: H }).catch(() => null)
  check('bind host 0.0.0.0 -> gateway restart & tetap reachable via 127.0.0.1', !!hostState && !!hostTry && hostTry.status === 200, `host=${hostState?.gateway?.host} status=${hostTry?.status}`)
  await ev(`window.geminimux.updateSettings({ gatewayHost: '127.0.0.1' })`)
  await sleep(1200)
  const hostBack = await waitFor(async () => {
    const st = await ev('window.geminimux.getState()')
    return st.gateway.running && st.gateway.host === '127.0.0.1' ? st : null
  }, 8000, 400).catch(() => null)
  check('bind host balik 127.0.0.1', !!hostBack, `host=${hostBack?.gateway?.host}`)

  // --- /metrics + updateKey/rotateKey ---
  const rootUrl = base.replace(/\/v1$/, '')
  const metRes = await fetch(rootUrl + '/metrics')
  const metJ = await metRes.json().catch(() => ({}))
  check('GET /metrics -> stats request + pool + accounts + queue/cache', metRes.status === 200 && metJ?.ok === true && metJ?.stats?.requests >= 3 && Array.isArray(metJ?.accounts) && metJ?.queue?.maxPerAccount === 2 && typeof metJ?.cache?.entries === 'number', `requests=${metJ?.stats?.requests}`)

  const ku = await ev(`(async () => {
    const c = await window.geminimux.createKey({ label: 'rotate-test', hourlyLimit: 5 })
    await window.geminimux.updateKey(c.id, { label: 'rotate-test', hourlyLimit: 9, dailyLimit: 20, models: ['gemini-helium'], endpoints: ['chat'] })
    const st1 = await window.geminimux.getState()
    const k1 = st1.apiKeys.find((x) => x.id === c.id)
    const newKey = await window.geminimux.rotateKey(c.id)
    const st2 = await window.geminimux.getState()
    const k2 = st2.apiKeys.find((x) => x.id === c.id)
    return { id: c.id, oldKey: c.key, newKey, k1, k2 }
  })()`)
  const oldTry = await fetch(rootUrl + '/v1/models', { headers: { authorization: 'Bearer ' + ku.oldKey } })
  const newTry = await fetch(rootUrl + '/v1/models', { headers: { authorization: 'Bearer ' + ku.newKey } })
  check(
    'updateKey (label/limit/scope) + rotateKey (key lama 401, baru 200)',
    ku.k1?.hourlyLimit === 9 &&
      ku.k1?.dailyLimit === 20 &&
      ku.k1?.scope?.models?.[0] === 'gemini-helium' &&
      ku.k1?.scope?.endpoints?.[0] === 'chat' &&
      ku.k2?.prefix === String(ku.newKey).slice(0, 8) &&
      ku.newKey !== ku.oldKey &&
      oldTry.status === 401 &&
      newTry.status === 200,
    `old=${oldTry.status} new=${newTry.status} prefix=${ku.k2?.prefix}`
  )
  await ev(`window.geminimux.deleteKey(${JSON.stringify(ku.id)})`)

  // --- Logs modal via UI (request inspector + engine log) ---
  await ev(`[...document.querySelectorAll('.topbar button')].find(b => b.textContent.includes('Logs')).click()`)
  await sleep(500)
  const logCount = await waitFor(() => ev(`document.querySelectorAll('.modal .log-row:not(.log-head)').length`), 8000, 300).catch(() => 0)
  const logText = (await ev(`document.querySelector('.modal')?.innerText || ''`)).toLowerCase()
  check(
    'Logs modal: request inspector live + stats + engine log kebaca',
    logCount >= 3 && logText.includes('chat/completions') && logText.includes('engine log') && logText.includes('p95') && logText.includes('per akun'),
    `rows=${logCount}`
  )
  await shot('08-logs.png')
  await ev(`document.querySelector('.modal .icon-btn').click()`)
  await sleep(300)

  // --- Settings modal: section baru + sparkline + Test koneksi ---
  await ev(`document.querySelector('.topbar button[aria-label="Pengaturan"]').click()`)
  await sleep(400)
  const setText = (await ev(`document.querySelector('.modal')?.innerText || ''`)).toLowerCase()
  const sparkCount = await ev(`document.querySelectorAll('.modal .spark').length`)
  check(
    'Settings: section baru (Discord/Update/Model default/Vault) + sparkline key',
    setText.includes('notif discord') &&
      setText.includes('update') &&
      setText.includes('model default per akun') &&
      setText.includes('vault') &&
      sparkCount >= 2,
    `sparks=${sparkCount}`
  )
  const gt = await ev(`window.geminimux.testGateway()`)
  check('testGateway: /v1/models 200 + jumlah model', gt && gt.ok === true && gt.status === 200 && gt.models >= 1, JSON.stringify(gt))
  await shot('09-settings.png')
  await ev(`document.querySelector('.modal .icon-btn').click()`)
  await sleep(300)

  // --- Quick Switcher via tombol topbar ---
  await ev(`[...document.querySelectorAll('.topbar button')].find(b => b.textContent.includes('Cari')).click()`)
  await sleep(350)
  const palCount = await ev(`document.querySelectorAll('.palette-item').length`)
  const palText = await ev(`document.querySelector('.modal')?.innerText || ''`)
  check('quick switcher: item akun + aksi muncul', palCount >= 5 && palText.includes('Playground') && palText.includes('Cari'), `items=${palCount}`)
  await ev(`document.querySelector('.modal .icon-btn').click()`)
  await sleep(250)

  // --- model default per akun via IPC ---
  const md = await ev(
    `window.geminimux.updateAccount(${JSON.stringify(info.id)}, { defaultModel: 'gemini-helium' }).then(() => window.geminimux.getState())`
  )
  check('defaultModel akun tersimpan', md?.accounts?.[0]?.defaultModel === 'gemini-helium', String(md?.accounts?.[0]?.defaultModel))
  await ev(`window.geminimux.updateAccount(${JSON.stringify(info.id)}, { defaultModel: null })`)

  // --- state akhir + screenshot hub ---
  const sEnd =
    (await waitFor(async () => {
      const stt = await ev('window.geminimux.getState()')
      return stt.accounts[0]?.loggedIn === true && stt.accounts[0]?.engine?.healthy === true && stt.apiKeys.length === 3 ? stt : null
    }, 20000, 500).catch(() => null)) || (await ev('window.geminimux.getState()'))
  check(
    'state akhir: 1 akun login, 3 key, engine sehat',
    sEnd.accounts.length === 1 && sEnd.accounts[0].loggedIn === true && sEnd.apiKeys.length === 3 && sEnd.accounts[0].engine.healthy === true,
    `accounts=${sEnd.accounts.length} loggedIn=${sEnd.accounts[0]?.loggedIn} healthy=${sEnd.accounts[0]?.engine?.healthy} keys=${sEnd.apiKeys.length}`
  )
  await ev(`window.geminimux.selectAccount(null)`)
  await sleep(500)
  await shot('07-final-hub.png')

  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks pass`)
  // quit app dengan rapi (biar engine sidecar ikut mati)
  await ev('window.geminimux.quitApp()').catch(() => {})
  await sleep(1500)
}

main()
  .catch((e) => {
    failed++
    console.error('E2E ERROR:', e?.message || e)
  })
  .finally(async () => {
    try {
      ws?.close()
    } catch {
      /* ignore */
    }
    try {
      child.kill()
    } catch {
      /* ignore */
    }
    await sleep(500)
    process.exit(failed ? 1 : 0)
  })
