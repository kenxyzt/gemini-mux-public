#!/usr/bin/env node
// GeminiMux MCP bridge (stdio, JSON-RPC per baris, zero dependency).
// Tool: gemini_ask { prompt, system?, model?, images? } -> gateway OpenAI-compatible GeminiMux.
// Env: GEMINIMUX_KEY (wajib), GEMINIMUX_URL (default http://127.0.0.1:8791/v1), GEMINIMUX_MODEL (default gemini-4-argon)
import readline from 'node:readline'

const BASE = (process.env.GEMINIMUX_URL || 'http://127.0.0.1:8791/v1').replace(/\/+$/, '')
const KEY = process.env.GEMINIMUX_KEY || ''
const MODEL = process.env.GEMINIMUX_MODEL || 'gemini-4-argon'
const VERSION = '0.3.0'

const TOOL = {
  name: 'gemini_ask',
  description:
    'Tanya Gemini lewat GeminiMux (akun Gemini web lokal, tanpa API key Google). Bisa kirim gambar data URL (maks 4).',
  inputSchema: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: 'Pertanyaan / instruksi' },
      system: { type: 'string', description: 'System prompt opsional' },
      model: { type: 'string', description: 'Override model (default gemini-4-argon)' },
      images: {
        type: 'array',
        items: { type: 'string' },
        description: 'Data URL gambar (data:image/...;base64,...), maks 4'
      }
    },
    required: ['prompt']
  }
}

const PANEL_TOOL = {
  name: 'gemini_panel',
  description:
    'Best-of-N: kirim satu prompt ke beberapa akun Gemini (maks 4, default semua akun siap) lalu jawabannya dinilai juri.',
  inputSchema: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: 'Pertanyaan / tugas' },
      system: { type: 'string', description: 'System prompt opsional' },
      accounts: { type: 'array', items: { type: 'string' }, description: 'Label / id akun peserta (opsional)' },
      judge: { type: 'boolean', description: 'Pakai juri (default true)' },
      model: { type: 'string', description: 'Override model (default gemini-4-argon)' }
    },
    required: ['prompt']
  }
}

async function ask(args) {
  if (!KEY) throw new Error('GEMINIMUX_KEY belum di-set')
  const messages = []
  if (args.system) messages.push({ role: 'system', content: String(args.system) })
  let content = String(args.prompt ?? '')
  if (Array.isArray(args.images) && args.images.length) {
    content = [
      { type: 'text', text: content },
      ...args.images.slice(0, 4).map((url) => ({ type: 'image_url', image_url: { url } }))
    ]
  }
  messages.push({ role: 'user', content })
  const res = await fetch(BASE + '/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + KEY },
    body: JSON.stringify({ model: args.model || MODEL, messages, stream: false })
  })
  const text = await res.text()
  if (!res.ok) throw new Error('GeminiMux ' + res.status + ': ' + text.slice(0, 300))
  const data = JSON.parse(text)
  return String(data?.choices?.[0]?.message?.content ?? '')
}

async function panelAsk(args) {
  if (!KEY) throw new Error('GEMINIMUX_KEY belum di-set')
  const messages = []
  if (args.system) messages.push({ role: 'system', content: String(args.system) })
  messages.push({ role: 'user', content: String(args.prompt ?? '') })
  const body = { model: args.model || MODEL, messages, judge: args.judge !== false }
  if (Array.isArray(args.accounts) && args.accounts.length) body.accounts = args.accounts
  const res = await fetch(BASE + '/panel', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + KEY },
    body: JSON.stringify(body)
  })
  const text = await res.text()
  if (!res.ok) throw new Error('GeminiMux ' + res.status + ': ' + text.slice(0, 300))
  const data = JSON.parse(text)
  const parts = (data.answers || []).map((a) => `## ${a.label}${a.ok ? '' : ' (gagal)'}\n${a.ok ? a.text : a.error || 'error'}`)
  if (data.judge) {
    parts.push(`## Juri (${data.judge.label})${data.judge.ok ? '' : ' (gagal)'}\n${data.judge.ok ? data.judge.text : data.judge.error || 'error'}`)
  }
  return parts.join('\n\n') || '(kosong)'
}

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n')
}
function reply(id, result) {
  send({ jsonrpc: '2.0', id, result })
}
function replyError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } })
}

const rl = readline.createInterface({ input: process.stdin })
rl.on('line', async (line) => {
  const s = line.trim()
  if (!s) return
  let msg
  try {
    msg = JSON.parse(s)
  } catch {
    return
  }
  const { id, method, params } = msg
  try {
    if (method === 'initialize') {
      reply(id, {
        protocolVersion: params?.protocolVersion || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'geminimux-mcp', version: VERSION }
      })
    } else if (method === 'notifications/initialized' || method === 'initialized') {
      /* notification: gak ada balasan */
    } else if (method === 'tools/list') {
      reply(id, { tools: [TOOL, PANEL_TOOL] })
    } else if (method === 'ping') {
      reply(id, {})
    } else if (method === 'tools/call') {
      const name = params?.name
      if (name !== 'gemini_ask' && name !== 'gemini_panel') {
        replyError(id, -32602, 'tool gak dikenal: ' + name)
        return
      }
      try {
        const text = name === 'gemini_ask' ? await ask(params.arguments || {}) : await panelAsk(params.arguments || {})
        reply(id, { content: [{ type: 'text', text }] })
      } catch (e) {
        reply(id, { content: [{ type: 'text', text: 'Error: ' + String(e?.message || e) }], isError: true })
      }
    } else if (id !== undefined) {
      replyError(id, -32601, 'method gak dikenal: ' + method)
    }
  } catch (e) {
    if (id !== undefined) replyError(id, -32000, String(e?.message || e))
  }
})
