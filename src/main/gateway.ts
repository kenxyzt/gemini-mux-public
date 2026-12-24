import http from 'node:http'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { DEFAULT_MODEL } from '../shared/models'
import type {
  GatewayState,
  GroupResult,
  GroupTurn,
  PanelAnswer,
  PanelResult,
  PlayResult,
  RequestLogEntry
} from '../shared/types'
import {
  applyResponseFormat,
  anthropicResponse,
  anthropicSse,
  anthropicToChat,
  bumpStat,
  buildGroupTurnSystem,
  buildGroupTurnUser,
  buildJudgePrompt,
  buildSummaryPrompt,
  cooldownPenaltyMs,
  estimateTokens,
  keyLimitHit,
  modelChain as modelChainCore,
  modelsPayload,
  normalizeStat,
  pickNext,
  resolveModel,
  responsesObject,
  responsesSse,
  responsesToChat,
  scopeAllowsAccount,
  scopeAllowsEndpoint,
  sseContentDeltas,
  type CooldownKind,
  type RosterEntry
} from './core'
import type { EngineManager } from './engine'
import type { StoredAccount, StoredKey, Vault } from './vault'

type ChatMsg = { role: string; content: unknown }

const CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS'
}

function httpError(status: number, code: string, message: string): Error {
  return Object.assign(new Error(message), { status, code })
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  if (res.headersSent) {
    res.end()
    return
  }
  const body = JSON.stringify(data)
  res.writeHead(status, { ...CORS, 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) })
  res.end(body)
}

async function readJson(req: http.IncomingMessage): Promise<any> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req) {
    const buf = typeof c === 'string' ? Buffer.from(c) : (c as Buffer)
    size += buf.length
    if (size > 20 * 1024 * 1024) throw httpError(413, 'request_too_large', 'body terlalu besar (maks 20 MB)')
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw.trim()) return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw httpError(400, 'invalid_request_error', 'body bukan JSON yang valid')
  }
}

export class Gateway {
  private server: http.Server | null = null
  private rr = 0
  private cooldown = new Map<string, number>()
  private state: GatewayState
  private active = 0
  private recent: RequestLogEntry[] = []
  private alertFn: ((kind: string, text: string) => void) | null = null
  private logListener: ((e: RequestLogEntry) => void) | null = null
  private startedAt = Date.now()
  private counters = {
    requests: 0,
    ok: 0,
    errors: 0,
    byEndpoint: {} as Record<string, { count: number; ok: number; err: number; totalMs: number }>,
    byModel: {} as Record<string, { count: number; ok: number; err: number; totalMs: number }>,
    byAccount: {} as Record<string, { count: number; ok: number; err: number; totalMs: number }>
  }

  constructor(
    private vault: Vault,
    private engines: EngineManager,
    private notify: () => void
  ) {
    this.state = {
      running: false,
      host: '127.0.0.1',
      port: vault.data.settings.gatewayPort,
      baseUrl: `http://127.0.0.1:${vault.data.settings.gatewayPort}/v1`,
      error: null
    }
  }

  snapshot(): GatewayState {
    return { ...this.state }
  }

  /** true kalau gak ada request yang lagi jalan (dipakai EngineManager buat resync cookie aman). */
  isIdle(): boolean {
    return this.active === 0
  }

  setAlerter(fn: (kind: string, text: string) => void): void {
    this.alertFn = fn
  }

  /** Log request terakhir (paling baru dulu, maks 100) buat request inspector. */
  logs(): RequestLogEntry[] {
    return this.recent.map((e) => ({ ...e }))
  }

  /** Listener buat push log realtime ke renderer. */
  setLogListener(fn: ((e: RequestLogEntry) => void) | null): void {
    this.logListener = fn
  }

  /** Ringkasan buat GET /metrics (health monitoring). */
  metrics(): Record<string, unknown> {
    const accounts = this.vault.data.accounts.map((a) => {
      const info = this.engines.info(a.id)
      return {
        label: a.label,
        loggedIn: a.loggedIn,
        allowApi: a.allowApi,
        tier: a.tier || null,
        engine: info,
        cooldownMs: Math.max(0, (this.cooldown.get(a.id) || 0) - Date.now())
      }
    })
    return {
      ok: true,
      service: 'geminimux-gateway',
      uptimeSec: Math.round((Date.now() - this.startedAt) / 1000),
      activeRequests: this.active,
      gateway: this.snapshot(),
      pool: { accounts: this.vault.data.accounts.length, ready: this.eligible().length },
      accounts,
      stats: this.counters,
      memoryMb: Math.round(process.memoryUsage().rss / 1048576)
    }
  }

  async start(): Promise<boolean> {
    if (this.server) return true
    const port = this.vault.data.settings.gatewayPort
    const server = http.createServer((req, res) => {
      void this.handle(req, res)
    })
    const ok = await new Promise<boolean>((resolve) => {
      const onError = (e: NodeJS.ErrnoException) => {
        this.state.error = e?.code === 'EADDRINUSE' ? `Port ${port} sudah dipakai proses lain` : String(e?.message || e)
        resolve(false)
      }
      server.once('error', onError)
      server.listen(port, '127.0.0.1', () => {
        server.removeListener('error', onError)
        resolve(true)
      })
    })
    this.state.port = port
    this.state.baseUrl = `http://127.0.0.1:${port}/v1`
    if (!ok) {
      this.state.running = false
      this.notify()
      return false
    }
    this.server = server
    this.state.running = true
    this.state.host = '127.0.0.1'
    this.state.error = null
    this.notify()
    return true
  }

  async stop(): Promise<void> {
    const s = this.server
    this.server = null
    if (s) {
      await new Promise<void>((resolve) => {
        s.close(() => resolve())
        s.closeAllConnections?.()
      })
    }
    this.state.running = false
    this.notify()
  }

  async restart(): Promise<boolean> {
    await this.stop()
    return this.start()
  }

  // ---------- pool & account selection ----------

  private eligible(key?: StoredKey): StoredAccount[] {
    const scope = key?.scope
    const now = Date.now()
    return this.vault.data.accounts.filter(
      (a) =>
        a.loggedIn &&
        a.allowApi &&
        scopeAllowsAccount(scope, a) &&
        this.engines.info(a.id).healthy &&
        (this.cooldown.get(a.id) ?? 0) < now
    )
  }

  private candidates(limit = 3, key?: StoredKey, pin?: string | null): StoredAccount[] {
    const pinRef = String(pin || '').trim()
    if (pinRef) {
      const a = this.vault.data.accounts.find(
        (x) => x.id === pinRef || x.label.toLowerCase() === pinRef.toLowerCase()
      )
      if (!a) throw httpError(400, 'account_not_found', `account_not_found: akun "${pinRef}" gak ketemu`)
      if (!scopeAllowsAccount(key?.scope, a)) {
        throw httpError(403, 'account_not_allowed', `account_not_allowed: key "${key?.label || ''}" gak boleh pakai akun "${a.label}"`)
      }
      if (!a.loggedIn || !a.allowApi || !this.engines.info(a.id).healthy) {
        throw httpError(503, 'no_accounts', `no_accounts: akun "${a.label}" belum siap (login/API/engine)`)
      }
      return [a]
    }
    const elig = this.eligible(key)
    const out: StoredAccount[] = []
    for (let i = 0; i < elig.length && out.length < limit; i++) {
      const pick = pickNext(elig, this.rr)
      this.rr = pick.rr
      if (pick.item && !out.includes(pick.item)) out.push(pick.item)
    }
    return out
  }

  private resolveAccounts(refs: string[] | undefined, limit: number, key?: StoredKey): StoredAccount[] {
    const all = this.vault.data.accounts
    if (refs && refs.length) {
      const out: StoredAccount[] = []
      for (const r of refs) {
        const a =
          all.find((x) => x.id === r) ||
          all.find((x) => x.label.toLowerCase() === String(r).toLowerCase())
        if (a && !out.includes(a) && scopeAllowsAccount(key?.scope, a)) out.push(a)
      }
      return out.slice(0, limit)
    }
    const elig = this.eligible(key)
    const out: StoredAccount[] = []
    let rr = this.rr
    for (let i = 0; i < elig.length && out.length < limit; i++) {
      const pick = pickNext(elig, rr)
      rr = pick.rr
      if (pick.item && !out.includes(pick.item)) out.push(pick.item)
    }
    this.rr = rr
    return out
  }

  /** Model efektif buat akun: request eksplisit > default akun > model pertama yang diizinkan scope > DEFAULT. */
  private modelFor(acct: StoredAccount, requested?: string | null, key?: StoredKey): string {
    return resolveModel({ scope: key?.scope, requested, accountDefault: acct.defaultModel, fallback: DEFAULT_MODEL }).model
  }

  /** Urutan model buat akun ini: utama → fallback (hormati scope key & roster akun). */
  private modelChain(acct: StoredAccount, requested?: string | null, key?: StoredKey): string[] {
    const primary = this.modelFor(acct, requested, key)
    const roster = Array.isArray(acct.models) && acct.models.length ? acct.models : null
    return modelChainCore({ primary, requested, allowed: key?.scope?.models, roster })
  }

  /** Semua id model yang dikenal (gabungan roster akun + roster engine live). */
  private unionRosterIds(): string[] {
    const ids = new Set<string>()
    for (const a of this.vault.data.accounts) {
      for (const m of a.models || []) ids.add(String(m))
      for (const r of this.engines.roster(a.id)) ids.add(r.id)
    }
    return [...ids]
  }

  /** Roster gabungan buat /v1/models (deskripsi dari engine kalau ada). */
  private unionRoster(): RosterEntry[] {
    const map = new Map<string, string>()
    for (const a of this.vault.data.accounts) {
      for (const m of a.models || []) if (!map.has(m)) map.set(m, '')
      for (const r of this.engines.roster(a.id)) map.set(r.id, r.description || map.get(r.id) || '')
    }
    return [...map.entries()].map(([id, description]) => ({ id, description }))
  }

  /** Tolak model yang gak ada di roster (kalau roster udah kebaca) dengan 400 cepat. */
  private assertModelKnown(requested?: string | null): void {
    const req = String(requested || '').trim()
    if (!req || req === 'gemini-auto') return
    const ids = this.unionRosterIds()
    if (!ids.length) return
    if (!ids.includes(req)) {
      const sample = ids.filter((id) => /^gemini-/.test(id)).slice(0, 10).join(', ')
      throw httpError(400, 'model_not_found', `model_not_found: model "${req}" gak ada di roster akun. Contoh: ${sample}`)
    }
  }

  private assertEndpoint(key: StoredKey, ep: 'chat' | 'panel' | 'group'): void {
    if (!scopeAllowsEndpoint(key.scope, ep)) {
      throw httpError(403, 'endpoint_not_allowed', `endpoint_not_allowed: key "${key.label}" gak boleh akses ${ep}`)
    }
  }

  private assertModel(key: StoredKey, requested?: string | null): void {
    const r = resolveModel({ scope: key.scope, requested, accountDefault: null, fallback: DEFAULT_MODEL })
    if (r.error) throw httpError(403, r.error, `${r.error}: model "${requested}" gak diizinkan buat key "${key.label}"`)
  }

  private beginLog(endpoint: string, key: StoredKey, model: string, stream: boolean): RequestLogEntry {
    return {
      id: randomUUID().slice(0, 8),
      ts: Date.now(),
      endpoint,
      key: key.label,
      keyPrefix: key.prefix,
      model: model || 'auto',
      account: '',
      ok: false,
      status: 0,
      ms: 0,
      stream
    }
  }

  private finishLog(e: RequestLogEntry, status: number, error?: string): void {
    e.ms = Date.now() - e.ts
    e.status = status
    e.ok = status >= 200 && status < 300 && !error
    if (error) e.error = String(error).slice(0, 200)
    this.recent.unshift(e)
    if (this.recent.length > 100) this.recent.length = 100
    const c = this.counters
    c.requests++
    if (e.ok) c.ok++
    else c.errors++
    const bump = (bucket: Record<string, { count: number; ok: number; err: number; totalMs: number }>, k: string): void => {
      const key = String(k || '').trim()
      if (!key) return
      const b = bucket[key] || (bucket[key] = { count: 0, ok: 0, err: 0, totalMs: 0 })
      b.count++
      if (e.ok) b.ok++
      else b.err++
      b.totalMs += e.ms
    }
    bump(c.byEndpoint, e.endpoint.replace(/^\/v1\//, ''))
    bump(c.byModel, e.model)
    bump(c.byAccount, e.account)
    try {
      this.logListener?.({ ...e })
    } catch {
      /* ignore */
    }
  }

  // ---------- sidecar calls ----------

  private async safeRefresh(accountId: string): Promise<void> {
    try {
      await this.engines.refresh(accountId)
    } catch {
      /* engine gak bisa start ulang -> biar failover yang urus */
    }
  }

  /**
   * Satu completion non-stream ke sidecar milik 1 akun.
   * Coba rantai model (utama → fallback) sebelum nyerah; auto-refresh cookie sekali kalau 401.
   */
  async completeWith(acct: StoredAccount, model: string, messages: ChatMsg[], signal?: AbortSignal, key?: StoredKey): Promise<PanelAnswer> {
    this.active++
    try {
      return await this.completeWithInner(acct, model, messages, signal, key)
    } finally {
      this.active--
    }
  }

  private async completeWithInner(
    acct: StoredAccount,
    requested: string,
    messages: ChatMsg[],
    signal?: AbortSignal,
    key?: StoredKey
  ): Promise<PanelAnswer> {
    const t0 = Date.now()
    const chain = this.modelChain(acct, requested, key)
    let lastErr = ''
    let lastKind: CooldownKind = 'other'
    for (const model of chain) {
      const body = JSON.stringify({ model, messages, stream: false })
      for (let attempt = 0; attempt < 2; attempt++) {
        if (signal?.aborted) {
          return { accountId: acct.id, label: acct.label, ok: false, text: '', ms: Date.now() - t0, error: 'dibatalkan' }
        }
        const info = this.engines.info(acct.id)
        if (!info.running || !info.port) {
          return { accountId: acct.id, label: acct.label, ok: false, text: '', ms: Date.now() - t0, error: 'engine belum jalan' }
        }
        try {
          const resp = await fetch(`http://127.0.0.1:${info.port}/v1/chat/completions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body,
            signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60000)]) : AbortSignal.timeout(60000)
          })
          if (resp.ok) {
            const data = (await resp.json()) as any
            const text = String(data?.choices?.[0]?.message?.content ?? '')
            return { accountId: acct.id, label: acct.label, ok: true, text, ms: Date.now() - t0, model }
          }
          const errText = await resp.text().catch(() => '')
          if (resp.status === 401 && attempt === 0) {
            await this.safeRefresh(acct.id)
            continue
          }
          lastErr = `upstream HTTP ${resp.status}${errText ? ': ' + errText.slice(0, 160) : ''}`
          lastKind = resp.status === 429 ? '429' : resp.status >= 500 ? '5xx' : 'other'
          break
        } catch (e: any) {
          if (signal?.aborted) {
            return { accountId: acct.id, label: acct.label, ok: false, text: '', ms: Date.now() - t0, error: 'dibatalkan' }
          }
          if (e?.name === 'TimeoutError') {
            lastErr = `timeout 60 dtk (${model}) — model gak jawab`
            lastKind = 'timeout'
            break
          }
          lastErr = String(e?.message || e)
          lastKind = 'network'
          if (attempt === 0) {
            await this.safeRefresh(acct.id)
            continue
          }
          break
        }
      }
    }
    if (lastKind === 'timeout' || lastKind === '5xx' || lastKind === '429') {
      this.cooldown.set(acct.id, Date.now() + cooldownPenaltyMs(lastKind))
    }
    return { accountId: acct.id, label: acct.label, ok: false, text: '', ms: Date.now() - t0, error: lastErr || 'semua model gagal' }
  }

  // ---------- fitur publik (dipakai HTTP & IPC) ----------

  async directChat(opts: { accountId?: string | null; model?: string; messages: ChatMsg[]; key?: StoredKey }): Promise<PlayResult> {
    const t0 = Date.now()
    let acct: StoredAccount | undefined
    if (opts.accountId) acct = this.vault.data.accounts.find((a) => a.id === opts.accountId)
    if (!acct) {
      const elig = this.eligible(opts.key)
      if (!elig.length) {
        return { ok: false, text: '', error: 'no_accounts: belum ada akun Gemini yang login & siap dipakai', accountId: null, label: null, ms: 0 }
      }
      const pick = pickNext(elig, this.rr)
      this.rr = pick.rr
      acct = pick.item ?? undefined
    }
    if (!acct) return { ok: false, text: '', error: 'akun gak ketemu', accountId: null, label: null, ms: 0 }
    const r = await this.completeWith(acct, opts.model || '', opts.messages, undefined, opts.key)
    return { ok: r.ok, text: r.text, error: r.error, accountId: acct.id, label: acct.label, ms: Date.now() - t0 }
  }

  /** Completion streaming (SSE dari sidecar) buat Playground — delta teks dikirim via onDelta. */
  async chatStream(opts: {
    accountId?: string | null
    model?: string
    messages: ChatMsg[]
    onDelta?: (text: string) => void
    signal?: AbortSignal
    key?: StoredKey
  }): Promise<PlayResult> {
    const requestedModel = opts.model
    const t0 = Date.now()
    this.active++
    try {
      let acct: StoredAccount | undefined
      if (opts.accountId) acct = this.vault.data.accounts.find((a) => a.id === opts.accountId)
      if (!acct) {
        const elig = this.eligible(opts.key)
        if (!elig.length) {
          return { ok: false, text: '', error: 'no_accounts: belum ada akun Gemini yang login & siap dipakai', accountId: null, label: null, ms: 0 }
        }
        const pick = pickNext(elig, this.rr)
        this.rr = pick.rr
        acct = pick.item ?? undefined
      }
      if (!acct) return { ok: false, text: '', error: 'akun gak ketemu', accountId: null, label: null, ms: 0 }
      const acc = acct
      let live = ''
      const chain = this.modelChain(acc, requestedModel, opts.key)
      const partial = (err: string): PlayResult => ({
        ok: false,
        text: live,
        error: err,
        accountId: acc.id,
        label: acc.label,
        ms: Date.now() - t0
      })
      for (const model of chain) {
        for (let attempt = 0; attempt < 2; attempt++) {
          const info = this.engines.info(acc.id)
          if (!info.running || !info.port) {
            return { ok: false, text: '', error: 'engine belum jalan', accountId: acc.id, label: acc.label, ms: Date.now() - t0 }
          }
          try {
            const resp = await fetch(`http://127.0.0.1:${info.port}/v1/chat/completions`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ model, messages: opts.messages, stream: true }),
              signal: opts.signal ?? AbortSignal.timeout(90000)
            })
            if (!resp.ok) {
              const errText = await resp.text().catch(() => '')
              if (resp.status === 401 && attempt === 0) {
                await this.safeRefresh(acc.id)
                continue
              }
              if (live) return partial(`upstream HTTP ${resp.status} setelah jawaban sebagian`)
              if (attempt === 0 && (resp.status === 429 || resp.status >= 500)) continue
              break
            }
            live = ''
            let buf = ''
            const dec = new TextDecoder()
            if (resp.body) {
              for await (const chunk of resp.body as unknown as AsyncIterable<Uint8Array>) {
                buf += dec.decode(chunk, { stream: true })
                const parsed = sseContentDeltas(buf)
                buf = parsed.rest
                for (const d of parsed.deltas) {
                  live += d
                  opts.onDelta?.(d)
                }
              }
            }
            const tail = sseContentDeltas(buf + '\n')
            for (const d of tail.deltas) {
              live += d
              opts.onDelta?.(d)
            }
            return { ok: true, text: live, accountId: acc.id, label: acc.label, ms: Date.now() - t0 }
          } catch (e: any) {
            if (opts.signal?.aborted) {
              return { ok: false, text: live, error: 'dibatalkan', accountId: acc.id, label: acc.label, ms: Date.now() - t0 }
            }
            if (live) return partial(String(e?.message || e))
            if (attempt === 0) {
              await this.safeRefresh(acc.id)
              continue
            }
            break
          }
        }
      }
      return { ok: false, text: '', error: 'semua model gagal', accountId: acc.id, label: acc.label, ms: Date.now() - t0 }
    } finally {
      this.active--
    }
  }

  async panel(
    input: { model?: string; messages: ChatMsg[]; accounts?: string[]; judge?: boolean | string },
    onEvent?: (ev: { type: 'answer'; answer: PanelAnswer } | { type: 'judge'; judge: PanelAnswer }) => void,
    signal?: AbortSignal,
    key?: StoredKey
  ): Promise<PanelResult> {
    const requested = input.model
    const messages = Array.isArray(input.messages) ? input.messages : []
    const participants = this.resolveAccounts(Array.isArray(input.accounts) ? input.accounts : undefined, 4, key)
    if (!participants.length) throw httpError(503, 'no_accounts', 'no_accounts: belum ada akun Gemini yang login & siap dipakai')
    const t0 = Date.now()
    const answers = await Promise.all(
      participants.map((p) =>
        this.completeWith(p, this.modelFor(p, requested, key), messages, signal, key).then((a) => {
          onEvent?.({ type: 'answer', answer: a })
          return a
        })
      )
    )
    let judge: PanelAnswer | undefined
    const jreq = input.judge
    if (jreq !== false && answers.some((a) => a.ok) && !signal?.aborted) {
      let judgeAcct: StoredAccount | undefined
      if (typeof jreq === 'string' && jreq.trim() && jreq !== 'true') {
        judgeAcct = this.vault.data.accounts.find(
          (a) => a.id === jreq || a.label.toLowerCase() === jreq.toLowerCase()
        )
      }
      if (!judgeAcct) {
        const firstOk = answers.find((a) => a.ok)
        judgeAcct = participants.find((p) => p.id === firstOk?.accountId) || participants[0]
      }
      const q = [...messages].reverse().find((m) => m.role === 'user')
      const qtext = typeof q?.content === 'string' ? q.content : JSON.stringify(q?.content ?? '')
      const jp = buildJudgePrompt(qtext, answers.filter((a) => a.ok).map((a) => ({ label: a.label, text: a.text })))
      judge = await this.completeWith(
        judgeAcct,
        this.modelFor(judgeAcct, requested, key),
        [
          { role: 'system', content: jp.system },
          { role: 'user', content: jp.user }
        ],
        signal,
        key
      )
      if (judge) onEvent?.({ type: 'judge', judge })
    }
    return {
      id: 'panel-' + randomUUID().slice(0, 8),
      object: 'panel',
      model: this.modelFor(participants[0], requested, key),
      answers,
      judge,
      ms: Date.now() - t0
    }
  }

  async group(
    input: { model?: string; topic: string; accounts?: string[]; rounds?: number; summarize?: boolean; images?: string[] },
    onEvent?: (ev: { type: 'turn'; turn: GroupTurn } | { type: 'final'; final: PanelAnswer | null }) => void,
    signal?: AbortSignal,
    key?: StoredKey
  ): Promise<GroupResult> {
    const requested = input.model
    const topic = String(input.topic || '').trim()
    if (!topic) throw httpError(400, 'invalid_request_error', 'topic wajib diisi')
    const participants = this.resolveAccounts(
      Array.isArray(input.accounts) && input.accounts.length ? input.accounts : undefined,
      6,
      key
    )
    if (!participants.length) throw httpError(503, 'no_accounts', 'no_accounts: belum ada akun Gemini yang login & siap dipakai')
    const rounds = Math.min(4, Math.max(1, Math.floor(Number(input.rounds) || 1)))
    const imgs = Array.isArray(input.images) ? input.images.slice(0, 4) : []
    const t0 = Date.now()
    const turns: GroupTurn[] = []
    let transcript = ''
    for (let r = 1; r <= rounds; r++) {
      if (signal?.aborted) break
      for (const p of participants) {
        if (signal?.aborted) break
        const userText = buildGroupTurnUser(topic, transcript, r)
        const content: unknown = imgs.length
          ? [{ type: 'text', text: userText }, ...imgs.map((url) => ({ type: 'image_url', image_url: { url } }))]
          : userText
        const res = await this.completeWith(
          p,
          this.modelFor(p, requested, key),
          [
            { role: 'system', content: buildGroupTurnSystem(p.label) },
            { role: 'user', content }
          ],
          signal,
          key
        )
        const turn: GroupTurn = {
          accountId: p.id,
          label: p.label,
          round: r,
          ok: res.ok,
          text: res.text,
          ms: res.ms,
          ...(res.error ? { error: res.error } : {})
        }
        turns.push(turn)
        onEvent?.({ type: 'turn', turn })
        if (res.ok) transcript += `[${turn.label} - ronde ${r}]\n${turn.text}\n\n`
      }
    }
    let final: PanelAnswer | null = null
    if (input.summarize !== false && !signal?.aborted) {
      const okTurn = turns.find((t) => t.ok)
      const acct = participants.find((p) => p.id === okTurn?.accountId)
      if (acct) {
        const sp = buildSummaryPrompt(topic, transcript)
        final = await this.completeWith(
          acct,
          this.modelFor(acct, requested, key),
          [
            { role: 'system', content: sp.system },
            { role: 'user', content: sp.user }
          ],
          signal,
          key
        )
      }
    }
    onEvent?.({ type: 'final', final })
    return { id: 'group-' + randomUUID().slice(0, 8), object: 'groupchat', topic, turns, final, ms: Date.now() - t0 }
  }

  // ---------- HTTP ----------

  private auth(req: http.IncomingMessage): StoredKey | null {
    const h = String(req.headers['authorization'] || '')
    let secret = h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : ''
    if (!secret) secret = String(req.headers['x-api-key'] || '').trim()
    if (!secret) return null
    return this.vault.findKeyBySecret(secret)
  }

  private bump(keyId: string): void {
    const now = new Date()
    const stat = bumpStat(this.vault.data.stats[keyId], now)
    this.vault.data.stats[keyId] = stat
    const k = this.vault.data.apiKeys.find((x) => x.id === keyId)
    if (k) k.requests = (k.requests || 0) + 1
    if (k && k.hourlyLimit > 0) {
      const threshold = Math.max(1, Math.ceil(k.hourlyLimit * 0.8))
      if (stat.hourUsed === threshold) {
        this.alertFn?.(
          `limit80:${k.id}:${stat.hour}`,
          `🔔 GeminiMux: key **${k.label}** udah ${stat.hourUsed}/${k.hourlyLimit} request jam ini.`
        )
      }
    }
    this.vault.save()
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, CORS)
        res.end()
        return
      }
      if (url.pathname === '/' || url.pathname === '/healthz') {
        sendJson(res, 200, {
          ok: true,
          name: 'geminimux',
          ready: this.eligible().length,
          accounts: this.vault.data.accounts.length
        })
        return
      }
      if (url.pathname === '/metrics' && req.method === 'GET') {
        sendJson(res, 200, this.metrics())
        return
      }
      if (!url.pathname.startsWith('/v1/')) {
        sendJson(res, 404, { error: { message: 'not found', type: 'invalid_request_error' } })
        return
      }
      const key = this.auth(req)
      if (!key) {
        sendJson(res, 401, { error: { message: 'invalid_api_key', type: 'invalid_request_error' } })
        return
      }
      const now = new Date()
      if (url.pathname === '/v1/usage' && req.method === 'GET') {
        const s = normalizeStat(this.vault.data.stats[key.id], now)
        const ready = this.eligible().length
        sendJson(res, 200, {
          key: {
            id: key.id,
            label: key.label,
            prefix: key.prefix,
            limits: {
              hourlyLimit: key.hourlyLimit,
              dailyLimit: key.dailyLimit,
              hourUsed: s.hourUsed,
              dayUsed: s.dayUsed
            }
          },
          pool: { accounts: this.vault.data.accounts.length, ready }
        })
        return
      }
      if (url.pathname === '/v1/logs' && req.method === 'GET') {
        sendJson(res, 200, { requests: this.logs() })
        return
      }
      const lim = keyLimitHit(this.vault.data.stats[key.id], key, now)
      if (lim.hit) {
        res.setHeader('Retry-After', String(lim.retryAfterSec ?? 60))
        this.alertFn?.(
          `ratelimit:${key.id}:${lim.reason}:${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${now.getHours()}`,
          `⛔ GeminiMux: key **${key.label}** kena limit (${lim.reason}).`
        )
        sendJson(res, 429, { error: { message: lim.reason, type: 'rate_limit_error' } })
        return
      }
      if (url.pathname === '/v1/models' && req.method === 'GET') {
        sendJson(res, 200, modelsPayload(key.scope?.models, this.unionRoster()))
        return
      }
      if (url.pathname === '/v1/chat/completions' && req.method === 'POST') {
        const body = await readJson(req)
        this.assertEndpoint(key, 'chat')
        this.assertModel(key, body?.model)
        this.assertModelKnown(body?.model)
        await this.httpChat(req, res, body, key)
        return
      }
      if (url.pathname === '/v1/messages' && req.method === 'POST') {
        const body = await readJson(req)
        this.assertEndpoint(key, 'chat')
        this.assertModel(key, body?.model)
        this.assertModelKnown(body?.model)
        await this.handleAnthropic(req, res, body, key)
        return
      }
      if (url.pathname === '/v1/responses' && req.method === 'POST') {
        const body = await readJson(req)
        this.assertEndpoint(key, 'chat')
        this.assertModel(key, body?.model)
        this.assertModelKnown(body?.model)
        await this.handleResponses(req, res, body, key)
        return
      }
      if (url.pathname === '/v1/panel' && req.method === 'POST') {
        const body = await readJson(req)
        this.assertEndpoint(key, 'panel')
        this.assertModel(key, body?.model)
        const pin = String(req.headers['x-geminimux-account'] || '').trim()
        const log = this.beginLog('/v1/panel', key, String(body?.model || ''), false)
        try {
          this.bump(key.id)
          const r = await this.panel(
            {
              model: body.model,
              messages: body.messages,
              accounts: Array.isArray(body.accounts) && body.accounts.length ? body.accounts : pin ? [pin] : undefined,
              judge: body.judge
            },
            undefined,
            undefined,
            key
          )
          log.ok = true
          log.status = 200
          log.model = r.model
          log.account = r.answers
            .map((a) => a.label)
            .slice(0, 4)
            .join(', ')
          sendJson(res, 200, r)
        } catch (e: any) {
          log.error = String(e?.message || e)
          log.status = typeof e?.status === 'number' ? e.status : 500
          throw e
        } finally {
          this.finishLog(log, log.status || 500, log.error)
        }
        return
      }
      if (url.pathname === '/v1/groupchat' && req.method === 'POST') {
        const body = await readJson(req)
        this.assertEndpoint(key, 'group')
        this.assertModel(key, body?.model)
        const pin = String(req.headers['x-geminimux-account'] || '').trim()
        const log = this.beginLog('/v1/groupchat', key, String(body?.model || ''), false)
        try {
          this.bump(key.id)
          const r = await this.group(
            {
              model: body.model,
              topic: body.topic,
              accounts: Array.isArray(body.accounts) && body.accounts.length ? body.accounts : pin ? [pin] : undefined,
              rounds: body.rounds,
              summarize: body.summarize
            },
            undefined,
            undefined,
            key
          )
          log.ok = true
          log.status = 200
          log.account = r.turns
            .slice(0, 3)
            .map((t) => t.label)
            .filter((v, i, a) => a.indexOf(v) === i)
            .join(', ')
          sendJson(res, 200, r)
        } catch (e: any) {
          log.error = String(e?.message || e)
          log.status = typeof e?.status === 'number' ? e.status : 500
          throw e
        } finally {
          this.finishLog(log, log.status || 500, log.error)
        }
        return
      }
      sendJson(res, 404, { error: { message: 'not found', type: 'invalid_request_error' } })
    } catch (e: any) {
      const status = typeof e?.status === 'number' ? e.status : 500
      const code = e?.code || (status === 500 ? 'server_error' : 'invalid_request_error')
      if (res.headersSent) {
        try {
          res.end()
        } catch {
          /* ignore */
        }
        return
      }
      sendJson(res, status, { error: { message: String(e?.message || 'internal error'), type: code } })
    }
  }

  private async httpChat(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    body: any,
    key: StoredKey
  ): Promise<void> {
    const log = this.beginLog(
      '/v1/chat/completions',
      key,
      typeof body?.model === 'string' ? body.model : '',
      body?.stream === true
    )
    this.active++
    try {
      await this.httpChatInner(req, res, body, key, log)
    } catch (e: any) {
      log.error = String(e?.message || e)
      if (!log.status) log.status = typeof e?.status === 'number' ? e.status : 502
      throw e
    } finally {
      this.finishLog(log, log.status || 500, log.error)
      this.active--
    }
  }

  /** /v1/messages — kompatibel Anthropic Messages API (Claude Code dkk). */
  private async handleAnthropic(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    body: any,
    key: StoredKey
  ): Promise<void> {
    const conv = anthropicToChat(body)
    const log = this.beginLog('/v1/messages', key, conv.model, conv.stream)
    this.active++
    try {
      if (!conv.messages.length) throw httpError(400, 'invalid_request_error', 'messages wajib diisi (array)')
      const pin = String(req.headers['x-geminimux-account'] || '').trim()
      const order = this.candidates(3, key, pin)
      if (!order.length) throw httpError(503, 'no_accounts', 'no_accounts: belum ada akun Gemini yang login & siap dipakai')
      const ac = new AbortController()
      res.once('close', () => {
        if (!res.writableEnded) ac.abort()
      })
      let lastErr = ''
      let lastKind: CooldownKind = 'other'
      for (const acct of order) {
        const ans = await this.completeWith(acct, conv.model, conv.messages, ac.signal, key)
        if (ans.ok) {
          log.account = acct.label
          log.model = ans.model || conv.model
          log.ok = true
          log.status = 200
          this.bump(key.id)
          const model = ans.model || conv.model || DEFAULT_MODEL
          if (conv.stream) {
            res.writeHead(200, {
              ...CORS,
              'content-type': 'text/event-stream; charset=utf-8',
              'cache-control': 'no-cache, no-transform',
              connection: 'keep-alive'
            })
            res.end(anthropicSse(ans.text, model))
          } else {
            sendJson(
              res,
              200,
              anthropicResponse(ans.text, model, {
                inputTokens: estimateTokens(JSON.stringify(conv.messages)),
                outputTokens: estimateTokens(ans.text)
              })
            )
          }
          return
        }
        if (ans.error === 'dibatalkan') {
          log.error = 'dibatalkan'
          log.status = 499
          return
        }
        lastErr = ans.error || 'gagal'
        lastKind = /timeout/.test(lastErr) ? 'timeout' : 'other'
      }
      this.cooldown.set(order[0].id, Date.now() + cooldownPenaltyMs(lastKind))
      throw httpError(502, 'upstream_error', 'upstream_error: ' + (lastErr || 'semua akun gagal'))
    } catch (e: any) {
      log.error = String(e?.message || e)
      if (!log.status) log.status = typeof e?.status === 'number' ? e.status : 502
      throw e
    } finally {
      this.finishLog(log, log.status || 500, log.error)
      this.active--
    }
  }

  /** /v1/responses — kompatibel OpenAI Responses API (non-stream + SSE). */
  private async handleResponses(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    body: any,
    key: StoredKey
  ): Promise<void> {
    const conv = responsesToChat(body)
    const log = this.beginLog('/v1/responses', key, conv.model, conv.stream)
    this.active++
    try {
      if (!conv.messages.length) throw httpError(400, 'invalid_request_error', 'input wajib diisi (string atau array)')
      const pin = String(req.headers['x-geminimux-account'] || '').trim()
      const order = this.candidates(3, key, pin)
      if (!order.length) throw httpError(503, 'no_accounts', 'no_accounts: belum ada akun Gemini yang login & siap dipakai')
      const ac = new AbortController()
      res.once('close', () => {
        if (!res.writableEnded) ac.abort()
      })
      let lastErr = ''
      let lastKind: CooldownKind = 'other'
      for (const acct of order) {
        const ans = await this.completeWith(acct, conv.model, conv.messages, ac.signal, key)
        if (ans.ok) {
          log.account = acct.label
          log.model = ans.model || conv.model
          log.ok = true
          log.status = 200
          this.bump(key.id)
          const model = ans.model || conv.model || DEFAULT_MODEL
          if (conv.stream) {
            res.writeHead(200, {
              ...CORS,
              'content-type': 'text/event-stream; charset=utf-8',
              'cache-control': 'no-cache, no-transform',
              connection: 'keep-alive'
            })
            res.end(responsesSse(ans.text, model))
          } else {
            sendJson(res, 200, responsesObject(ans.text, model))
          }
          return
        }
        if (ans.error === 'dibatalkan') {
          log.error = 'dibatalkan'
          log.status = 499
          return
        }
        lastErr = ans.error || 'gagal'
        lastKind = /timeout/.test(lastErr) ? 'timeout' : 'other'
      }
      this.cooldown.set(order[0].id, Date.now() + cooldownPenaltyMs(lastKind))
      throw httpError(502, 'upstream_error', 'upstream_error: ' + (lastErr || 'semua akun gagal'))
    } catch (e: any) {
      log.error = String(e?.message || e)
      if (!log.status) log.status = typeof e?.status === 'number' ? e.status : 502
      throw e
    } finally {
      this.finishLog(log, log.status || 500, log.error)
      this.active--
    }
  }

  private async httpChatInner(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    body: any,
    key: StoredKey,
    log: RequestLogEntry
  ): Promise<void> {
    if (!body || !Array.isArray(body.messages) || !body.messages.length) {
      throw httpError(400, 'invalid_request_error', 'messages wajib diisi (array)')
    }
    const stream = body.stream === true
    const pin = String(req.headers['x-geminimux-account'] || '').trim()
    const order = this.candidates(3, key, pin)
    if (!order.length) throw httpError(503, 'no_accounts', 'no_accounts: belum ada akun Gemini yang login & siap dipakai')
    const messages = applyResponseFormat(body.messages, body.response_format)
    const baseBody = { ...body, messages }
    const ac = new AbortController()
    res.once('close', () => {
      if (!res.writableEnded) ac.abort()
    })
    let lastErr = ''
    let lastKind: CooldownKind = 'other'
    for (const acct of order) {
      const chain = this.modelChain(acct, typeof body.model === 'string' ? body.model : '', key)
      for (const model of chain) {
        let refreshed = false
        for (let attempt = 0; attempt < 2; attempt++) {
          const info = this.engines.info(acct.id)
          if (!info.running || !info.port) {
            lastErr = 'engine belum jalan'
            lastKind = 'other'
            break
          }
          try {
            log.account = acct.label
            log.model = model
            const resp = await fetch(`http://127.0.0.1:${info.port}/v1/chat/completions`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ ...baseBody, model, stream }),
              signal: AbortSignal.any([ac.signal, AbortSignal.timeout(60000)])
            })
            if (resp.ok) {
              log.ok = true
              log.status = 200
              this.bump(key.id)
              if (stream) {
                res.writeHead(200, {
                  ...CORS,
                  'content-type': 'text/event-stream; charset=utf-8',
                  'cache-control': 'no-cache, no-transform',
                  connection: 'keep-alive'
                })
                const rs = Readable.fromWeb(resp.body as never)
                rs.on('error', () => {
                  try {
                    res.end()
                  } catch {
                    /* ignore */
                  }
                })
                rs.pipe(res)
                await new Promise<void>((resolve) => {
                  rs.on('end', resolve)
                  rs.on('error', resolve)
                  res.on('close', resolve)
                })
                return
              }
              const text = await resp.text()
              res.writeHead(200, { ...CORS, 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) })
              res.end(text)
              return
            }
            const errText = await resp.text().catch(() => '')
            lastErr = `upstream HTTP ${resp.status}${errText ? ': ' + errText.slice(0, 160) : ''}`
            lastKind = resp.status === 429 ? '429' : resp.status >= 500 ? '5xx' : 'other'
            if (resp.status === 401 && !refreshed) {
              refreshed = true
              await this.safeRefresh(acct.id)
              continue
            }
            break
          } catch (e: any) {
            if (ac.signal.aborted) {
              log.error = 'dibatalkan'
              log.status = 499
              return
            }
            if (e?.name === 'TimeoutError') {
              lastErr = 'timeout 60 dtk — model gak jawab'
              lastKind = 'timeout'
              break
            }
            lastErr = String(e?.message || e)
            lastKind = 'network'
            if (!refreshed) {
              refreshed = true
              await this.safeRefresh(acct.id)
              continue
            }
            break
          }
        }
      }
      this.cooldown.set(acct.id, Date.now() + cooldownPenaltyMs(lastKind))
    }
    throw httpError(502, 'upstream_error', 'upstream_error: ' + (lastErr || 'semua akun gagal'))
  }
}
