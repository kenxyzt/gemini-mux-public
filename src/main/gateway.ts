import http from 'node:http'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { DEFAULT_MODEL } from '../shared/models'
import type { GatewayState, GroupResult, GroupTurn, PanelAnswer, PanelResult, PlayResult } from '../shared/types'
import {
  bumpStat,
  buildGroupTurnSystem,
  buildGroupTurnUser,
  buildJudgePrompt,
  buildSummaryPrompt,
  keyLimitHit,
  modelsPayload,
  normalizeStat,
  pickNext,
  sseContentDeltas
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

  private eligible(): StoredAccount[] {
    const now = Date.now()
    return this.vault.data.accounts.filter(
      (a) =>
        a.loggedIn &&
        a.allowApi &&
        this.engines.info(a.id).healthy &&
        (this.cooldown.get(a.id) ?? 0) < now
    )
  }

  private candidates(limit = 3): StoredAccount[] {
    const elig = this.eligible()
    const out: StoredAccount[] = []
    for (let i = 0; i < elig.length && out.length < limit; i++) {
      const pick = pickNext(elig, this.rr)
      this.rr = pick.rr
      if (pick.item && !out.includes(pick.item)) out.push(pick.item)
    }
    return out
  }

  private resolveAccounts(refs: string[] | undefined, limit: number): StoredAccount[] {
    const all = this.vault.data.accounts
    if (refs && refs.length) {
      const out: StoredAccount[] = []
      for (const r of refs) {
        const a =
          all.find((x) => x.id === r) ||
          all.find((x) => x.label.toLowerCase() === String(r).toLowerCase())
        if (a && !out.includes(a)) out.push(a)
      }
      return out.slice(0, limit)
    }
    const elig = this.eligible()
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

  // ---------- sidecar calls ----------

  private async safeRefresh(accountId: string): Promise<void> {
    try {
      await this.engines.refresh(accountId)
    } catch {
      /* engine gak bisa start ulang -> biar failover yang urus */
    }
  }

  /** Satu completion non-stream ke sidecar milik 1 akun (auto-refresh cookie sekali kalau 401). */
  async completeWith(acct: StoredAccount, model: string, messages: ChatMsg[], signal?: AbortSignal): Promise<PanelAnswer> {
    this.active++
    try {
      return await this.completeWithInner(acct, model, messages, signal)
    } finally {
      this.active--
    }
  }

  private async completeWithInner(acct: StoredAccount, model: string, messages: ChatMsg[], signal?: AbortSignal): Promise<PanelAnswer> {
    const t0 = Date.now()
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
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(75000)]) : AbortSignal.timeout(75000)
        })
        if (resp.ok) {
          const data = (await resp.json()) as any
          const text = String(data?.choices?.[0]?.message?.content ?? '')
          return { accountId: acct.id, label: acct.label, ok: true, text, ms: Date.now() - t0 }
        }
        const errText = await resp.text().catch(() => '')
        if (resp.status === 401 && attempt === 0) {
          await this.safeRefresh(acct.id)
          continue
        }
        return {
          accountId: acct.id,
          label: acct.label,
          ok: false,
          text: '',
          ms: Date.now() - t0,
          error: `upstream HTTP ${resp.status}${errText ? ': ' + errText.slice(0, 160) : ''}`
        }
      } catch (e: any) {
        if (signal?.aborted) {
          return { accountId: acct.id, label: acct.label, ok: false, text: '', ms: Date.now() - t0, error: 'dibatalkan' }
        }
        if (e?.name === 'TimeoutError') {
          return { accountId: acct.id, label: acct.label, ok: false, text: '', ms: Date.now() - t0, error: 'timeout 75 dtk — model gak jawab' }
        }
        if (attempt === 0) {
          await this.safeRefresh(acct.id)
          continue
        }
        return { accountId: acct.id, label: acct.label, ok: false, text: '', ms: Date.now() - t0, error: String(e?.message || e) }
      }
    }
    return { accountId: acct.id, label: acct.label, ok: false, text: '', ms: Date.now() - t0, error: 'gagal setelah refresh cookie' }
  }

  // ---------- fitur publik (dipakai HTTP & IPC) ----------

  async directChat(opts: { accountId?: string | null; model?: string; messages: ChatMsg[] }): Promise<PlayResult> {
    const model = opts.model || DEFAULT_MODEL
    const t0 = Date.now()
    let acct: StoredAccount | undefined
    if (opts.accountId) acct = this.vault.data.accounts.find((a) => a.id === opts.accountId)
    if (!acct) {
      const elig = this.eligible()
      if (!elig.length) {
        return { ok: false, text: '', error: 'no_accounts: belum ada akun Gemini yang login & siap dipakai', accountId: null, label: null, ms: 0 }
      }
      const pick = pickNext(elig, this.rr)
      this.rr = pick.rr
      acct = pick.item ?? undefined
    }
    if (!acct) return { ok: false, text: '', error: 'akun gak ketemu', accountId: null, label: null, ms: 0 }
    const r = await this.completeWith(acct, model, opts.messages)
    return { ok: r.ok, text: r.text, error: r.error, accountId: acct.id, label: acct.label, ms: Date.now() - t0 }
  }

  /** Completion streaming (SSE dari sidecar) buat Playground — delta teks dikirim via onDelta. */
  async chatStream(opts: {
    accountId?: string | null
    model?: string
    messages: ChatMsg[]
    onDelta?: (text: string) => void
    signal?: AbortSignal
  }): Promise<PlayResult> {
    const model = opts.model || DEFAULT_MODEL
    const t0 = Date.now()
    this.active++
    try {
      let acct: StoredAccount | undefined
      if (opts.accountId) acct = this.vault.data.accounts.find((a) => a.id === opts.accountId)
      if (!acct) {
        const elig = this.eligible()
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
            signal: opts.signal ?? AbortSignal.timeout(120000)
          })
          if (!resp.ok) {
            const errText = await resp.text().catch(() => '')
            if (resp.status === 401 && attempt === 0) {
              await this.safeRefresh(acc.id)
              continue
            }
            return { ok: false, text: '', error: `upstream HTTP ${resp.status}${errText ? ': ' + errText.slice(0, 160) : ''}`, accountId: acc.id, label: acc.label, ms: Date.now() - t0 }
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
          if (attempt === 0) {
            await this.safeRefresh(acc.id)
            continue
          }
          return { ok: false, text: '', error: String(e?.message || e), accountId: acc.id, label: acc.label, ms: Date.now() - t0 }
        }
      }
      return { ok: false, text: '', error: 'gagal setelah refresh cookie', accountId: acc.id, label: acc.label, ms: Date.now() - t0 }
    } finally {
      this.active--
    }
  }

  async panel(
    input: { model?: string; messages: ChatMsg[]; accounts?: string[]; judge?: boolean | string },
    onEvent?: (ev: { type: 'answer'; answer: PanelAnswer } | { type: 'judge'; judge: PanelAnswer }) => void,
    signal?: AbortSignal
  ): Promise<PanelResult> {
    const model = input.model || DEFAULT_MODEL
    const messages = Array.isArray(input.messages) ? input.messages : []
    const participants = this.resolveAccounts(Array.isArray(input.accounts) ? input.accounts : undefined, 4)
    if (!participants.length) throw httpError(503, 'no_accounts', 'no_accounts: belum ada akun Gemini yang login & siap dipakai')
    const t0 = Date.now()
    const answers = await Promise.all(
      participants.map((p) =>
        this.completeWith(p, model, messages, signal).then((a) => {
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
        model,
        [
          { role: 'system', content: jp.system },
          { role: 'user', content: jp.user }
        ],
        signal
      )
      if (judge) onEvent?.({ type: 'judge', judge })
    }
    return { id: 'panel-' + randomUUID().slice(0, 8), object: 'panel', model, answers, judge, ms: Date.now() - t0 }
  }

  async group(
    input: { model?: string; topic: string; accounts?: string[]; rounds?: number; summarize?: boolean; images?: string[] },
    onEvent?: (ev: { type: 'turn'; turn: GroupTurn } | { type: 'final'; final: PanelAnswer | null }) => void,
    signal?: AbortSignal
  ): Promise<GroupResult> {
    const model = input.model || DEFAULT_MODEL
    const topic = String(input.topic || '').trim()
    if (!topic) throw httpError(400, 'invalid_request_error', 'topic wajib diisi')
    const participants = this.resolveAccounts(
      Array.isArray(input.accounts) && input.accounts.length ? input.accounts : undefined,
      6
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
          model,
          [
            { role: 'system', content: buildGroupTurnSystem(p.label) },
            { role: 'user', content }
          ],
          signal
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
          model,
          [
            { role: 'system', content: sp.system },
            { role: 'user', content: sp.user }
          ],
          signal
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
    this.vault.data.stats[keyId] = bumpStat(this.vault.data.stats[keyId], now)
    const k = this.vault.data.apiKeys.find((x) => x.id === keyId)
    if (k) k.requests = (k.requests || 0) + 1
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
        sendJson(res, 200, { ok: true, name: 'geminimux' })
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
      const lim = keyLimitHit(this.vault.data.stats[key.id], key, now)
      if (lim.hit) {
        res.setHeader('Retry-After', String(lim.retryAfterSec ?? 60))
        sendJson(res, 429, { error: { message: lim.reason, type: 'rate_limit_error' } })
        return
      }
      if (url.pathname === '/v1/models' && req.method === 'GET') {
        sendJson(res, 200, modelsPayload())
        return
      }
      if (url.pathname === '/v1/chat/completions' && req.method === 'POST') {
        const body = await readJson(req)
        await this.httpChat(req, res, body, key)
        return
      }
      if (url.pathname === '/v1/panel' && req.method === 'POST') {
        const body = await readJson(req)
        this.bump(key.id)
        const r = await this.panel({
          model: body.model,
          messages: body.messages,
          accounts: body.accounts,
          judge: body.judge
        })
        sendJson(res, 200, r)
        return
      }
      if (url.pathname === '/v1/groupchat' && req.method === 'POST') {
        const body = await readJson(req)
        this.bump(key.id)
        const r = await this.group({
          model: body.model,
          topic: body.topic,
          accounts: body.accounts,
          rounds: body.rounds,
          summarize: body.summarize
        })
        sendJson(res, 200, r)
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
    this.active++
    try {
      await this.httpChatInner(req, res, body, key)
    } finally {
      this.active--
    }
  }

  private async httpChatInner(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    body: any,
    key: StoredKey
  ): Promise<void> {
    if (!body || !Array.isArray(body.messages) || !body.messages.length) {
      throw httpError(400, 'invalid_request_error', 'messages wajib diisi (array)')
    }
    const stream = body.stream === true
    const reqBody = { ...body, model: typeof body.model === 'string' && body.model ? body.model : DEFAULT_MODEL }
    const order = this.candidates(3)
    if (!order.length) throw httpError(503, 'no_accounts', 'no_accounts: belum ada akun Gemini yang login & siap dipakai')
    const ac = new AbortController()
    res.once('close', () => {
      if (!res.writableEnded) ac.abort()
    })
    let lastErr = ''
    for (const acct of order) {
      let refreshed = false
      for (let attempt = 0; attempt < 2; attempt++) {
        const info = this.engines.info(acct.id)
        if (!info.running || !info.port) {
          lastErr = 'engine belum jalan'
          break
        }
        try {
          const resp = await fetch(`http://127.0.0.1:${info.port}/v1/chat/completions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(reqBody),
            signal: AbortSignal.any([ac.signal, AbortSignal.timeout(120000)])
          })
          if (resp.ok) {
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
          if (resp.status === 401 && !refreshed) {
            refreshed = true
            await this.safeRefresh(acct.id)
            continue
          }
          break
        } catch (e: any) {
          if (ac.signal.aborted) return
          if (e?.name === 'TimeoutError') {
            lastErr = 'timeout 120 dtk — model gak jawab'
            break
          }
          lastErr = String(e?.message || e)
          if (!refreshed) {
            refreshed = true
            await this.safeRefresh(acct.id)
            continue
          }
          break
        }
      }
      this.cooldown.set(acct.id, Date.now() + 30000)
    }
    throw httpError(502, 'upstream_error', 'upstream_error: ' + (lastErr || 'semua akun gagal'))
  }
}
