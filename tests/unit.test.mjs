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

console.log(`\n${pass} tests pass`)
