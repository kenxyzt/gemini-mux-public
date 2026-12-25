// Logika murni (tanpa Electron) — di-unit-test lewat tests/unit.test.mjs.
import { MODELS } from '../shared/models'

export interface RawCookie {
  name: string
  value: string
  domain: string
  hostOnly?: boolean
  path: string
  secure?: boolean
  httpOnly?: boolean
  session?: boolean
  expirationDate?: number
  sameSite?: string
}

export interface EngineCookie {
  domain: string
  expirationDate: number | null
  hostOnly: boolean
  httpOnly: boolean
  name: string
  path: string
  sameSite: string | null
  secure: boolean
  session: boolean
  storeId: null
  value: string
}

export const KEEP_COOKIE_DOMAINS = ['.google.com', 'gemini.google.com']
const SKIP_COOKIES = new Set(['AEC', 'NID', 'OTZ', 'SEARCH_SAMESITE', 'STRP'])

export const REQUIRED_COOKIES = [
  'SID', 'HSID', 'SSID', 'APISID', 'SAPISID',
  '__Secure-1PSID', '__Secure-1PSIDTS', 'OSID', '__Secure-OSID'
]

export function cookiesForEngine(cookies: RawCookie[]): EngineCookie[] {
  const out: EngineCookie[] = []
  for (const c of cookies) {
    if (!KEEP_COOKIE_DOMAINS.includes(c.domain)) continue
    if (c.name.startsWith('_ga') || SKIP_COOKIES.has(c.name)) continue
    const ss = c.sameSite && c.sameSite !== 'unspecified' ? c.sameSite : null
    out.push({
      domain: c.domain,
      expirationDate: c.session ? null : (c.expirationDate ?? null),
      hostOnly: !!c.hostOnly,
      httpOnly: !!c.httpOnly,
      name: c.name,
      path: c.path || '/',
      sameSite: ss,
      secure: !!c.secure,
      session: !!c.session,
      storeId: null,
      value: c.value
    })
  }
  return out
}

export function missingCookies(cookies: { name: string }[]): string[] {
  const have = new Set(cookies.map((c) => c.name))
  return REQUIRED_COOKIES.filter((n) => !have.has(n))
}

export interface KeyStat {
  hour: string
  hourUsed: number
  day: string
  dayUsed: number
  /** Bucket per jam (key hourKey → jumlah) — disimpan maks 48 jam terakhir buat sparkline 24 jam. */
  hours?: Record<string, number>
}

export function hourKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}-${d.getHours()}`
}

export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
}

const HOURS_KEEP = 48

export function normalizeStat(stat: KeyStat | undefined, now: Date): KeyStat {
  const s = stat || { hour: '', hourUsed: 0, day: '', dayUsed: 0 }
  const hk = hourKey(now)
  const dk = dayKey(now)
  const hours: Record<string, number> = {}
  if (s.hours && typeof s.hours === 'object') {
    const keep = new Set<string>()
    for (let i = 0; i < HOURS_KEEP; i++) keep.add(hourKey(new Date(now.getTime() - i * 3600000)))
    for (const [k, v] of Object.entries(s.hours)) {
      if (keep.has(k) && Number.isFinite(v) && v > 0) hours[k] = v
    }
  }
  return {
    hour: hk,
    hourUsed: s.hour === hk ? s.hourUsed : 0,
    day: dk,
    dayUsed: s.day === dk ? s.dayUsed : 0,
    hours
  }
}

export function keyLimitHit(
  statIn: KeyStat | undefined,
  limits: { hourlyLimit: number; dailyLimit: number },
  now: Date
): { hit: boolean; reason?: 'key_rate_limited' | 'key_daily_limited'; retryAfterSec?: number } {
  const s = normalizeStat(statIn, now)
  if (limits.dailyLimit > 0 && s.dayUsed >= limits.dailyLimit) {
    const mid = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime()
    return { hit: true, reason: 'key_daily_limited', retryAfterSec: Math.max(1, Math.ceil((mid - now.getTime()) / 1000)) }
  }
  if (limits.hourlyLimit > 0 && s.hourUsed >= limits.hourlyLimit) {
    const nextHour = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1).getTime()
    return { hit: true, reason: 'key_rate_limited', retryAfterSec: Math.max(1, Math.ceil((nextHour - now.getTime()) / 1000)) }
  }
  return { hit: false }
}

export function bumpStat(statIn: KeyStat | undefined, now: Date): KeyStat {
  const s = normalizeStat(statIn, now)
  const hours = { ...(s.hours || {}) }
  hours[s.hour] = (hours[s.hour] || 0) + 1
  return { ...s, hourUsed: s.hourUsed + 1, dayUsed: s.dayUsed + 1, hours }
}

/** Deret pemakaian per jam: `count` angka, paling lama → paling baru (buat sparkline). */
export function hourlySeries(statIn: KeyStat | undefined, now: Date, count = 24): number[] {
  const s = normalizeStat(statIn, now)
  const out: number[] = []
  for (let i = count - 1; i >= 0; i--) {
    const k = hourKey(new Date(now.getTime() - i * 3600000))
    out.push(s.hours?.[k] || 0)
  }
  return out
}

// ---------- scope API key (model / akun / endpoint) ----------

export interface KeyScope {
  models: string[]
  accounts: string[]
  endpoints: string[]
}

export const SCOPE_ENDPOINTS = ['chat', 'panel', 'group'] as const

export function normalizeScope(input?: Partial<KeyScope> | null): KeyScope {
  const arr = (v: unknown): string[] =>
    Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim()).filter(Boolean))] : []
  const endpoints = arr(input?.endpoints)
    .map((x) => x.toLowerCase())
    .filter((x) => (SCOPE_ENDPOINTS as readonly string[]).includes(x))
  return { models: arr(input?.models), accounts: arr(input?.accounts), endpoints }
}

export function scopeIsEmpty(scope: KeyScope | null | undefined): boolean {
  if (!scope) return true
  const s = normalizeScope(scope)
  return !s.models.length && !s.accounts.length && !s.endpoints.length
}

export function scopeAllowsEndpoint(scope: KeyScope | null | undefined, ep: string): boolean {
  if (!scope) return true
  const s = normalizeScope(scope)
  return !s.endpoints.length || s.endpoints.includes(ep.toLowerCase())
}

export function scopeAllowsAccount(scope: KeyScope | null | undefined, a: { id: string; label: string }): boolean {
  if (!scope) return true
  const s = normalizeScope(scope)
  if (!s.accounts.length) return true
  return s.accounts.some((x) => x === a.id || x.toLowerCase() === a.label.toLowerCase())
}

/**
 * Tentukan model efektif: request eksplisit > default akun > model pertama yang diizinkan scope > fallback.
 * Kalau request minta model yang gak diizinkan scope → error 'model_not_allowed'.
 */
export function resolveModel(opts: {
  scope?: KeyScope | null
  requested?: string | null
  accountDefault?: string | null
  fallback: string
}): { model: string; error?: 'model_not_allowed' } {
  const s = opts.scope ? normalizeScope(opts.scope) : null
  const req = String(opts.requested || '').trim()
  if (req) {
    if (s && s.models.length && !s.models.includes(req)) return { model: req, error: 'model_not_allowed' }
    return { model: req }
  }
  const ad = String(opts.accountDefault || '').trim()
  if (s && s.models.length) {
    if (ad && s.models.includes(ad)) return { model: ad }
    return { model: s.models[0] }
  }
  return { model: ad || opts.fallback }
}

export function pickNext<T>(eligible: T[], rr: number): { item: T | null; rr: number } {
  if (!eligible.length) return { item: null, rr }
  return { item: eligible[rr % eligible.length], rr: rr + 1 }
}

export function buildGroupTurnSystem(label: string): string {
  return `Kamu ${label}, salah satu peserta diskusi grup. Jawab ringkas 2-4 kalimat dalam bahasa Indonesia. Jangan mengulang pendapat yang sudah ada; tanggapi atau tambah sudut pandang baru.`
}

export function buildGroupTurnUser(topic: string, transcript: string, round: number): string {
  const prev = transcript.trim() ? `Transkrip diskusi sejauh ini:\n${transcript.trim()}\n\n` : ''
  return `Topik: ${topic}\n\n${prev}Giliran kamu (ronde ${round}). Berikan pendapat atau tanggapanmu:`
}

export function buildSummaryPrompt(topic: string, transcript: string): { system: string; user: string } {
  return {
    system: 'Kamu perangkum diskusi. Tulis ringkas, netral, bahasa Indonesia.',
    user: `Topik: ${topic}\n\nTranskrip:\n${transcript.trim()}\n\nRangkum jadi 3-5 poin kesimpulan + satu kesimpulan akhir singkat.`
  }
}

export function buildJudgePrompt(
  question: string,
  answers: { label: string; text: string }[]
): { system: string; user: string } {
  const blocks = answers.map((a, i) => `### Jawaban ${i + 1} — ${a.label}\n${a.text}`).join('\n\n')
  return {
    system: 'Kamu juri netral. Nilai jawaban dengan skor 1-10, pilih pemenang, dan beri revisi singkat. Jawab dalam bahasa Indonesia.',
    user: `Pertanyaan:\n${question}\n\n${blocks}\n\nFormat jawaban: skor tiap jawaban, pemenang, revisi singkat.`
  }
}

/** Parse buffer SSE OpenAI-style -> potongan teks delta + sisa buffer yang belum lengkap. */
export function sseContentDeltas(buffer: string): { deltas: string[]; rest: string } {
  const lines = buffer.split('\n')
  const rest = lines.pop() ?? ''
  const deltas: string[] = []
  for (const raw of lines) {
    const line = raw.trim()
    if (!line.startsWith('data:')) continue
    const payload = line.slice(5).trim()
    if (!payload || payload === '[DONE]') continue
    try {
      const obj = JSON.parse(payload)
      const d = obj?.choices?.[0]?.delta?.content
      if (typeof d === 'string' && d) deltas.push(d)
    } catch {
      /* baris rusak -> abaikan */
    }
  }
  return { deltas, rest }
}

export function modelsPayload(
  only?: string[] | null,
  roster?: RosterEntry[] | null
): { object: 'list'; data: { id: string; object: 'model'; created: number; owned_by: string; description: string }[] } {
  const rIds = Array.isArray(roster) && roster.length ? new Set(roster.map((x) => String(x.id))) : null
  const base = MODELS.filter((m) => !rIds || rIds.has(m.id)).map((m) => ({
    id: m.id,
    object: 'model' as const,
    created: 1700000000,
    owned_by: 'google',
    description: m.description
  }))
  if (Array.isArray(roster) && roster.length) {
    for (const id of rosterCanonical(roster)) {
      if (base.some((m) => m.id === id)) continue
      const desc = roster.find((r) => r.id === id)?.description || 'model dari roster engine'
      base.push({ id, object: 'model', created: 1700000000, owned_by: 'google', description: desc })
    }
  }
  const allow = Array.isArray(only) ? only.map((x) => String(x).trim()).filter(Boolean) : []
  if (!allow.length) return { object: 'list', data: base }
  const ids = new Set(allow)
  const data = base.filter((m) => ids.has(m.id))
  for (const id of ids) {
    if (!data.some((m) => m.id === id)) {
      data.push({ id, object: 'model', created: 1700000000, owned_by: 'google', description: 'scoped model' })
    }
  }
  return { object: 'list', data }
}

// ---------- roster engine & model fallback ----------

export interface RosterEntry {
  id: string
  description?: string
}

/** Rantai fallback default kalau model yang diminta gagal/timeout (urutan kualitas). */
export const FALLBACK_CHAIN = ['gemini-4-neon', 'gemini-4-carbon', 'gemini-helium']
/** Rantai buat `gemini-auto`: mulai paling murah/cepat, naik kalau gagal. */
export const AUTO_CHAIN = ['gemini-helium', 'gemini-4-neon', 'gemini-4-carbon']

/** Ambil id kanonik dari roster engine: buang alias (deskripsi "Alias for …") & id non gemini-*. */
export function rosterCanonical(roster: RosterEntry[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const r of roster || []) {
    const id = String(r?.id || '').trim()
    if (!id || seen.has(id)) continue
    const d = String(r?.description || '').trim()
    if (/^alias\b/i.test(d)) continue
    if (!/^gemini-/.test(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

/** Tebak tier akun dari model yang muncul di rosternya. */
export function accountTierFromRoster(ids: string[]): 'ultra' | 'pro' | 'free' {
  const s = new Set(ids.map((x) => String(x)))
  if (s.has('gemini-4-carbon')) return 'ultra'
  if (s.has('gemini-4-neon') || s.has('gemini-4-argon')) return 'pro'
  return 'free'
}

/**
 * Urutan model yang dicoba buat satu akun: utama → fallback.
 * `gemini-auto` di-expand jadi rantai eskalasi (Helium → Neon → Carbon).
 * `allowed` (scope key) & `roster` (id yang ada di akun) jadi filter; selalu minimal 1 item.
 */
export function modelChain(opts: {
  primary: string
  requested?: string | null
  allowed?: string[] | null
  roster?: string[] | null
}): string[] {
  const allowed = Array.isArray(opts.allowed) && opts.allowed.length ? new Set(opts.allowed) : null
  const roster = Array.isArray(opts.roster) && opts.roster.length ? new Set(opts.roster) : null
  const ok = (m: string): boolean => (!allowed || allowed.has(m)) && (!roster || roster.has(m))
  const out: string[] = []
  const push = (m: string): void => {
    if (m && ok(m) && !out.includes(m)) out.push(m)
  }
  const req = String(opts.requested || '').trim()
  if (req === 'gemini-auto') {
    for (const m of AUTO_CHAIN) push(m)
  } else {
    push(opts.primary)
  }
  for (const m of FALLBACK_CHAIN) push(m)
  if (!out.length) out.push(opts.primary)
  return out
}

export type CooldownKind = 'timeout' | '429' | '5xx' | 'network' | 'other'

/** Lama cooldown akun setelah gagal, tergantung jenis error. */
export function cooldownPenaltyMs(kind: CooldownKind): number {
  switch (kind) {
    case 'timeout':
      return 45000
    case '429':
      return 60000
    case '5xx':
      return 20000
    case 'network':
      return 15000
    default:
      return 15000
  }
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(String(text || '').length / 4))
}

// ---------- kompatibilitas Anthropic /v1/messages & OpenAI /v1/responses ----------

export interface ChatMsgLike {
  role: string
  content: unknown
}

function blocksText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((b: any) => {
      if (typeof b === 'string') return b
      if (b?.type === 'text') return String(b.text ?? '')
      return ''
    })
    .filter(Boolean)
    .join('\n')
}

/** Body Anthropic Messages -> bentuk chat completions internal. */
export function anthropicToChat(body: any): { model: string; messages: ChatMsgLike[]; stream: boolean; maxTokens: number } {
  const messages: ChatMsgLike[] = []
  const sys = blocksText(body?.system)
  if (sys.trim()) messages.push({ role: 'system', content: sys })
  for (const m of Array.isArray(body?.messages) ? body.messages : []) {
    const role = m?.role === 'assistant' ? 'assistant' : 'user'
    if (Array.isArray(m?.content)) {
      const parts: any[] = []
      for (const b of m.content) {
        if (b?.type === 'text') parts.push({ type: 'text', text: String(b.text ?? '') })
        else if (b?.type === 'image' && b?.source?.type === 'base64') {
          parts.push({
            type: 'image_url',
            image_url: { url: `data:${b.source.media_type || 'image/png'};base64,${b.source.data || ''}` }
          })
        } else if (b?.type === 'tool_use') {
          // histori tool call dari assistant -> teks JSON yang dikenali prompt tool
          parts.push({
            type: 'text',
            text: '\n' + JSON.stringify({ tool_calls: [{ id: b.id, name: b.name, arguments: b.input || {} }] })
          })
        } else if (b?.type === 'tool_result') {
          parts.push({
            type: 'text',
            text: `Hasil tool (${b.tool_use_id || 'tool'}): ${blocksText(b.content)}`
          })
        }
      }
      const hasImg = parts.some((p) => p.type === 'image_url')
      messages.push({
        role,
        content: hasImg ? parts : parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n')
      })
    } else {
      messages.push({ role, content: String(m?.content ?? '') })
    }
  }
  return {
    model: String(body?.model || ''),
    messages,
    stream: body?.stream === true,
    maxTokens: Math.max(1, Math.floor(Number(body?.max_tokens) || 1024))
  }
}

export function anthropicResponse(
  text: string,
  model: string,
  usage?: { inputTokens?: number; outputTokens?: number }
): unknown {
  return {
    id: 'msg_' + Math.random().toString(36).slice(2, 14),
    type: 'message',
    role: 'assistant',
    model,
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: usage?.inputTokens ?? 0,
      output_tokens: usage?.outputTokens ?? estimateTokens(text)
    }
  }
}

function sseBlock(type: string, data: unknown): string {
  return `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`
}

/** SSE Anthropic buat jawaban penuh (satu text_delta). */
export function anthropicSse(text: string, model: string): string {
  const msgId = 'msg_' + Math.random().toString(36).slice(2, 14)
  const out = Math.max(1, estimateTokens(text))
  return [
    sseBlock('message_start', {
      type: 'message_start',
      message: {
        id: msgId,
        type: 'message',
        role: 'assistant',
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 0, output_tokens: 0 }
      }
    }),
    sseBlock('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
    sseBlock('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }),
    sseBlock('content_block_stop', { type: 'content_block_stop', index: 0 }),
    sseBlock('message_delta', {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: { output_tokens: out }
    }),
    sseBlock('message_stop', { type: 'message_stop' })
  ].join('')
}

/** Body OpenAI Responses (/v1/responses) -> bentuk chat completions internal. */
export function responsesToChat(body: any): { model: string; messages: ChatMsgLike[]; stream: boolean } {
  const messages: ChatMsgLike[] = []
  const instr = blocksText(body?.instructions)
  if (instr.trim()) messages.push({ role: 'system', content: instr })
  const toText = (c: unknown): string => {
    if (typeof c === 'string') return c
    if (Array.isArray(c)) {
      return c
        .map((b: any) => (b?.type === 'input_text' || b?.type === 'text' ? String(b.text ?? '') : ''))
        .filter(Boolean)
        .join('\n')
    }
    return ''
  }
  const input = body?.input
  if (typeof input === 'string') messages.push({ role: 'user', content: input })
  else if (Array.isArray(input)) {
    for (const it of input) {
      if (typeof it === 'string') {
        messages.push({ role: 'user', content: it })
        continue
      }
      const role = it?.role === 'assistant' ? 'assistant' : it?.role === 'system' || it?.role === 'developer' ? 'system' : 'user'
      messages.push({ role, content: toText(it?.content ?? it?.text ?? '') })
    }
  }
  return { model: String(body?.model || ''), messages, stream: body?.stream === true }
}

export function responsesObject(text: string, model: string, id?: string): unknown {
  const respId = id || 'resp_' + Math.random().toString(36).slice(2, 14)
  const msgId = 'msg_' + Math.random().toString(36).slice(2, 14)
  const out = estimateTokens(text)
  return {
    id: respId,
    object: 'response',
    created_at: Math.floor(Date.now() / 1000),
    status: 'completed',
    model,
    output: [
      {
        id: msgId,
        type: 'message',
        status: 'completed',
        role: 'assistant',
        content: [{ type: 'output_text', text, annotations: [] }]
      }
    ],
    output_text: text,
    usage: { input_tokens: 0, output_tokens: out, total_tokens: out }
  }
}

/** SSE OpenAI Responses buat jawaban penuh. */
export function responsesSse(text: string, model: string): string {
  const respId = 'resp_' + Math.random().toString(36).slice(2, 14)
  const msgId = 'msg_' + Math.random().toString(36).slice(2, 14)
  const final = responsesObject(text, model, respId)
  const item = (final as any).output[0]
  const inProgress = { ...(final as any), status: 'in_progress', output: [] }
  return [
    sseBlock('response.created', { type: 'response.created', response: inProgress }),
    sseBlock('response.in_progress', { type: 'response.in_progress', response: inProgress }),
    sseBlock('response.output_item.added', {
      type: 'response.output_item.added',
      output_index: 0,
      item: { id: msgId, type: 'message', status: 'in_progress', role: 'assistant', content: [] }
    }),
    sseBlock('response.content_part.added', {
      type: 'response.content_part.added',
      item_id: msgId,
      output_index: 0,
      content_index: 0,
      part: { type: 'output_text', text: '', annotations: [] }
    }),
    sseBlock('response.output_text.delta', {
      type: 'response.output_text.delta',
      item_id: msgId,
      output_index: 0,
      content_index: 0,
      delta: text
    }),
    sseBlock('response.output_text.done', {
      type: 'response.output_text.done',
      item_id: msgId,
      output_index: 0,
      content_index: 0,
      text
    }),
    sseBlock('response.content_part.done', {
      type: 'response.content_part.done',
      item_id: msgId,
      output_index: 0,
      content_index: 0,
      part: { type: 'output_text', text, annotations: [] }
    }),
    sseBlock('response.output_item.done', { type: 'response.output_item.done', output_index: 0, item }),
    sseBlock('response.completed', { type: 'response.completed', response: final })
  ].join('')
}

/** Tambahin instruksi JSON ke messages kalau request pakai `response_format`. */
export function applyResponseFormat(messages: ChatMsgLike[], rf: any): ChatMsgLike[] {
  const t = String(rf?.type || '')
  if (t !== 'json_object' && t !== 'json_schema') return messages
  let instr = 'Balas HANYA dengan satu objek JSON valid. Tanpa teks pembuka/penutup, tanpa code fence.'
  if (t === 'json_schema') {
    const js = rf?.json_schema || {}
    const schema = js.schema ?? rf?.json_schema ?? null
    if (js.name) instr += ` Skema: ${js.name}.`
    if (schema) instr += ` Ikuti JSON Schema ini: ${JSON.stringify(schema)}`
  }
  return [{ role: 'system', content: instr }, ...messages]
}

// ---------- log export ----------

function csvCell(v: unknown): string {
  const s = String(v ?? '')
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

/** Export request inspector ke CSV (header + baris). */
export function logsToCsv(entries: { ts: number; endpoint: string; key: string; keyPrefix: string; model: string; account: string; ok: boolean; status: number; ms: number; stream: boolean; error?: string }[]): string {
  const head = ['time', 'endpoint', 'key', 'key_prefix', 'model', 'account', 'ok', 'status', 'ms', 'stream', 'error']
  const rows = entries.map((e) =>
    [
      new Date(e.ts).toISOString(),
      e.endpoint,
      e.key,
      e.keyPrefix,
      e.model,
      e.account,
      e.ok ? 'true' : 'false',
      e.status,
      e.ms,
      e.stream ? 'true' : 'false',
      e.error || ''
    ]
      .map(csvCell)
      .join(',')
  )
  return [head.join(','), ...rows].join('\r\n')
}


// ---------- Arena: Elo + parse pemenang juri ----------

export interface EloEntry {
  rating: number
  wins: number
  losses: number
  draws: number
  matches: number
}

export const ELO_START = 1500
export const ELO_K = 24

/** Update Elo 2 pemain: scoreA 1 (A menang) / 0.5 (seri) / 0 (B menang). */
export function eloUpdate(ra: number, rb: number, scoreA: number): [number, number] {
  const ea = 1 / (1 + Math.pow(10, (rb - ra) / 400))
  const eb = 1 - ea
  return [Math.round(ra + ELO_K * (scoreA - ea)), Math.round(rb + ELO_K * ((1 - scoreA) - eb))]
}

export function applyElo(
  ratings: Record<string, EloEntry>,
  a: string,
  b: string,
  winner: 'a' | 'b' | 'draw'
): Record<string, EloEntry> {
  const ba = ratings[a] || { rating: ELO_START, wins: 0, losses: 0, draws: 0, matches: 0 }
  const bb = ratings[b] || { rating: ELO_START, wins: 0, losses: 0, draws: 0, matches: 0 }
  const scoreA = winner === 'a' ? 1 : winner === 'b' ? 0 : 0.5
  const [na, nb] = eloUpdate(ba.rating, bb.rating, scoreA)
  return {
    ...ratings,
    [a]: {
      rating: na,
      matches: ba.matches + 1,
      wins: ba.wins + (winner === 'a' ? 1 : 0),
      losses: ba.losses + (winner === 'b' ? 1 : 0),
      draws: ba.draws + (winner === 'draw' ? 1 : 0)
    },
    [b]: {
      rating: nb,
      matches: bb.matches + 1,
      wins: bb.wins + (winner === 'b' ? 1 : 0),
      losses: bb.losses + (winner === 'a' ? 1 : 0),
      draws: bb.draws + (winner === 'draw' ? 1 : 0)
    }
  }
}

/** Prompt juri Arena: minta JSON {winner: "A"|"B"|"draw", scoreA, scoreB, reason}. */
export function buildArenaJudgePrompt(
  question: string,
  a: { model: string; text: string },
  b: { model: string; text: string }
): { system: string; user: string } {
  return {
    system:
      'Kamu juri netral untuk duel dua AI. Nilai jawaban A dan B (skor 1-10), tentukan pemenang. ' +
      'Balas HANYA satu objek JSON valid: {"winner":"A"|"B"|"draw","scoreA":<1-10>,"scoreB":<1-10>,"reason":"<alasan singkat>"}. Tanpa teks lain, tanpa code fence.',
    user: `Pertanyaan:\n${question}\n\n### Jawaban A (${a.model})\n${a.text}\n\n### Jawaban B (${b.model})\n${b.text}\n\nSiapa pemenangnya? Balas JSON sesuai format.`
  }
}

/** Parse jawaban juri jadi 'a' | 'b' | 'draw' | null (gak kebaca). */
export function parseJudgeWinner(text: string): 'a' | 'b' | 'draw' | null {
  const t = String(text || '')
  const block = /\{[\s\S]*\}/.exec(t)
  if (block) {
    try {
      const j = JSON.parse(block[0])
      const w = String(j?.winner ?? j?.pemenang ?? '').trim().toLowerCase()
      if (w === 'a' || w === 'jawaban a' || w === '1' || w === 'jawaban 1') return 'a'
      if (w === 'b' || w === 'jawaban b' || w === '2' || w === 'jawaban 2') return 'b'
      if (w === 'draw' || w === 'seri' || w === 'tie') return 'draw'
    } catch {
      /* lanjut regex */
    }
  }
  const pm = /pemenang\s*[:\-]?\s*([^\n]+)/i.exec(t)
  const scope = (pm ? pm[1] : t).toLowerCase()
  if (/\b(seri|draw|tie)\b/.test(scope)) return 'draw'
  if (/(^|[^a-z])a([^a-z]|$)/.test(scope) || /jawaban\s*1\b/.test(scope)) return 'a'
  if (/(^|[^a-z])b([^a-z]|$)/.test(scope) || /jawaban\s*2\b/.test(scope)) return 'b'
  return null
}

// ---------- Tool calling (shim berbasis prompt) ----------

export interface NormalizedTool {
  name: string
  description: string
  parameters: unknown
}

export interface ToolCall {
  id: string
  name: string
  arguments: Record<string, unknown>
}

function newCallId(): string {
  return 'call_' + Math.random().toString(36).slice(2, 12)
}

/** Normalisasi definisi tool dari format OpenAI atau Anthropic. */
export function normalizeTools(tools: unknown, style: 'openai' | 'anthropic'): NormalizedTool[] {
  if (!Array.isArray(tools)) return []
  const out: NormalizedTool[] = []
  for (const t of tools as any[]) {
    if (style === 'openai') {
      const f = t?.function || t
      if (f?.name) out.push({ name: String(f.name), description: String(f.description || ''), parameters: f.parameters ?? f.input_schema ?? null })
    } else if (t?.name) {
      out.push({ name: String(t.name), description: String(t.description || ''), parameters: t.input_schema ?? t.parameters ?? null })
    }
  }
  return out
}

/** Instruksi sistem buat model web: daftar tool + format JSON panggilan. */
export function toolsInstruction(tools: NormalizedTool[], force?: string | null): string {
  const lines = tools.map((t) => `- ${t.name}: ${t.description || '(tanpa deskripsi)'} — parameter (JSON Schema): ${JSON.stringify(t.parameters ?? { type: 'object', properties: {} })}`)
  let s =
    '[TUGAS: TOOL CALL] Kamu punya tool berikut:\n' +
    lines.join('\n') +
    '\nATURAN: kalau permintaan butuh data/aksi dari tool itu, balas HANYA satu JSON valid: {"tool_calls":[{"name":"<nama_tool>","arguments":{...}}]} — tanpa teks lain, tanpa code fence; boleh beberapa item dalam array. ' +
    'Kalau permintaan TIDAK butuh tool, jawab normal biasa (jangan pura-pura manggil tool). Jangan mengarang hasil tool — hasil tool akan dikirim balik oleh sistem di pesan berikutnya.'
  if (force) s += `\nWAJIB memanggil tool "${force}" sekarang — balas HANYA JSON tool_calls.`
  return s
}

/**
 * Tempel directive tool ke pesan user terakhir (model web nurut kalau instruksi ada di pesan user).
 * Kalau `afterToolResult` true: kasih system hint buat jawab natural pakai hasil tool.
 */
export function withToolsDirective(
  messages: ChatMsgLike[],
  directive: string,
  opts?: { afterToolResult?: boolean }
): ChatMsgLike[] {
  if (opts?.afterToolResult) {
    return [
      {
        role: 'system',
        content:
          'Hasil tool sudah dikirim di pesan terakhir. Jawab permintaan pengguna secara natural memakai hasil tool itu. ' +
          'Kalau masih perlu tool lain, balas HANYA JSON {"tool_calls":[{"name":"...","arguments":{...}}]}; kalau sudah cukup, jawab normal.'
      },
      ...messages
    ]
  }
  const asText = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? blocksText(c) : String(c ?? ''))
  let idx = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      idx = i
      break
    }
  }
  if (idx < 0) return [{ role: 'user', content: directive }, ...messages]
  const last = messages[idx]
  let merged: ChatMsgLike
  if (Array.isArray(last.content)) {
    const images = (last.content as any[]).filter((p) => p?.type === 'image_url')
    merged = {
      role: 'user',
      content: [{ type: 'text', text: directive + '\n\nPermintaan pengguna: ' + asText(last.content) }, ...images]
    }
  } else {
    merged = { role: 'user', content: directive + '\n\nPermintaan pengguna: ' + asText(last.content) }
  }
  return [...messages.slice(0, idx), merged, ...messages.slice(idx + 1)]
}

/** Cari & validasi JSON tool_calls dari output teks model. */
export function parseToolCalls(text: string): ToolCall[] | null {
  const raw = String(text || '')
  const candidates: string[] = []
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw)
  if (fence) candidates.push(fence[1])
  candidates.push(raw.trim())
  const bb = /\{[\s\S]*\}/.exec(raw)
  if (bb) candidates.push(bb[0])
  for (const c of candidates) {
    let obj: any
    try {
      obj = JSON.parse(c.trim())
    } catch {
      continue
    }
    let arr: any[] | null = null
    if (Array.isArray(obj?.tool_calls)) arr = obj.tool_calls
    else if (obj?.name && (obj.arguments !== undefined || obj.input !== undefined)) arr = [obj]
    if (!arr) continue
    const calls: ToolCall[] = []
    for (const it of arr) {
      const name = String(it?.name || it?.function?.name || '').trim()
      if (!name) continue
      let args: any = it?.arguments ?? it?.function?.arguments ?? it?.input ?? {}
      if (typeof args === 'string') {
        try {
          args = JSON.parse(args)
        } catch {
          args = {}
        }
      }
      calls.push({ id: String(it?.id || newCallId()), name, arguments: args && typeof args === 'object' ? args : {} })
    }
    if (calls.length) return calls
  }
  return null
}

/** Convert histori chat OpenAI (termasuk role 'tool' & assistant.tool_calls) jadi messages teks biasa. */
export function openAIToolHistory(messages: any[]): ChatMsgLike[] {
  const out: ChatMsgLike[] = []
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m) continue
    if (m.role === 'tool') {
      out.push({ role: 'user', content: `Hasil tool (${m.name || m.tool_call_id || 'tool'}): ${blocksText(m.content)}` })
      continue
    }
    if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      const calls = m.tool_calls.map((tc: any) => ({
        id: tc?.id || newCallId(),
        name: tc?.function?.name || tc?.name || 'tool',
        arguments: (() => {
          let a: any = tc?.function?.arguments ?? tc?.arguments ?? {}
          if (typeof a === 'string') {
            try {
              a = JSON.parse(a)
            } catch {
              a = {}
            }
          }
          return a && typeof a === 'object' ? a : {}
        })()
      }))
      const base = blocksText(m.content)
      out.push({ role: 'assistant', content: (base ? base + '\n' : '') + JSON.stringify({ tool_calls: calls }) })
      continue
    }
    out.push({ role: String(m.role || 'user'), content: m.content })
  }
  return out
}

function toArgString(args: Record<string, unknown>): string {
  try {
    return JSON.stringify(args ?? {})
  } catch {
    return '{}'
  }
}

export function openaiToolResponse(calls: ToolCall[], text: string, model: string): unknown {
  const content = String(text || '').trim()
  return {
    id: 'chatcmpl-' + Math.random().toString(36).slice(2, 14),
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: content ? content : null,
          tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: toArgString(c.arguments) } }))
        },
        finish_reason: 'tool_calls'
      }
    ],
    usage: { prompt_tokens: 0, completion_tokens: estimateTokens(text), total_tokens: estimateTokens(text) }
  }
}

/** SSE OpenAI chat.completion.chunk: teks biasa atau tool_calls. */
export function openaiSse(text: string, model: string, calls?: ToolCall[] | null): string {
  const id = 'chatcmpl-' + Math.random().toString(36).slice(2, 14)
  const created = Math.floor(Date.now() / 1000)
  const chunk = (delta: any, finish: string | null = null): string =>
    'data: ' + JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta, finish_reason: finish }] }) + '\n\n'
  const out: string[] = [chunk({ role: 'assistant' })]
  if (calls && calls.length) {
    calls.forEach((c, i) => {
      out.push(chunk({ tool_calls: [{ index: i, id: c.id, type: 'function', function: { name: c.name, arguments: toArgString(c.arguments) } }] }))
    })
    out.push(chunk({}, 'tool_calls'))
  } else {
    if (text) out.push(chunk({ content: text }))
    out.push(chunk({}, 'stop'))
  }
  out.push('data: [DONE]\n\n')
  return out.join('')
}

export function anthropicToolResponse(calls: ToolCall[], text: string, model: string): unknown {
  const content: unknown[] = []
  const txt = String(text || '').trim()
  if (txt) content.push({ type: 'text', text: txt })
  for (const c of calls) content.push({ type: 'tool_use', id: c.id, name: c.name, input: c.arguments })
  return {
    id: 'msg_' + Math.random().toString(36).slice(2, 14),
    type: 'message',
    role: 'assistant',
    model,
    content,
    stop_reason: 'tool_use',
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: estimateTokens(text) }
  }
}

export function anthropicToolSse(calls: ToolCall[], text: string, model: string): string {
  const msgId = 'msg_' + Math.random().toString(36).slice(2, 14)
  const out: string[] = []
  const ev = (type: string, data: unknown): void => {
    out.push(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)
  }
  ev('message_start', {
    type: 'message_start',
    message: { id: msgId, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } }
  })
  let idx = 0
  const txt = String(text || '').trim()
  if (txt) {
    ev('content_block_start', { type: 'content_block_start', index: idx, content_block: { type: 'text', text: '' } })
    ev('content_block_delta', { type: 'content_block_delta', index: idx, delta: { type: 'text_delta', text: txt } })
    ev('content_block_stop', { type: 'content_block_stop', index: idx })
    idx++
  }
  for (const c of calls) {
    ev('content_block_start', { type: 'content_block_start', index: idx, content_block: { type: 'tool_use', id: c.id, name: c.name, input: {} } })
    ev('content_block_delta', { type: 'content_block_delta', index: idx, delta: { type: 'input_json_delta', partial_json: toArgString(c.arguments) } })
    ev('content_block_stop', { type: 'content_block_stop', index: idx })
    idx++
  }
  ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: estimateTokens(text) } })
  ev('message_stop', { type: 'message_stop' })
  return out.join('')
}


export function openaiTextResponse(text: string, model: string): unknown {
  return {
    id: 'chatcmpl-' + Math.random().toString(36).slice(2, 14),
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, message: { role: 'assistant', content: String(text || '') }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 0, completion_tokens: estimateTokens(text), total_tokens: estimateTokens(text) }
  }
}
