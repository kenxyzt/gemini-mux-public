import type {
  AccountInfo,
  AppState,
  ArenaAnswer,
  ArenaResult,
  EngineLogInfo,
  GatewayTestResult,
  GroupResult,
  GroupTurn,
  PanelAnswer,
  PanelResult,
  PlayResult,
  RequestLogEntry,
  UpdateState
} from './types'

export interface CreateAccountInput {
  label?: string
}

export interface ImportAccountInput {
  label?: string
  cookieJson: string
}

export interface UpdateAccountInput {
  label?: string
  allowApi?: boolean
  defaultModel?: string | null
}

export interface PlaygroundInput {
  requestId?: string
  model?: string
  accountId?: string | null
  messages: { role: string; content: unknown }[]
}

export interface PanelInput {
  requestId?: string
  model?: string
  prompt: string
  images?: string[]
  accountIds: string[]
  judge: boolean
}

export interface GroupInput {
  requestId?: string
  model?: string
  topic: string
  accountIds: string[]
  rounds: number
  summarize?: boolean
  images?: string[]
}

export type PlayEvent = { requestId: string; type: 'delta'; text: string }
export type PanelEvent =
  | { requestId: string; type: 'answer'; answer: PanelAnswer }
  | { requestId: string; type: 'judge'; judge: PanelAnswer }
export type GroupEvent =
  | { requestId: string; type: 'turn'; turn: GroupTurn }
  | { requestId: string; type: 'final'; final: PanelAnswer | null }

export interface KeyInput {
  label?: string
  hourlyLimit?: number
  dailyLimit?: number
  /** Scope opsional (kosong = semua). */
  models?: string[]
  accounts?: string[]
  endpoints?: string[]
}

/** Patch buat key yang sudah ada (scope array kosong = hapus scope). */
export interface KeyPatch {
  label?: string
  hourlyLimit?: number
  dailyLimit?: number
  models?: string[]
  accounts?: string[]
  endpoints?: string[]
}

export interface SettingsPatch {
  gatewayPort?: number
  autoStart?: boolean
  temporaryChats?: boolean
  discordWebhook?: string
  gatewayHost?: string
  cacheTtlSec?: number
}

export interface ArenaInput {
  requestId?: string
  prompt: string
  modelA: string
  modelB: string
  judgeModel?: string
  accountA?: string | null
  accountB?: string | null
  judge?: boolean
}

export type ArenaEvent =
  | { requestId: string; type: 'answer'; answer: ArenaAnswer }
  | { requestId: string; type: 'judge'; judge: { model: string; ok: boolean; text: string; ms: number; error?: string } }

export interface ViewRect {
  x: number
  y: number
  width: number
  height: number
}

export interface CreatedKey {
  id: string
  key: string
}

export interface GeminiMuxApi {
  getState(): Promise<AppState>
  onState(cb: (s: AppState) => void): () => void

  createAccount(input: CreateAccountInput): Promise<AccountInfo>
  importAccount(input: ImportAccountInput): Promise<AccountInfo>
  updateAccount(id: string, patch: UpdateAccountInput): Promise<void>
  deleteAccount(id: string): Promise<void>
  probeAccount(id: string): Promise<AccountInfo | null>

  selectAccount(id: string | null): Promise<void>
  setViewBounds(rect: ViewRect): Promise<void>
  setOverlay(overlay: boolean): Promise<void>
  reloadView(id: string): Promise<void>
  viewLogin(id: string): Promise<void>

  playground(input: PlaygroundInput): Promise<PlayResult>
  panelRun(input: PanelInput): Promise<PanelResult>
  groupRun(input: GroupInput): Promise<GroupResult>
  cancelRun(requestId: string): Promise<boolean>
  onPlayEvent(cb: (ev: PlayEvent) => void): () => void
  onPanelEvent(cb: (ev: PanelEvent) => void): () => void
  onGroupEvent(cb: (ev: GroupEvent) => void): () => void
  arenaRun(input: ArenaInput): Promise<ArenaResult>
  arenaDecide(matchId: string, winner: 'a' | 'b' | 'draw'): Promise<boolean>
  onArenaEvent(cb: (ev: ArenaEvent) => void): () => void

  createKey(input: KeyInput): Promise<CreatedKey>
  updateKey(id: string, patch: KeyPatch): Promise<void>
  rotateKey(id: string): Promise<string | null>
  deleteKey(id: string): Promise<void>
  copyKey(id: string): Promise<boolean>
  copyText(text: string): Promise<void>

  updateSettings(patch: SettingsPatch): Promise<void>
  exportVault(passphrase: string): Promise<string | null>
  importVault(passphrase: string): Promise<ImportVaultResult | null>

  getLogs(): Promise<RequestLogEntry[]>
  onLogEvent(cb: (entry: RequestLogEntry) => void): () => void
  exportLogs(format: 'json' | 'csv'): Promise<string | null>
  getEngineLog(id: string): Promise<EngineLogInfo>
  testGateway(keyId?: string): Promise<GatewayTestResult>
  sendAlertTest(): Promise<boolean>

  getUpdateState(): Promise<UpdateState>
  checkUpdates(): Promise<UpdateState>
  installUpdate(): Promise<void>
  onUpdateEvent(cb: (st: UpdateState) => void): () => void
  onOpenModal(cb: (m: string) => void): () => void

  openDataDir(): Promise<void>
  openExternal(url: string): Promise<void>
  quitApp(): Promise<void>
}

export interface ImportVaultResult {
  path: string
  keysAdded: number
  accountsAdded: number
}
