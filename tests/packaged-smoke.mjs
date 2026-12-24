// Smoke test app hasil packaging (dist/win-unpacked/GeminiMux.exe) via CDP.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const exe = path.join(root, 'dist', 'win-unpacked', 'GeminiMux.exe')
const port = Number(process.env.E2E_PORT || 9225)
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'geminimux-packaged-'))
// port gateway sendiri biar gak bentrok dengan app asli yang mungkin lagi jalan
fs.writeFileSync(
  path.join(dataDir, 'vault.json'),
  JSON.stringify({ version: 1, accounts: [], apiKeys: [], settings: { gatewayPort: 18792, autoStart: false, temporaryChats: false }, stats: {} })
)

if (!fs.existsSync(exe)) {
  console.error('GeminiMux.exe belum di-build (npm run dist dulu)')
  process.exit(1)
}

const child = spawn(exe, [], {
  env: { ...process.env, GEMINIMUX_DATA_DIR: dataDir, GEMINIMUX_DEBUG_PORT: String(port) },
  stdio: 'ignore'
})

function fail(msg) {
  console.error('FAIL -', msg)
  process.exitCode = 1
}

async function main() {
  let target = null
  for (let i = 0; i < 60 && !target; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
      target = list.find((t) => t.type === 'page' && (String(t.url).includes('index.html') || t.title === 'GeminiMux'))
    } catch {
      /* belum siap */
    }
    if (!target) await sleep(500)
  }
  if (!target) return fail('target CDP gak ketemu')
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((res, rej) => {
    ws.addEventListener('open', res)
    ws.addEventListener('error', rej)
  })
  let seq = 0
  const pending = new Map()
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m)
      pending.delete(m.id)
    }
  })
  const ev = (expression) =>
    new Promise((resolve) => {
      const id = ++seq
      pending.set(id, (m) => resolve(m.result?.result?.value))
      ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
    })
  await sleep(800)
  const title = await ev('document.title')
  const st = await ev('window.geminimux.getState()')
  console.log('title:', title, '| gateway:', st?.gateway?.running, st?.gateway?.baseUrl, '| dataDir:', st?.dataDir)
  if (title !== 'GeminiMux') fail('title tak sesuai')
  if (!st?.gateway?.running) fail('gateway gak jalan di app packaged')
  if (!String(st?.dataDir).includes('geminimux-packaged-')) fail('data dir env gak kepake: ' + st?.dataDir)
  if (process.exitCode !== 1) console.log('PASS - packaged app jalan (window + gateway + data dir override)')
  await ev('window.geminimux.quitApp()').catch(() => {})
  await sleep(1200)
}

main()
  .catch((e) => fail(String(e?.message || e)))
  .finally(() => {
    try {
      child.kill()
    } catch {
      /* ignore */
    }
    process.exit(process.exitCode || 0)
  })
