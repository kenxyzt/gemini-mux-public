// Generate README screenshots from the built renderer with a stubbed window.geminimux (demo data).
// Usage: node tests/docs-shots.mjs   (needs `npm run build` first; uses local Edge/Chrome via playwright-core)
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rendererDir = path.join(root, 'out', 'renderer')
const outDir = path.join(root, 'docs', 'assets')
fs.mkdirSync(outDir, { recursive: true })

const browserPaths = [
  process.env.DOCS_SHOTS_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
].filter(Boolean)
const executablePath = browserPaths.find((p) => fs.existsSync(p))
if (!executablePath) {
  console.error('Browser gak ketemu — set DOCS_SHOTS_BROWSER ke path Edge/Chrome.')
  process.exit(2)
}

const stub = `
(() => {
  const now = Date.now()
  const hoursA = [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,0,2,1,3,0,2,1,3]
  const hoursB = [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,1,2]
  const state = {
    accounts: [
      { id: 'a1', label: 'Pro — Argon', email: 'pro@demo.dev', loggedIn: true, allowApi: true, createdAt: now - 86400000, lastCheck: now, defaultModel: null, tier: 'pro', modelCount: 21, engine: { running: true, port: 18081, healthy: true } },
      { id: 'a2', label: 'Free — Helium', email: 'free@demo.dev', loggedIn: true, allowApi: true, createdAt: now - 3600000, lastCheck: now, defaultModel: 'gemini-helium', tier: 'free', modelCount: 12, engine: { running: true, port: 18082, healthy: true } }
    ],
    activeAccountId: null,
    apiKeys: [
      { id: 'k1', label: 'bot-hama', prefix: 'gm_1a2b3c', hourlyLimit: 50, dailyLimit: 200, requests: 128, hourUsed: 3, dayUsed: 41, createdAt: now, hours: hoursA },
      { id: 'k2', label: 'studio', prefix: 'gm_9f8e7d', hourlyLimit: 0, dailyLimit: 0, requests: 22, hourUsed: 1, dayUsed: 6, createdAt: now, hours: hoursB, scope: { models: ['gemini-helium'], accounts: [], endpoints: ['chat'] } }
    ],
    gateway: { running: true, host: '127.0.0.1', port: 8791, baseUrl: 'http://127.0.0.1:8791/v1', error: null },
    settings: { gatewayPort: 8791, autoStart: false, temporaryChats: false, discordWebhook: '', gatewayHost: '127.0.0.1', cacheTtlSec: 0 },
    arena: { ratings: { 'gemini-4-neon': { rating: 1528, wins: 3, losses: 1, draws: 0, matches: 4 }, 'gemini-helium': { rating: 1472, wins: 1, losses: 3, draws: 0, matches: 4 } }, matches: [] },
    dataDir: 'C:\\\\Users\\\\demo\\\\AppData\\\\Roaming\\\\GeminiMux',
    version: '0.6.0',
    models: [
      { id: 'gemini-4-neon', label: 'Gemini 4 Neon', description: 'Terbaik overall — coding agent & multi-step reasoning (AA 61)', tier: 'pro', accounts: ['Pro — Argon'] },
      { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', description: 'Long-context & agentic reasoning berat (AA 59–60)', tier: 'ultra', accounts: ['Pro — Argon'] },
      { id: 'gemini-helium', label: 'Gemini Helium', description: 'Cepat & murah buat volume tinggi (AA 55; dulu Hydrogen)', tier: 'free', accounts: ['Pro — Argon', 'Free — Helium'] },
      { id: 'gemini-4-argon', label: 'Gemini 4 Argon', description: 'Frontier generasi pertama (AA 50)', tier: 'pro', accounts: ['Pro — Argon'] }
    ]
  }
  const logs = [
    { id: 'l1', ts: now - 2000, endpoint: '/v1/chat/completions', key: 'bot-hama', keyPrefix: 'gm_1a2b3c', model: 'gemini-4-argon', account: 'Pro — Argon', ok: true, status: 200, ms: 4120, stream: false },
    { id: 'l2', ts: now - 61000, endpoint: '/v1/chat/completions', key: 'studio', keyPrefix: 'gm_9f8e7d', model: 'gemini-helium', account: 'Free — Helium', ok: true, status: 200, ms: 2870, stream: true },
    { id: 'l3', ts: now - 122000, endpoint: '/v1/panel', key: 'bot-hama', keyPrefix: 'gm_1a2b3c', model: 'gemini-4-argon', account: 'Pro — Argon, Free — Helium', ok: true, status: 200, ms: 9210, stream: false },
    { id: 'l4', ts: now - 185000, endpoint: '/v1/chat/completions', key: 'studio', keyPrefix: 'gm_9f8e7d', model: 'gemini-4-argon', account: 'Free — Helium', ok: false, status: 403, ms: 1, stream: false, error: 'model_not_allowed: model "gemini-4-argon" gak diizinkan buat key "studio"' }
  ]
  const engineLog = [
    '20:41:02 INF gemini-web2api 1.5.0 listening on 127.0.0.1:18081',
    '20:41:02 INF Discovered 3 account models via otAQ7b (capacity=2)',
    '20:41:03 INF models: gemini-4-argon, gemini-4-neon, gemini-4-carbon',
    '20:41:03 INF session_enabled=true temporary_chats=false',
    '20:42:11 INF POST /v1/chat/completions -> 200 (4120ms) model=gemini-4-argon'
  ].join('\\n')
  const panelResult = {
    id: 'panel-demo',
    object: 'panel',
    model: 'gemini-4-argon',
    ms: 9210,
    answers: [
      { accountId: 'a1', label: 'Pro — Argon', ok: true, ms: 4310, text: 'REST itu gaya arsitektur yang mengandalkan endpoint tetap per resource, jadi tiap kebutuhan punya URL dan verb sendiri. GraphQL memberi satu endpoint dengan query fleksibel, sehingga client bisa minta field yang dibutuhkan saja tanpa over-fetching.' },
      { accountId: 'a2', label: 'Free — Helium', ok: true, ms: 3580, text: 'REST memakai banyak endpoint dengan metode HTTP (GET/POST/PUT/DELETE) untuk mengakses resource. GraphQL memakai satu endpoint dan schema bertipe, jadi client menentukan bentuk data yang diinginkan dalam satu request.' }
    ],
    judge: { accountId: 'a1', label: 'Pro — Argon', ok: true, ms: 1320, text: 'Skor jawaban 1 (Pro — Argon): 9/10 — lengkap, menyebut over-fetching dan endpoint fleksibel.\\nSkor jawaban 2 (Free — Helium): 8/10 — akurat dan ringkas.\\nPemenang: Pro — Argon.\\nRevisi singkat: tambahkan contoh query GraphQL singkat di jawaban 2.' }
  }
  const unsub = () => () => {}
  window.geminimux = {
    getState: () => Promise.resolve(state),
    onState: unsub,
    createAccount: () => Promise.resolve(state.accounts[0]),
    importAccount: () => Promise.resolve(state.accounts[0]),
    updateAccount: () => Promise.resolve(),
    deleteAccount: () => Promise.resolve(),
    probeAccount: () => Promise.resolve(null),
    selectAccount: () => Promise.resolve(),
    setViewBounds: () => Promise.resolve(),
    setOverlay: () => Promise.resolve(),
    reloadView: () => Promise.resolve(),
    viewLogin: () => Promise.resolve(),
    playground: () => Promise.resolve({ ok: true, text: 'Halo! Ini contoh jawaban demo.', accountId: 'a1', label: 'Pro — Argon', ms: 3120 }),
    panelRun: () => new Promise((res) => setTimeout(() => res(panelResult), 350)),
    groupRun: () => Promise.resolve({ id: 'g-demo', object: 'groupchat', topic: '', turns: [], final: null, ms: 0 }),
    cancelRun: () => Promise.resolve(true),
    onPlayEvent: unsub,
    onPanelEvent: unsub,
    onGroupEvent: unsub,
    arenaRun: () => Promise.resolve({ id: 'arena-demo', object: 'arena', prompt: '', modelA: 'gemini-4-neon', modelB: 'gemini-helium', answers: [], winner: null, decidedBy: null, ms: 0 }),
    arenaDecide: () => Promise.resolve(true),
    onArenaEvent: unsub,
    createKey: () => Promise.resolve({ id: 'kx', key: 'gm_demo' }),
    updateKey: () => Promise.resolve(),
    rotateKey: () => Promise.resolve('gm_rotated_demo'),
    deleteKey: () => Promise.resolve(),
    copyKey: () => Promise.resolve(true),
    copyText: () => Promise.resolve(),
    getLogs: () => Promise.resolve(logs),
    onLogEvent: unsub,
    exportLogs: () => Promise.resolve(null),
    getEngineLog: () => Promise.resolve({ text: engineLog, path: 'C:\\\\Users\\\\demo\\\\AppData\\\\Roaming\\\\GeminiMux\\\\engines\\\\a1\\\\engine.log', summary: 'Discovered 3 account models via otAQ7b (capacity=2)' }),
    testGateway: () => Promise.resolve({ ok: true, status: 200, ms: 3, models: 8 }),
    sendAlertTest: () => Promise.resolve(true),
    getUpdateState: () => Promise.resolve({ status: 'idle' }),
    checkUpdates: () => Promise.resolve({ status: 'not-available' }),
    installUpdate: () => Promise.resolve(),
    onUpdateEvent: unsub,
    onOpenModal: unsub,
    updateSettings: () => Promise.resolve(),
    exportVault: () => Promise.resolve(null),
    importVault: () => Promise.resolve(null),
    openDataDir: () => Promise.resolve(),
    openExternal: () => Promise.resolve(),
    quitApp: () => Promise.resolve()
  }
})()
`

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0])
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '')
  const file = path.join(rendererDir, rel)
  if (!file.startsWith(rendererDir) || !fs.existsSync(file)) {
    res.writeHead(404)
    res.end('not found')
    return
  }
  if (rel === 'index.html') {
    const html = fs.readFileSync(file, 'utf8').replace('<head>', '<head><script>' + stub + '</script>')
    res.writeHead(200, { 'content-type': mime['.html'] })
    res.end(html)
    return
  }
  res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' })
  fs.createReadStream(file).pipe(res)
})

await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}/`

const browser = await chromium.launch({ executablePath, headless: true })
const page = await browser.newPage({ viewport: { width: 1240, height: 800 }, deviceScaleFactor: 2 })
await page.goto(url)
await page.waitForSelector('.app')

await page.screenshot({ path: path.join(outDir, 'console.png') })

// Panel result
await page.locator('.topbar button', { hasText: 'Panel' }).first().click()
await page.waitForSelector('.modal textarea')
await page.fill('.modal textarea', 'Jelaskan REST vs GraphQL dalam dua kalimat.')
await page.locator('.modal button', { hasText: 'Jalankan Panel' }).click()
await page.waitForSelector('.modal .judge-card', { timeout: 10000 })
await page.waitForTimeout(250)
await page.screenshot({ path: path.join(outDir, 'panel.png') })
await page.locator('.modal .icon-btn').click()
await page.waitForTimeout(200)

// Logs modal
await page.locator('.topbar button', { hasText: 'Logs' }).click()
await page.waitForSelector('.modal .log-row')
await page.waitForTimeout(300)
await page.screenshot({ path: path.join(outDir, 'logs.png') })
await page.locator('.modal .icon-btn').click()
await page.waitForTimeout(200)

// Settings (scroll to API keys / sparkline section)
await page.locator('.topbar button[aria-label="Pengaturan"]').click()
await page.waitForSelector('.modal')
await page.evaluate(() => {
  const body = document.querySelector('.modal-body')
  const titles = [...document.querySelectorAll('.modal .sec-title')]
  const t = titles.find((el) => (el.textContent || '').toLowerCase().includes('api key gateway'))
  if (body && t) {
    const delta = t.getBoundingClientRect().top - body.getBoundingClientRect().top
    body.scrollTop += delta - 6
  }
})
await page.waitForTimeout(300)
await page.screenshot({ path: path.join(outDir, 'settings.png') })

await browser.close()
await new Promise((r) => server.close(r))
console.log('docs shots ->', outDir)
