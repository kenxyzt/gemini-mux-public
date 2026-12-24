// Tes protokol MCP stdio: initialize + tools/list + error method (tanpa network).
import { spawn } from 'node:child_process'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const child = spawn(process.execPath, [path.join(root, 'mcp', 'geminimux-mcp.mjs')], {
  env: { ...process.env, GEMINIMUX_KEY: 'gm_dummy', GEMINIMUX_URL: 'http://127.0.0.1:1/v1' },
  stdio: ['pipe', 'pipe', 'inherit']
})
const rl = readline.createInterface({ input: child.stdout })
const lines = []
rl.on('line', (l) => lines.push(l))

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
function send(obj) {
  child.stdin.write(JSON.stringify(obj) + '\n')
}
function parsed() {
  return lines
    .map((l) => {
      try {
        return JSON.parse(l)
      } catch {
        return null
      }
    })
    .filter(Boolean)
}
async function waitFor(pred, timeout = 5000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const v = parsed().find(pred)
    if (v) return v
    await wait(50)
  }
  throw new Error('timeout nunggu pesan MCP')
}

let pass = 0
function test(name, cond) {
  if (cond) {
    pass++
    console.log('ok -', name)
  } else {
    console.error('FAIL -', name)
    process.exitCode = 1
  }
}

try {
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1' } } })
  const init = await waitFor((m) => m.id === 1)
  test('initialize -> serverInfo geminimux-mcp', init?.result?.serverInfo?.name === 'geminimux-mcp')
  test('initialize -> capabilities.tools ada', !!init?.result?.capabilities?.tools)

  send({ jsonrpc: '2.0', method: 'notifications/initialized' })
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
  const tl = await waitFor((m) => m.id === 2)
  const tool = tl?.result?.tools?.find((t) => t.name === 'gemini_ask')
  test('tools/list -> ada gemini_ask + schema prompt', !!tool && tool.inputSchema?.required?.includes('prompt'))
  test('tools/list -> ada gemini_panel', tl?.result?.tools?.some((t) => t.name === 'gemini_panel'))
  test(
    'tools/list -> gemini_models + gemini_logs + gemini_groupchat ada (5 tool)',
    ['gemini_models', 'gemini_logs', 'gemini_groupchat'].every((n) => tl?.result?.tools?.some((t) => t.name === n)) &&
      tl?.result?.tools?.length === 5
  )

  send({ jsonrpc: '2.0', id: 3, method: 'foo/bar' })
  const err = await waitFor((m) => m.id === 3)
  test('method tak dikenal -> error -32601', err?.error?.code === -32601)

  send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'nope', arguments: {} } })
  const err2 = await waitFor((m) => m.id === 4)
  test('tools/call tool tak dikenal -> error -32602', err2?.error?.code === -32602)

  // tools/call dengan gateway mati -> hasil isError (bukan crash)
  send({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'gemini_ask', arguments: { prompt: 'halo' } } })
  const res5 = await waitFor((m) => m.id === 5)
  test('tools/call gateway mati -> isError true (server tetap hidup)', res5?.result?.isError === true)

  send({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'gemini_models', arguments: {} } })
  const res6 = await waitFor((m) => m.id === 6)
  test('tools/call gemini_models gateway mati -> isError true', res6?.result?.isError === true)
} finally {
  child.kill()
}

console.log(`\n${pass} mcp checks pass`)
