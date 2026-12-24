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

export function modelsPayload(only?: string[] | null): { object: 'list'; data: { id: string; object: 'model'; created: number; owned_by: string; description: string }[] } {
  const base = MODELS.map((m) => ({
    id: m.id,
    object: 'model' as const,
    created: 1700000000,
    owned_by: 'google',
    description: m.description
  }))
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
