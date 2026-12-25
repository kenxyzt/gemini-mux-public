export interface AccountInfo {
  id: string
  label: string
  email: string | null
  loggedIn: boolean
  allowApi: boolean
  createdAt: number
  lastCheck: number | null
  defaultModel: string | null
  /** Tier hasil baca roster engine: ultra (bisa carbon) / pro (neon/argon) / free. */
  tier: 'free' | 'pro' | 'ultra' | null
  /** Jumlah model di roster engine akun ini. */
  modelCount: number
  engine: { running: boolean; port: number | null; healthy: boolean }
}

/** Opsi model buat picker UI: model katalog yang tersedia di minimal satu akun. */
export interface ModelOption {
  id: string
  label: string
  description: string
  tier: string
  accounts: string[]
}

export interface ApiKeyInfo {
  id: string
  label: string
  prefix: string
  hourlyLimit: number
  dailyLimit: number
  requests: number
  hourUsed: number
  dayUsed: number
  createdAt: number
  /** Pemakaian 24 jam terakhir (paling lama → paling baru) buat sparkline. */
  hours: number[]
  scope?: { models: string[]; accounts: string[]; endpoints: string[] }
}

export interface GatewayState {
  running: boolean
  host: string
  port: number
  baseUrl: string
  error: string | null
}

export interface Settings {
  gatewayPort: number
  autoStart: boolean
  temporaryChats: boolean
  discordWebhook: string
  /** Alamat bind gateway: '127.0.0.1' (lokal) atau '0.0.0.0' (LAN/Tailscale). */
  gatewayHost: string
  /** TTL cache respons non-stream dalam detik (0 = off). */
  cacheTtlSec: number
}

export interface RequestLogEntry {
  id: string
  ts: number
  endpoint: string
  key: string
  keyPrefix: string
  model: string
  account: string
  ok: boolean
  status: number
  ms: number
  stream: boolean
  error?: string
}

export interface EngineLogInfo {
  text: string
  path: string | null
  summary: string
}

export interface GatewayTestResult {
  ok: boolean
  status: number
  ms: number
  models: number
  error?: string
}

export interface UpdateState {
  status: 'dev' | 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error'
  version?: string
  percent?: number
  message?: string
}

export interface AppState {
  accounts: AccountInfo[]
  activeAccountId: string | null
  apiKeys: ApiKeyInfo[]
  gateway: GatewayState
  settings: Settings
  dataDir: string
  version: string
  /** Model yang tersedia di roster akun-akun (buat picker). */
  models: ModelOption[]
  /** Leaderboard + riwayat Arena (Elo lokal). */
  arena: ArenaState
}

export interface ArenaAnswer {
  side: 'a' | 'b'
  model: string
  accountId: string
  label: string
  ok: boolean
  text: string
  ms: number
  error?: string
}

export interface ArenaMatch {
  id: string
  ts: number
  prompt: string
  modelA: string
  modelB: string
  winner: 'a' | 'b' | 'draw' | null
  decidedBy: 'auto' | 'manual' | null
  judge?: { model: string; ok: boolean; text: string; ms: number; error?: string }
  answerA: string
  answerB: string
  msA: number
  msB: number
}

export interface ArenaResult {
  id: string
  object: 'arena'
  prompt: string
  modelA: string
  modelB: string
  answers: ArenaAnswer[]
  judge?: { model: string; ok: boolean; text: string; ms: number; error?: string }
  winner: 'a' | 'b' | 'draw' | null
  decidedBy: 'auto' | 'manual' | null
  ms: number
}

export interface EloEntry {
  rating: number
  wins: number
  losses: number
  draws: number
  matches: number
}

export interface ArenaState {
  ratings: Record<string, EloEntry>
  matches: ArenaMatch[]
}

export interface PlayResult {
  ok: boolean
  text: string
  error?: string
  accountId: string | null
  label: string | null
  ms: number
}

export interface PanelAnswer {
  accountId: string
  label: string
  ok: boolean
  text: string
  ms: number
  error?: string
  /** Model yang akhirnya jawab (setelah fallback). */
  model?: string
}

export interface PanelResult {
  id: string
  object: 'panel'
  model: string
  answers: PanelAnswer[]
  judge?: PanelAnswer
  ms: number
}

export interface GroupTurn {
  accountId: string
  label: string
  round: number
  ok: boolean
  text: string
  ms: number
  error?: string
}

export interface GroupResult {
  id: string
  object: 'groupchat'
  topic: string
  turns: GroupTurn[]
  final: PanelAnswer | null
  ms: number
}
