// Unit test logika murni (src/main/core.ts) — compile via tsc lalu dijalankan tanpa Electron.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, 'tests', '.tmp-core')
fs.rmSync(outDir, { recursive: true, force: true })
const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
execFileSync(
  process.execPath,
  [
    tsc,
    'src/main/core.ts',
    'src/main/vaultfile.ts',
    'src/main/alerts.ts',
    '--outDir',
    outDir,
    '--rootDir',
    'src',
    '--module',
    'commonjs',
    '--target',
    'ES2022',
    '--skipLibCheck',
    '--types',
    'node'
  ],
  { cwd: root, stdio: 'inherit' }
)

function findFile(dir, name) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      const r = findFile(p, name)
      if (r) return r
    } else if (e.name === name) return p
  }
  return null
}

const require = createRequire(import.meta.url)
const core = require(findFile(outDir, 'core.js'))
const vaultfile = require(findFile(outDir, 'vaultfile.js'))
const alerts = require(findFile(outDir, 'alerts.js'))

let pass = 0
function test(name, fn) {
  fn()
  pass++
  console.log('ok -', name)
}

test('cookiesForEngine: filter domain, buang cookie sampah, map sameSite', () => {
  const raw = [
    { name: 'SID', value: 'a', domain: '.google.com', path: '/', session: false, expirationDate: 1900000000, sameSite: 'unspecified', secure: true, httpOnly: true },
    { name: 'SAPISID', value: 'b', domain: '.google.co.id', path: '/' },
    { name: 'OSID', value: 'c', domain: 'gemini.google.com', path: '/', hostOnly: true },
    { name: 'NID', value: 'd', domain: '.google.com', path: '/' },
    { name: '_ga', value: 'e', domain: '.google.com', path: '/' },
    { name: '__Secure-1PSID', value: 'f', domain: '.google.com', path: '/', sameSite: 'lax' }
  ]
  const out = core.cookiesForEngine(raw)
  assert.equal(out.length, 3)
  const names = out.map((c) => c.name).sort()
  assert.deepEqual(names, ['OSID', 'SID', '__Secure-1PSID'])
  assert.equal(out.find((c) => c.name === 'SID').sameSite, null)
  assert.equal(out.find((c) => c.name === '__Secure-1PSID').sameSite, 'lax')
  assert.equal(out.find((c) => c.name === 'OSID').hostOnly, true)
  assert.equal(out.find((c) => c.name === 'OSID').expirationDate, null)
})

test('missingCookies: daftar cookie wajib', () => {
  const have = ['SID', 'HSID', 'SSID', 'APISID', 'SAPISID', '__Secure-1PSID', '__Secure-1PSIDTS']
  const miss = core.missingCookies(have.map((name) => ({ name })))
  assert.deepEqual(miss, ['OSID', '__Secure-OSID'])
  const full = [...have, 'OSID', '__Secure-OSID'].map((name) => ({ name }))
  assert.deepEqual(core.missingCookies(full), [])
})

test('keyLimitHit + bumpStat: reset per jam & per hari, 429 reason + Retry-After', () => {
  const now = new Date(2026, 11, 24, 10, 30, 0)
  let s = core.normalizeStat({ hour: core.hourKey(now), hourUsed: 2, day: core.dayKey(now), dayUsed: 10 }, now)
  assert.equal(s.hourUsed, 2)
  assert.equal(s.dayUsed, 10)
  assert.equal(core.keyLimitHit(s, { hourlyLimit: 3, dailyLimit: 0 }, now).hit, false)
  s = core.bumpStat(s, now)
  assert.equal(s.hourUsed, 3)
  const lim = core.keyLimitHit(s, { hourlyLimit: 3, dailyLimit: 0 }, now)
  assert.equal(lim.hit, true)
  assert.equal(lim.reason, 'key_rate_limited')
  assert.ok(lim.retryAfterSec > 0 && lim.retryAfterSec <= 3600)

  const tomorrow = new Date(2026, 11, 25, 0, 30, 0)
  const s2 = core.bumpStat(s, tomorrow)
  assert.equal(s2.dayUsed, 1)
  assert.equal(s2.hourUsed, 1)

  const dayHit = core.keyLimitHit(
    { hour: core.hourKey(now), hourUsed: 0, day: core.dayKey(now), dayUsed: 5 },
    { hourlyLimit: 0, dailyLimit: 5 },
    now
  )
  assert.equal(dayHit.hit, true)
  assert.equal(dayHit.reason, 'key_daily_limited')
  assert.ok(dayHit.retryAfterSec > 3600 * 12)
})

test('pickNext: round robin muter', () => {
  const items = ['a', 'b', 'c']
  let rr = 0
  const got = []
  for (let i = 0; i < 5; i++) {
    const p = core.pickNext(items, rr)
    got.push(p.item)
    rr = p.rr
  }
  assert.deepEqual(got, ['a', 'b', 'c', 'a', 'b'])
  assert.deepEqual(core.pickNext([], 7), { item: null, rr: 7 })
})

test('prompt builders: grup, juri, ringkasan', () => {
  const g = core.buildGroupTurnUser('topik X', '[A - ronde 1]\nisi', 2)
  assert.ok(g.includes('topik X'))
  assert.ok(g.includes('isi'))
  assert.ok(g.includes('ronde 2'))
  const g0 = core.buildGroupTurnUser('topik X', '', 1)
  assert.ok(!g0.includes('Transkrip'))
  const j = core.buildJudgePrompt('Q?', [{ label: 'A', text: 'jawab A' }, { label: 'B', text: 'jawab B' }])
  assert.ok(j.user.includes('### Jawaban 1 — A'))
  assert.ok(j.user.includes('### Jawaban 2 — B'))
  const sm = core.buildSummaryPrompt('topik X', '[A - ronde 1]\nisi')
  assert.ok(sm.user.includes('Rangkum'))
  assert.ok(sm.user.includes('topik X'))
})

test('modelsPayload: daftar model OpenAI-style', () => {
  const p = core.modelsPayload()
  assert.equal(p.object, 'list')
  assert.ok(p.data.length >= 6)
  assert.ok(p.data.some((m) => m.id === 'gemini-4-argon'))
  assert.ok(p.data.every((m) => m.object === 'model' && m.owned_by === 'google'))
})

test('sseContentDeltas: parse delta + sisa buffer lanjutan', () => {
  const chunk =
    'data: {"choices":[{"delta":{"content":"Hal"}}]}\n\ndata: {"choices":[{"delta":{"content":"o"}}]}\n\ndata: [DONE]\n\n'
  const a = core.sseContentDeltas(chunk)
  assert.deepEqual(a.deltas, ['Hal', 'o'])
  assert.equal(a.rest, '')
  const partial = 'data: {"choices":[{"delta":{"content":"x"}}]}\ndata: {"cho'
  const b = core.sseContentDeltas(partial)
  assert.deepEqual(b.deltas, ['x'])
  assert.equal(b.rest, 'data: {"cho')
  const c = core.sseContentDeltas(b.rest + 'ices":[{"delta":{"content":"y"}}]}\n')
  assert.deepEqual(c.deltas, ['y'])
})

test('vaultfile: encrypt/decrypt roundtrip + passphrase salah ditolak', () => {
  const payload = { v: 1, settings: { gatewayPort: 8791 }, apiKeys: [], accounts: [] }
  const enc = vaultfile.encryptVault(payload, 'rahasia-123')
  assert.equal(enc.includes('8791'), false, 'plaintext gak boleh keliatan di file')
  assert.deepEqual(vaultfile.decryptVault(enc, 'rahasia-123'), payload)
  assert.throws(() => vaultfile.decryptVault(enc, 'salah'), /Passphrase salah/)
  assert.throws(() => vaultfile.decryptVault('bukan json', 'x'), /bukan JSON/)
})

test('vaultfile: export → import (settings, key, akun; import kedua gak dobel)', () => {
  const kp = 'gm_abcdefghijklmnopqrstuvwxyz'
  const hash = createHash('sha256').update(kp).digest('hex')
  const encMap = { ENC: kp }
  const src = {
    data: {
      settings: { gatewayPort: 9000, autoStart: true, temporaryChats: true },
      apiKeys: [{ id: 'k1', label: 'bot', prefix: kp.slice(0, 8), keyHash: hash, keyEnc: 'ENC', hourlyLimit: 5, dailyLimit: 50, createdAt: 1 }],
      accounts: [{ id: 'a1', label: 'Akun A', allowApi: true, createdAt: 2 }]
    },
    save() {}
  }
  const exp = vaultfile.buildExport(src, (v) => encMap[v] || '')
  const dst = {
    data: { settings: { gatewayPort: 8791, autoStart: false, temporaryChats: false }, apiKeys: [], accounts: [], stats: {} },
    save() {}
  }
  const r1 = vaultfile.applyImport(dst, exp, (p) => 'enc:' + p)
  assert.deepEqual(r1, { keysAdded: 1, accountsAdded: 1 })
  assert.equal(dst.data.settings.gatewayPort, 9000)
  assert.equal(dst.data.settings.autoStart, true)
  assert.equal(dst.data.settings.temporaryChats, true)
  assert.equal(dst.data.apiKeys[0].keyEnc, 'enc:' + kp)
  assert.equal(dst.data.apiKeys[0].hourlyLimit, 5)
  assert.equal(dst.data.apiKeys[0].dailyLimit, 50)
  assert.equal(dst.data.accounts[0].loggedIn, false)
  assert.equal(dst.data.accounts[0].email, null)
  const r2 = vaultfile.applyImport(dst, exp, (p) => 'enc:' + p)
  assert.deepEqual(r2, { keysAdded: 0, accountsAdded: 0 })
  // hash gak cocok → key ditolak, akun tetap masuk kalau belum ada
  const bad = JSON.parse(JSON.stringify(exp))
  bad.apiKeys[0].keyHash = 'deadbeef'
  bad.accounts[0].id = 'a2'
  const r3 = vaultfile.applyImport(dst, bad, (p) => 'enc:' + p)
  assert.deepEqual(r3, { keysAdded: 0, accountsAdded: 1 })
})

test('stat: hours bucket + hourlySeries + prune >48 jam', () => {
  const now = new Date(2026, 11, 24, 14, 0, 0)
  const prev = new Date(now.getTime() - 3600000)
  let s = core.bumpStat(undefined, prev) // 1 req di jam 13
  s = core.bumpStat(s, now) // jam 14 mulai dari 1
  s = core.bumpStat(s, now) // jadi 2 di jam 14
  assert.equal(s.hourUsed, 2)
  const series = core.hourlySeries(s, now, 24)
  assert.equal(series.length, 24)
  assert.equal(series[23], 2)
  assert.equal(series[22], 1)
  assert.equal(series[0], 0)
  const oldKey = core.hourKey(new Date(now.getTime() - 60 * 3600000))
  const norm = core.normalizeStat({ ...s, hours: { ...s.hours, [oldKey]: 9 } }, now)
  assert.equal(norm.hours[oldKey], undefined)
})

test('scope: normalize + endpoint/account + resolveModel', () => {
  const sc = core.normalizeScope({
    models: ['gemini-helium', ' ', 'gemini-helium'],
    accounts: ['Akun 1'],
    endpoints: ['CHAT', 'nope']
  })
  assert.deepEqual(sc, { models: ['gemini-helium'], accounts: ['Akun 1'], endpoints: ['chat'] })
  assert.equal(core.scopeAllowsEndpoint(sc, 'chat'), true)
  assert.equal(core.scopeAllowsEndpoint(sc, 'panel'), false)
  assert.equal(core.scopeAllowsAccount(sc, { id: 'x', label: 'akun 1' }), true)
  assert.equal(core.scopeAllowsAccount(sc, { id: 'x', label: 'Akun 2' }), false)
  assert.equal(core.scopeAllowsAccount(null, { id: 'x', label: 'A' }), true)
  assert.deepEqual(core.resolveModel({ scope: sc, requested: 'gemini-4-argon', fallback: 'gemini-4-argon' }), {
    model: 'gemini-4-argon',
    error: 'model_not_allowed'
  })
  assert.deepEqual(core.resolveModel({ scope: sc, requested: 'gemini-helium', fallback: 'gemini-4-argon' }), {
    model: 'gemini-helium'
  })
  assert.deepEqual(
    core.resolveModel({ scope: sc, requested: '', accountDefault: 'gemini-helium', fallback: 'x' }),
    { model: 'gemini-helium' }
  )
  assert.deepEqual(
    core.resolveModel({ scope: sc, requested: '', accountDefault: 'gemini-4-neon', fallback: 'x' }),
    { model: 'gemini-helium' }
  )
  assert.deepEqual(core.resolveModel({ requested: '', accountDefault: 'gemini-4-neon', fallback: 'gemini-4-argon' }), {
    model: 'gemini-4-neon'
  })
  assert.deepEqual(core.resolveModel({ requested: '', accountDefault: null, fallback: 'gemini-4-argon' }), {
    model: 'gemini-4-argon'
  })
})

test('modelsPayload: filter by scope + id asing tetap muncul', () => {
  const all = core.modelsPayload()
  assert.ok(all.data.length >= 6)
  const scoped = core.modelsPayload(['gemini-helium', 'model-custom'])
  assert.deepEqual(scoped.data.map((m) => m.id).sort(), ['gemini-helium', 'model-custom'])
})

test('modelChain: fallback urutan + scope + roster + auto eskalasi', () => {
  assert.deepEqual(core.modelChain({ primary: 'gemini-4-argon', requested: 'gemini-4-argon' }), [
    'gemini-4-argon',
    'gemini-4-neon',
    'gemini-4-carbon',
    'gemini-helium'
  ])
  assert.deepEqual(core.modelChain({ primary: 'gemini-4-argon', requested: 'gemini-4-argon', allowed: ['gemini-4-argon'] }), [
    'gemini-4-argon'
  ])
  assert.deepEqual(core.modelChain({ primary: 'gemini-4-neon', requested: 'gemini-4-neon', roster: ['gemini-4-neon', 'gemini-helium'] }), [
    'gemini-4-neon',
    'gemini-helium'
  ])
  assert.deepEqual(core.modelChain({ primary: 'gemini-auto', requested: 'gemini-auto' }), [
    'gemini-helium',
    'gemini-4-neon',
    'gemini-4-carbon'
  ])
  const c = core.modelChain({ primary: 'gemini-flash-lite', requested: 'gemini-flash-lite', roster: ['gemini-4-neon'] })
  assert.equal(c[0], 'gemini-4-neon')
})

test('rosterCanonical + accountTierFromRoster', () => {
  const roster = [
    { id: 'gemini-4-neon', description: 'Deeper analysis' },
    { id: 'neon', description: 'Alias for gemini-4-neon' },
    { id: 'argon', description: 'Alias for gemini-4-argon' },
    { id: 'gemini-4-argon', description: 'Frontier' },
    { id: 'gemini-4-carbon', description: 'Long-horizon' },
    { id: 'carbon', description: 'Alias' },
    { id: 'gemini-3.5-flash', description: 'Alias for gemini-3.6-flash' }
  ]
  assert.deepEqual(core.rosterCanonical(roster), ['gemini-4-neon', 'gemini-4-argon', 'gemini-4-carbon'])
  assert.equal(core.accountTierFromRoster(['gemini-4-neon', 'gemini-4-carbon']), 'ultra')
  assert.equal(core.accountTierFromRoster(['gemini-4-neon']), 'pro')
  assert.equal(core.accountTierFromRoster(['gemini-helium']), 'free')
})

test('modelsPayload: roster dinamis, alias dibuang, katalog disaring, scope', () => {
  const roster = [
    { id: 'gemini-4-neon', description: 'neon' },
    { id: 'neon', description: 'Alias for gemini-4-neon' },
    { id: 'gemini-4-carbon', description: 'carbon' },
    { id: 'gemini-3.7-flash', description: 'Legacy everyday slot, now served by Gemini Helium' }
  ]
  const all = core.modelsPayload(null, roster)
  const ids = all.data.map((m) => m.id)
  assert.ok(ids.includes('gemini-4-neon') && ids.includes('gemini-4-carbon'))
  assert.ok(ids.includes('gemini-3.7-flash'))
  assert.ok(!ids.includes('neon'))
  assert.ok(!ids.includes('gemini-helium'))
  const scoped = core.modelsPayload(['gemini-4-carbon'], roster)
  assert.deepEqual(scoped.data.map((m) => m.id), ['gemini-4-carbon'])
})

test('cooldownPenaltyMs + estimateTokens', () => {
  assert.equal(core.cooldownPenaltyMs('timeout'), 45000)
  assert.equal(core.cooldownPenaltyMs('429'), 60000)
  assert.equal(core.cooldownPenaltyMs('5xx'), 20000)
  assert.equal(core.cooldownPenaltyMs('other'), 15000)
  assert.equal(core.estimateTokens('abcdefgh'), 2)
  assert.equal(core.estimateTokens(''), 1)
})

test('anthropicToChat + anthropicResponse + anthropicSse', () => {
  const conv = core.anthropicToChat({
    model: 'gemini-4-neon',
    max_tokens: 256,
    stream: true,
    system: [{ type: 'text', text: 'kamu asisten' }],
    messages: [
      { role: 'user', content: 'halo' },
      { role: 'assistant', content: [{ type: 'text', text: 'hai' }] },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'lihat ini' },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }
        ]
      }
    ]
  })
  assert.equal(conv.model, 'gemini-4-neon')
  assert.equal(conv.stream, true)
  assert.equal(conv.messages[0].role, 'system')
  assert.equal(conv.messages[0].content, 'kamu asisten')
  assert.equal(conv.messages[1].content, 'halo')
  assert.equal(conv.messages[2].role, 'assistant')
  assert.equal(conv.messages[2].content, 'hai')
  assert.ok(Array.isArray(conv.messages[3].content))
  assert.equal(conv.messages[3].content[1].image_url.url, 'data:image/png;base64,AAAA')
  const resp = core.anthropicResponse('jawab', 'gemini-4-neon', { inputTokens: 3 })
  assert.equal(resp.type, 'message')
  assert.equal(resp.content[0].text, 'jawab')
  assert.equal(resp.usage.input_tokens, 3)
  const sse = core.anthropicSse('jawab', 'gemini-4-neon')
  assert.ok(sse.includes('event: message_start') && sse.includes('event: content_block_delta') && sse.includes('event: message_stop'))
})

test('responsesToChat + responsesObject + responsesSse', () => {
  const conv = core.responsesToChat({
    model: 'gemini-4-neon',
    instructions: 'singkat',
    input: [{ role: 'user', content: [{ type: 'input_text', text: 'halo' }] }],
    stream: true
  })
  assert.equal(conv.messages[0].role, 'system')
  assert.equal(conv.messages[1].content, 'halo')
  assert.equal(conv.stream, true)
  assert.equal(core.responsesToChat({ model: 'x', input: 'tes' }).messages[0].content, 'tes')
  const obj = core.responsesObject('jawab', 'gemini-4-neon')
  assert.equal(obj.object, 'response')
  assert.equal(obj.output[0].content[0].text, 'jawab')
  assert.equal(obj.output_text, 'jawab')
  const sse = core.responsesSse('jawab', 'gemini-4-neon')
  assert.ok(sse.includes('event: response.output_text.delta') && sse.includes('event: response.completed'))
})

test('applyResponseFormat + logsToCsv', () => {
  const msgs = [{ role: 'user', content: 'halo' }]
  assert.equal(core.applyResponseFormat(msgs, null).length, 1)
  const jo = core.applyResponseFormat(msgs, { type: 'json_object' })
  assert.equal(jo.length, 2)
  assert.equal(jo[0].role, 'system')
  assert.ok(/JSON/.test(String(jo[0].content)))
  const js = core.applyResponseFormat(msgs, { type: 'json_schema', json_schema: { name: 'hasil', schema: { type: 'object', properties: { a: { type: 'string' } } } } })
  assert.ok(String(js[0].content).includes('hasil') && String(js[0].content).includes('"a"'))
  const csv = core.logsToCsv([
    { ts: Date.UTC(2026, 0, 2, 3, 4, 5), endpoint: '/v1/chat/completions', key: 'bot, "1"', keyPrefix: 'gm_xx', model: 'gemini-4-neon', account: 'Akun 1', ok: true, status: 200, ms: 12, stream: false, error: '' }
  ])
  const lines = csv.split('\r\n')
  assert.equal(lines.length, 2)
  assert.ok(lines[0].startsWith('time,endpoint,key,'))
  assert.ok(lines[1].includes('"bot, ""1"""'))
  assert.ok(lines[1].includes('2026-01-02T03:04:05.000Z'))
})

test('eloUpdate + applyElo', () => {
  const [na, nb] = core.eloUpdate(1500, 1500, 1)
  assert.ok(na > 1500 && nb < 1500 && na + nb === 3000)
  const [da, db] = core.eloUpdate(1500, 1500, 0.5)
  assert.equal(da, 1500)
  assert.equal(db, 1500)
  let r = core.applyElo({}, 'm1', 'm2', 'a')
  assert.equal(r.m1.rating, 1512)
  assert.equal(r.m2.rating, 1488)
  assert.equal(r.m1.wins, 1)
  assert.equal(r.m2.losses, 1)
  r = core.applyElo(r, 'm1', 'm2', 'draw')
  assert.equal(r.m1.draws, 1)
  assert.equal(r.m1.matches, 2)
})

test('parseJudgeWinner: JSON + regex fallback', () => {
  assert.equal(core.parseJudgeWinner('{"winner":"A","scoreA":9,"scoreB":7,"reason":"lebih lengkap"}'), 'a')
  assert.equal(core.parseJudgeWinner('```json\n{"winner":"B","scoreA":5,"scoreB":8}\n```'), 'b')
  assert.equal(core.parseJudgeWinner('{"winner":"draw","scoreA":7,"scoreB":7}'), 'draw')
  assert.equal(core.parseJudgeWinner('Skor: 7 vs 6\nPemenang: Jawaban 1'), 'a')
  assert.equal(core.parseJudgeWinner('Pemenang: Jawaban 2 (lebih akurat)'), 'b')
  assert.equal(core.parseJudgeWinner('Pemenang: seri'), 'draw')
  assert.equal(core.parseJudgeWinner('males jawab'), null)
})

test('parseToolCalls: fenced, plain, string args, non-tool', () => {
  const a = core.parseToolCalls('```json\n{"tool_calls":[{"name":"get_weather","arguments":{"city":"Bogor"}}]}\n```')
  assert.ok(Array.isArray(a) && a.length === 1 && a[0].name === 'get_weather' && a[0].arguments.city === 'Bogor')
  const b = core.parseToolCalls('{"name":"calc","arguments":"{\\"expr\\":\\"17*23\\"}"}')
  assert.ok(b && b[0].name === 'calc' && b[0].arguments.expr === '17*23')
  const c = core.parseToolCalls('{"tool_calls":[{"name":"a","arguments":{}},{"name":"b","arguments":{}}]}')
  assert.equal(c.length, 2)
  assert.equal(core.parseToolCalls('Halo, ini jawaban normal.'), null)
  assert.equal(core.parseToolCalls('{"foo":"bar"}'), null)
})

test('openAIToolHistory + withToolsDirective', () => {
  const hist = core.openAIToolHistory([
    { role: 'user', content: 'cuaca Bogor?' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Bogor"}' } }] },
    { role: 'tool', tool_call_id: 'c1', name: 'get_weather', content: '{"temp":24}' }
  ])
  assert.equal(hist.length, 3)
  assert.equal(hist[1].role, 'assistant')
  assert.ok(String(hist[1].content).includes('"tool_calls"'))
  assert.equal(hist[2].role, 'user')
  assert.ok(String(hist[2].content).startsWith('Hasil tool (get_weather):'))
  const tools = core.normalizeTools(
    [{ type: 'function', function: { name: 'get_weather', description: 'cuaca', parameters: { type: 'object', properties: { city: { type: 'string' } } } } }],
    'openai'
  )
  assert.equal(tools[0].name, 'get_weather')
  const instr = core.toolsInstruction(tools, 'get_weather')
  assert.ok(instr.includes('get_weather') && instr.includes('tool_calls') && instr.includes('WAJIB memanggil tool "get_weather"'))
  const merged = core.withToolsDirective([{ role: 'user', content: 'Cek Bogor' }], instr)
  assert.ok(String(merged[0].content).includes('Cek Bogor') && String(merged[0].content).includes('tool_calls'))
  const after = core.withToolsDirective([{ role: 'user', content: 'Hasil tool (x): 24' }], instr, { afterToolResult: true })
  assert.equal(after.length, 2)
  assert.equal(after[0].role, 'system')
  assert.ok(String(after[0].content).includes('Hasil tool sudah dikirim'))
  const arr = core.withToolsDirective([{ role: 'user', content: [{ type: 'text', text: 'liat gambar' }, { type: 'image_url', image_url: { url: 'data:x' } }] }], instr)
  assert.ok(Array.isArray(arr[0].content) && arr[0].content.some((p) => p.type === 'image_url'))
})

test('anthropic tool_use/tool_result -> teks + response builders', () => {
  const conv = core.anthropicToChat({
    model: 'gemini-4-neon',
    messages: [
      { role: 'user', content: 'cuaca?' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'get_weather', input: { city: 'Bogor' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: [{ type: 'text', text: '24C' }] }] }
    ]
  })
  assert.ok(String(conv.messages[1].content).includes('"tool_calls"'))
  assert.ok(String(conv.messages[2].content).startsWith('Hasil tool (tu1): 24C'))
  const at = core.normalizeTools([{ name: 'get_weather', description: 'cuaca', input_schema: { type: 'object' } }], 'anthropic')
  assert.equal(at[0].name, 'get_weather')
  const calls = [{ id: 'call_1', name: 'get_weather', arguments: { city: 'Bogor' } }]
  const anth = core.anthropicToolResponse(calls, '', 'gemini-4-neon')
  assert.equal(anth.stop_reason, 'tool_use')
  assert.equal(anth.content[0].type, 'tool_use')
  assert.equal(anth.content[0].input.city, 'Bogor')
  assert.ok(core.anthropicToolSse(calls, '', 'gemini-4-neon').includes('input_json_delta'))
  const oa = core.openaiToolResponse(calls, '', 'gemini-4-neon')
  assert.equal(oa.choices[0].finish_reason, 'tool_calls')
  assert.equal(oa.choices[0].message.tool_calls[0].function.name, 'get_weather')
  assert.ok(core.openaiSse('halo', 'gemini-4-neon', calls).includes('"tool_calls"'))
  assert.ok(core.openaiSse('halo', 'gemini-4-neon', null).includes('"content":"halo"'))
  assert.equal(core.openaiTextResponse('hai', 'gemini-4-neon').choices[0].message.content, 'hai')
})

async function atest(name, fn) {
  try {
    await fn()
    pass++
    console.log('ok -', name)
  } catch (e) {
    console.error('FAIL -', name, e)
    process.exitCode = 1
  }
}

await atest('alerts: kirim POST ke webhook + cooldown + url invalid ditolak', async () => {
  const http = await import('node:http')
  const got = []
  const srv = http.createServer((req, res) => {
    let b = ''
    req.on('data', (c) => (b += c))
    req.on('end', () => {
      got.push({ url: req.url, body: b })
      res.writeHead(204)
      res.end()
    })
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${srv.address().port}/hook`
  const a1 = new alerts.Alerter(() => url)
  assert.equal(await a1.send('k1', 'halo satu', 0), true)
  assert.equal(got.length, 1)
  const body = JSON.parse(got[0].body)
  assert.equal(body.content, 'halo satu')
  assert.deepEqual(body.allowed_mentions, { parse: [] })
  const a2 = new alerts.Alerter(() => url)
  assert.equal(await a2.send('same', 'a', 60000), true)
  assert.equal(await a2.send('same', 'b', 60000), false)
  assert.equal(got.length, 2)
  const a3 = new alerts.Alerter(() => 'bukan url')
  assert.equal(await a3.send('x', 'y', 0), false)
  await new Promise((r) => srv.close(r))
})

console.log(`\n${pass} tests pass`)
