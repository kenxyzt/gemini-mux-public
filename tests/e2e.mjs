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

  // --- Logs modal via UI (request inspector + engine log) ---
  await ev(`[...document.querySelectorAll('.topbar button')].find(b => b.textContent.includes('Logs')).click()`)
  await sleep(500)
  const logCount = await waitFor(() => ev(`document.querySelectorAll('.modal .log-row:not(.log-head)').length`), 8000, 300).catch(() => 0)
  const logText = (await ev(`document.querySelector('.modal')?.innerText || ''`)).toLowerCase()
  check(
    'Logs modal: request inspector keisi + engine log kebaca',
    logCount >= 3 && logText.includes('chat/completions') && logText.includes('engine log'),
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
  const sEnd = await ev('window.geminimux.getState()')
  check(
    'state akhir: 1 akun login, 3 key, engine sehat',
    sEnd.accounts.length === 1 && sEnd.accounts[0].loggedIn === true && sEnd.apiKeys.length === 3 && sEnd.accounts[0].engine.healthy === true,
    `keys=${sEnd.apiKeys.length}`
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
