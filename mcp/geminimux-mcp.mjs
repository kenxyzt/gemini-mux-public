#!/usr/bin/env node
// GeminiMux MCP bridge (stdio, JSON-RPC per baris, zero dependency).
// Tools: gemini_ask, gemini_panel, gemini_groupchat, gemini_models, gemini_logs.
// Env: GEMINIMUX_KEY (wajib), GEMINIMUX_URL (default http://127.0.0.1:8791/v1), GEMINIMUX_MODEL (default gemini-4-neon)
import readline from 'node:readline'

const BASE = (process.env.GEMINIMUX_URL || 'http://127.0.0.1:8791/v1').replace(/\/+$/, '')
const KEY = process.env.GEMINIMUX_KEY || ''
const MODEL = process.env.GEMINIMUX_MODEL || 'gemini-4-neon'
const VERSION = '0.5.0'

const TOOL = {
  name: 'gemini_ask',
  description:
    'Tanya Gemini lewat GeminiMux (akun Gemini web lokal, tanpa API key Google). Bisa kirim gambar data URL (maks 4).',
  inputSchema: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: 'Pertanyaan / instruksi' },
      system: { type: 'string', description: 'System prompt opsional' },
      model: { type: 'string', description: 'Override model (default gemini-4-neon)' },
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
      model: { type: 'string', description: 'Override model (default gemini-4-neon)' }
    },
    required: ['prompt']
  }
}

const GROUP_TOOL = {
  name: 'gemini_groupchat',
  description: 'Ruang grup: beberapa akun ngobrol bergiliran soal satu topik, lalu dirangkum jadi kesimpulan.',
  inputSchema: {
    type: 'object',
    properties: {
      topic: { type: 'string', description: 'Topik diskusi' },
      accounts: { type: 'array', items: { type: 'string' }, description: 'Label / id akun peserta (opsional, default semua)' },
      rounds: { type: 'number', description: 'Jumlah ronde 1-4 (default 1)' },
      summarize: { type: 'boolean', description: 'Rangkum di akhir (default true)' },
      model: { type: 'string', description: 'Override model (default gemini-4-neon)' }
    },
    required: ['topic']
  }
}

const MODELS_TOOL = {
  name: 'gemini_models',
  description: 'Daftar model GeminiMux yang tersedia di roster akun (id + deskripsi).',
  inputSchema: { type: 'object', properties: {} }
}

const LOGS_TOOL = {
  name: 'gemini_logs',
  description: 'Lihat request terakhir yang lewat gateway (endpoint, key, model, akun, ms, status).',
  inputSchema: { type: 'object', properties: {} }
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

async function groupAsk(args) {
  if (!KEY) throw new Error('GEMINIMUX_KEY belum di-set')
  const body = { topic: String(args.topic ?? ''), rounds: Number(args.rounds) || 1, summarize: args.summarize !== false, model: args.model || MODEL }
  if (Array.isArray(args.accounts) && args.accounts.length) body.accounts = args.accounts
  const res = await fetch(BASE + '/groupchat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + KEY },
    body: JSON.stringify(body)
  })
  const text = await res.text()
  if (!res.ok) throw new Error('GeminiMux ' + res.status + ': ' + text.slice(0, 300))
  const data = JSON.parse(text)
  const parts = (data.turns || []).map((t) => `## Ronde ${t.round} — ${t.label}${t.ok ? '' : ' (gagal)'}\n${t.ok ? t.text : t.error || 'error'}`)
  if (data.final) parts.push(`## Kesimpulan (${data.final.label})\n${data.final.ok ? data.final.text : data.final.error || 'error'}`)
  return parts.join('\n\n') || '(kosong)'
}

async function listModels() {
  if (!KEY) throw new Error('GEMINIMUX_KEY belum di-set')
  const res = await fetch(BASE + '/models', { headers: { authorization: 'Bearer ' + KEY } })
  const text = await res.text()
  if (!res.ok) throw new Error('GeminiMux ' + res.status + ': ' + text.slice(0, 300))
  const data = JSON.parse(text)
  return (data.data || []).map((m) => `- ${m.id} — ${m.description || ''}`).join('\n') || '(kosong)'
}

async function recentLogs() {
  if (!KEY) throw new Error('GEMINIMUX_KEY belum di-set')
  const res = await fetch(BASE + '/logs', { headers: { authorization: 'Bearer ' + KEY } })
  const text = await res.text()
  if (!res.ok) throw new Error('GeminiMux ' + res.status + ': ' + text.slice(0, 300))
  const data = JSON.parse(text)
  const rows = data.requests || []
  if (!rows.length) return '(belum ada request)'
  return rows
    .slice(0, 20)
    .map((r) => `${new Date(r.ts).toISOString().slice(11, 19)} ${r.endpoint} ${r.model} ${r.account || '-'} ${r.status} ${r.ms}ms${r.error ? ' · ' + r.error : ''}`)
    .join('\n')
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
      reply(id, { tools: [TOOL, PANEL_TOOL, GROUP_TOOL, MODELS_TOOL, LOGS_TOOL] })
    } else if (method === 'ping') {
      reply(id, {})
    } else if (method === 'tools/call') {
      const name = params?.name
      const runners = {
        gemini_ask: ask,
        gemini_panel: panelAsk,
        gemini_groupchat: groupAsk,
        gemini_models: listModels,
        gemini_logs: recentLogs
      }
      if (!runners[name]) {
        replyError(id, -32602, 'tool gak dikenal: ' + name)
        return
      }
      try {
        const text = await runners[name](params.arguments || {})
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
