import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { missingCookies, type RosterEntry } from './core'
import { accountPartition, exportEngineCookies, sessionFor } from './session'
import { dataDir, type Vault } from './vault'

export interface EngineInfo {
  running: boolean
  port: number | null
  healthy: boolean
}

interface Rec {
  id: string
  proc: ChildProcess | null
  port: number
  healthy: boolean
  dir: string
  log: fs.WriteStream | null
  lastError: string | null
}

export function engineExePath(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, 'engine', 'gemini-web2api.exe')
  return path.join(app.getAppPath(), 'resources', 'engine', 'gemini-web2api.exe')
}

const ENGINE_CONFIG_DEFAULTS = {
  host: '127.0.0.1',
  retry_attempts: 3,
  retry_delay_sec: 2,
  request_timeout_sec: 180,
  auth_user: null,
  xsrf_token: null,
  api_keys: [],
  admin_enabled: false,
  proxy: null,
  impersonate: '',
  log_requests: false,
  temporary_chats: false,
  no_hang_slot: 0,
  no_hang_slot_fallback: 40,
  session_enabled: true,
  max_context_tokens: 1000000,
  session_rollover_ratio: 0.85,
  compress_threshold_ratio: 0.6,
  keep_recent_messages: 6,
  session_ttl_sec: 3600,
  max_sessions: 1024
}

export class EngineManager {
  private recs = new Map<string, Rec>()
  private busy = new Set<string>()
  private nextPort = 18081 + Math.floor(Math.random() * 300)
  private onChange: () => void = () => {}
  private dirty = new Set<string>()
  private dirtyTimers = new Map<string, NodeJS.Timeout>()
  private refreshing = new Set<string>()
  private lastRefresh = new Map<string, number>()
  private idleCheck: () => boolean = () => true
  private alertFn: (kind: string, text: string) => void = () => {}
  private onRoster: (id: string, roster: RosterEntry[]) => void = () => {}
  private rosters = new Map<string, RosterEntry[]>()

  constructor(private vault: Vault) {}

  setOnRoster(fn: (id: string, roster: RosterEntry[]) => void): void {
    this.onRoster = fn
  }

  /** Roster terakhir yang kebaca dari engine (id + deskripsi). */
  roster(id: string): RosterEntry[] {
    return this.rosters.get(id) || []
  }

  private async fetchRoster(id: string, port: number): Promise<void> {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/v1/models`, { signal: AbortSignal.timeout(4000) })
      if (!r.ok) return
      const j: any = await r.json()
      const list: RosterEntry[] = Array.isArray(j?.data)
        ? j.data.map((m: any) => ({ id: String(m?.id || ''), description: String(m?.description || '') })).filter((x: RosterEntry) => x.id)
        : []
      if (!list.length) return
      this.rosters.set(id, list)
      this.onRoster(id, list)
    } catch {
      /* roster opsional */
    }
  }

  setIdleCheck(fn: () => boolean): void {
    this.idleCheck = fn
  }

  setAlerter(fn: (kind: string, text: string) => void): void {
    this.alertFn = fn
  }

  /** Baca tail engine.log + ringkasan baris "Discovered ..." (roster model akun). */
  readLog(id: string, maxLines = 120): { text: string; path: string | null; summary: string } {
    const file = path.join(dataDir(), 'engines', id, 'engine.log')
    try {
      const raw = fs.readFileSync(file, 'utf8')
      const lines = raw.split(/\r?\n/)
      const text = lines.slice(-maxLines).join('\n')
      const disc = [...raw.matchAll(/Discovered[^\n]*/g)].map((m) => m[0].trim())
      return { text, path: file, summary: disc.length ? disc[disc.length - 1] : '' }
    } catch {
      return { text: '', path: null, summary: '' }
    }
  }

  /** Dipanggil waktu cookie session akun berubah (rotasi 1PSIDTS): resync cookie engine pas idle. */
  markCookieChanged(id: string): void {
    this.dirty.add(id)
    this.scheduleDirtyCheck(id, 2500)
  }

  private scheduleDirtyCheck(id: string, delay: number): void {
    if (this.dirtyTimers.has(id)) return
    const t = setTimeout(() => {
      this.dirtyTimers.delete(id)
      void this.tryRefreshDirty(id)
    }, delay)
    t.unref?.()
    this.dirtyTimers.set(id, t)
  }

  private async tryRefreshDirty(id: string): Promise<void> {
    if (!this.dirty.has(id)) return
    const acct = this.vault.findAccount(id)
    if (!acct || !acct.loggedIn || !acct.allowApi) {
      this.dirty.delete(id)
      return
    }
    const cur = this.info(id)
    if (!cur.running) {
      this.dirty.delete(id)
      return
    }
    if (!this.idleCheck() || this.refreshing.has(id)) {
      this.scheduleDirtyCheck(id, 15000)
      return
    }
    if (Date.now() - (this.lastRefresh.get(id) || 0) < 60000) {
      this.scheduleDirtyCheck(id, 20000)
      return
    }
    this.refreshing.add(id)
    this.dirty.delete(id)
    try {
      await this.refresh(id)
    } catch {
      /* biar 401-handler di gateway yang jagain */
    } finally {
      this.refreshing.delete(id)
    }
  }

  setOnChange(cb: () => void): void {
    this.onChange = cb
  }

  info(id: string): EngineInfo {
    const r = this.recs.get(id)
    if (r && r.proc && r.healthy) return { running: true, port: r.port, healthy: true }
    if (r && r.proc) return { running: true, port: r.port, healthy: false }
    return { running: false, port: null, healthy: false }
  }

  private allocPort(): number {
    const used = new Set<number>()
    for (const r of this.recs.values()) if (r.proc) used.add(r.port)
    let p = this.nextPort
    while (used.has(p)) p++
    this.nextPort = p + 1
    return p
  }

  private async waitHealthy(port: number, timeoutMs: number): Promise<boolean> {
    const end = Date.now() + timeoutMs
    while (Date.now() < end) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/v1/models`, { signal: AbortSignal.timeout(1200) })
        if (r.ok) return true
      } catch {
        /* belum siap */
      }
      await new Promise((r) => setTimeout(r, 350))
    }
    return false
  }

  /** Start engine untuk 1 akun: export cookie dari session Electron -> tulis config -> spawn. */
  async start(id: string): Promise<EngineInfo> {
    const acct = this.vault.findAccount(id)
    if (!acct) return this.info(id)
    const ses = sessionFor(accountPartition(id))
    const cookies = await exportEngineCookies(ses)
    const miss = missingCookies(cookies)
    if (miss.length) throw new Error('Cookie belum lengkap: ' + miss.join(', '))

    this.stop(id)
    const dir = path.join(dataDir(), 'engines', id)
    fs.mkdirSync(dir, { recursive: true })
    const cookieFile = path.join(dir, 'cookie.json')
    fs.writeFileSync(cookieFile, JSON.stringify(cookies, null, 2))

    let rec = this.recs.get(id)
    if (!rec) {
      rec = { id, proc: null, port: this.allocPort(), healthy: false, dir, log: null, lastError: null }
      this.recs.set(id, rec)
    }
    const config = {
      ...ENGINE_CONFIG_DEFAULTS,
      temporary_chats: this.vault.data.settings.temporaryChats === true,
      port: rec.port,
      cookie_file: cookieFile
    }
    const configFile = path.join(dir, 'config.json')
    fs.writeFileSync(configFile, JSON.stringify(config, null, 2))

    const log = fs.createWriteStream(path.join(dir, 'engine.log'), { flags: 'w' })
    const proc = spawn(engineExePath(), ['--config', configFile], {
      cwd: dir,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    proc.stdout?.pipe(log)
    proc.stderr?.pipe(log)
    rec.proc = proc
    rec.log = log
    rec.healthy = false
    rec.lastError = null
    proc.on('exit', () => {
      if (rec && rec.proc === proc) {
        const wasHealthy = rec.healthy
        rec.proc = null
        rec.healthy = false
        if (wasHealthy) {
          const label = this.vault.findAccount(id)?.label || id
          this.alertFn(`engine-exit:${id}`, `⚠️ GeminiMux: engine akun **${label}** mati mendadak.`)
        }
        this.onChange()
      }
    })
    this.onChange()
    const ok = await this.waitHealthy(rec.port, 20000)
    rec.healthy = ok
    if (!ok) {
      rec.lastError = 'engine gak jawab di port ' + rec.port
      this.alertFn(`engine-start:${id}`, `⚠️ GeminiMux: engine akun **${acct.label}** gagal start (${rec.lastError}).`)
    }
    if (ok) {
      this.lastRefresh.set(id, Date.now())
      this.dirty.delete(id)
      void this.fetchRoster(id, rec.port)
    }
    this.onChange()
    return this.info(id)
  }

  stop(id: string): void {
    const rec = this.recs.get(id)
    if (!rec) return
    if (rec.proc) {
      try {
        rec.proc.kill()
      } catch {
        /* ignore */
      }
      rec.proc = null
    }
    rec.healthy = false
    try {
      rec.log?.end()
    } catch {
      /* ignore */
    }
    rec.log = null
    this.onChange()
  }

  /** Re-export cookie dari session + restart engine (dipanggil kalau upstream 401). */
  async refresh(id: string): Promise<EngineInfo> {
    this.stop(id)
    return this.start(id)
  }

  async ensureStarted(id: string): Promise<EngineInfo | null> {
    const cur = this.info(id)
    if (cur.running && cur.healthy) return cur
    if (this.busy.has(id)) return null
    this.busy.add(id)
    try {
      return await this.start(id)
    } catch {
      return null
    } finally {
      this.busy.delete(id)
    }
  }

  shutdownAll(): void {
    for (const id of [...this.recs.keys()]) this.stop(id)
  }
}
