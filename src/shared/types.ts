export interface AccountInfo {
  id: string
  label: string
  email: string | null
  loggedIn: boolean
  allowApi: boolean
  createdAt: number
  lastCheck: number | null
  engine: { running: boolean; port: number | null; healthy: boolean }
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
}

export interface AppState {
  accounts: AccountInfo[]
  activeAccountId: string | null
  apiKeys: ApiKeyInfo[]
  gateway: GatewayState
  settings: Settings
  dataDir: string
  version: string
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
