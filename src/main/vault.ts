import { app, safeStorage } from 'electron'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { normalizeScope, type KeyScope, type KeyStat } from './core'

export interface StoredAccount {
  id: string
  label: string
  email: string | null
  loggedIn: boolean
  allowApi: boolean
  createdAt: number
  lastCheck: number | null
  /** Model default akun ini kalau request gak nyebut model (kosong = DEFAULT_MODEL). */
  defaultModel?: string | null
  /** Roster id model dari engine (raw, termasuk alias) — buat validasi & fallback. */
  models?: string[]
  /** Tier tebakan dari roster (ultra/pro/free). */
  tier?: 'free' | 'pro' | 'ultra' | null
  rosterAt?: number | null
}

export interface StoredKey {
  id: string
  label: string
  prefix: string
  keyHash: string
  keyEnc: string
  hourlyLimit: number
  dailyLimit: number
  createdAt: number
  requests: number
  /** Batasan key: model / akun / endpoint (array kosong = semua). */
  scope?: KeyScope
}

export interface VaultData {
  version: 1
  accounts: StoredAccount[]
  apiKeys: StoredKey[]
  settings: {
    gatewayPort: number
    autoStart: boolean
    temporaryChats: boolean
    /** Plain (legacy) — kosong kalau webhook disimpan terenkripsi di discordWebhookEnc. */
    discordWebhook: string
    discordWebhookEnc?: string
    gatewayHost?: string
    cacheTtlSec?: number
  }
  stats: Record<string, KeyStat>
  /** Leaderboard + riwayat Arena (Elo lokal). */
  arena?: { ratings: Record<string, any>; matches: any[] }
}

export function dataDir(): string {
  return process.env.GEMINIMUX_DATA_DIR || app.getPath('userData')
}

function defaults(): VaultData {
  return {
    version: 1,
    accounts: [],
    apiKeys: [],
    settings: {
      gatewayPort: 8791,
      autoStart: false,
      temporaryChats: false,
      discordWebhook: '',
      gatewayHost: '127.0.0.1',
      cacheTtlSec: 0
    },
    stats: {},
    arena: { ratings: {}, matches: [] }
  }
}

export function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}

export function newSecretKey(): string {
  return 'gm_' + randomBytes(24).toString('hex')
}

export function encryptSecret(plain: string): string {
  try {
    if (safeStorage.isEncryptionAvailable()) return 'enc:' + safeStorage.encryptString(plain).toString('base64')
  } catch {
    /* fallback plain di bawah */
  }
  return 'plain:' + plain
}

export function decryptSecret(val: string): string {
  if (val.startsWith('enc:')) {
    try {
      return safeStorage.decryptString(Buffer.from(val.slice(4), 'base64'))
    } catch {
      return ''
    }
  }
  return val.startsWith('plain:') ? val.slice(6) : ''
}

export class Vault {
  data: VaultData
  file: string

  constructor() {
    fs.mkdirSync(dataDir(), { recursive: true })
    this.file = path.join(dataDir(), 'vault.json')
    this.data = this.load()
  }

  private load(): VaultData {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      const d = defaults()
      d.accounts = Array.isArray(raw.accounts) ? raw.accounts : []
      d.apiKeys = Array.isArray(raw.apiKeys) ? raw.apiKeys : []
      d.settings = { ...d.settings, ...(raw.settings && typeof raw.settings === 'object' ? raw.settings : {}) }
      d.stats = raw.stats && typeof raw.stats === 'object' ? raw.stats : {}
      if (raw.arena && typeof raw.arena === 'object') {
        d.arena = {
          ratings: raw.arena.ratings && typeof raw.arena.ratings === 'object' ? raw.arena.ratings : {},
          matches: Array.isArray(raw.arena.matches) ? raw.arena.matches.slice(0, 50) : []
        }
      }
      return d
    } catch {
      return defaults()
    }
  }

  save(): void {
    const tmp = this.file + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2))
    fs.renameSync(tmp, this.file)
  }

  findAccount(id: string): StoredAccount | undefined {
    return this.data.accounts.find((a) => a.id === id)
  }

  addAccount(label: string): StoredAccount {
    const a: StoredAccount = {
      id: randomUUID(),
      label: (label || '').trim() || `Akun ${this.data.accounts.length + 1}`,
      email: null,
      loggedIn: false,
      allowApi: true,
      createdAt: Date.now(),
      lastCheck: null
    }
    this.data.accounts.push(a)
    this.save()
    return a
  }

  removeAccount(id: string): void {
    this.data.accounts = this.data.accounts.filter((a) => a.id !== id)
    delete this.data.stats[id]
    this.save()
  }

  createKey(
    label: string,
    hourlyLimit: number,
    dailyLimit: number,
    scope?: Partial<KeyScope> | null
  ): { secret: string; rec: StoredKey } {
    const secret = newSecretKey()
    const sc = scope ? normalizeScope(scope) : null
    const hasScope = !!sc && (sc.models.length > 0 || sc.accounts.length > 0 || sc.endpoints.length > 0)
    const rec: StoredKey = {
      id: randomUUID(),
      label: (label || '').trim() || `kunci-${this.data.apiKeys.length + 1}`,
      prefix: secret.slice(0, 8),
      keyHash: hashKey(secret),
      keyEnc: encryptSecret(secret),
      hourlyLimit: Math.max(0, Math.floor(hourlyLimit || 0)),
      dailyLimit: Math.max(0, Math.floor(dailyLimit || 0)),
      createdAt: Date.now(),
      requests: 0,
      ...(hasScope && sc ? { scope: sc } : {})
    }
    this.data.apiKeys.push(rec)
    this.save()
    return { secret, rec }
  }

  setWebhook(url: string): void {
    const v = String(url || '').trim()
    if (!v) {
      this.data.settings.discordWebhook = ''
      delete this.data.settings.discordWebhookEnc
      return
    }
    const enc = encryptSecret(v)
    if (enc.startsWith('enc:')) {
      this.data.settings.discordWebhookEnc = enc
      this.data.settings.discordWebhook = ''
    } else {
      // safeStorage gak tersedia (mis. Linux tanpa keyring) -> fallback plain
      this.data.settings.discordWebhookEnc = ''
      this.data.settings.discordWebhook = v
    }
  }

  /** Webhook Discord efektif (dekripsi discordWebhookEnc kalau ada, fallback plain lama). */
  getWebhook(): string {
    const enc = String(this.data.settings.discordWebhookEnc || '')
    if (enc) {
      const v = decryptSecret(enc)
      if (v) return v
    }
    return String(this.data.settings.discordWebhook || '')
  }

  removeKey(id: string): void {
    this.data.apiKeys = this.data.apiKeys.filter((k) => k.id !== id)
    delete this.data.stats[id]
    this.save()
  }

  updateKey(
    id: string,
    patch: {
      label?: string
      hourlyLimit?: number
      dailyLimit?: number
      models?: string[]
      accounts?: string[]
      endpoints?: string[]
    }
  ): StoredKey | null {
    const k = this.data.apiKeys.find((x) => x.id === id)
    if (!k) return null
    if (patch.label !== undefined) k.label = String(patch.label).trim() || k.label
    if (patch.hourlyLimit !== undefined) k.hourlyLimit = Math.max(0, Math.floor(Number(patch.hourlyLimit) || 0))
    if (patch.dailyLimit !== undefined) k.dailyLimit = Math.max(0, Math.floor(Number(patch.dailyLimit) || 0))
    if (patch.models !== undefined || patch.accounts !== undefined || patch.endpoints !== undefined) {
      const sc = normalizeScope({
        models: patch.models ?? k.scope?.models ?? [],
        accounts: patch.accounts ?? k.scope?.accounts ?? [],
        endpoints: patch.endpoints ?? k.scope?.endpoints ?? []
      })
      if (sc.models.length || sc.accounts.length || sc.endpoints.length) k.scope = sc
      else delete k.scope
    }
    this.save()
    return k
  }

  /** Ganti secret key (id/label/limit/scope tetap), balikin secret baru sekali tampil. */
  rotateKey(id: string): { secret: string; rec: StoredKey } | null {
    const k = this.data.apiKeys.find((x) => x.id === id)
    if (!k) return null
    const secret = newSecretKey()
    k.prefix = secret.slice(0, 8)
    k.keyHash = hashKey(secret)
    k.keyEnc = encryptSecret(secret)
    this.save()
    return { secret, rec: k }
  }

  findKeyBySecret(secret: string): StoredKey | null {
    const h = hashKey(secret)
    return this.data.apiKeys.find((k) => k.keyHash === h) || null
  }
}
