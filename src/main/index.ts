import { app, BrowserWindow, Menu, Notification, Tray, clipboard, dialog, ipcMain, nativeImage, shell } from 'electron'
import { autoUpdater } from 'electron-updater'
import fs from 'node:fs'
import path from 'node:path'
import type {
  ArenaInput,
  CreateAccountInput,
  CreatedKey,
  GroupInput,
  ImportAccountInput,
  KeyInput,
  KeyPatch,
  PanelInput,
  PlaygroundInput,
  SettingsPatch,
  UpdateAccountInput,
  ViewRect
} from '../shared/api'
import { MODELS } from '../shared/models'
import type { AccountInfo, ApiKeyInfo, AppState, ModelOption, UpdateState } from '../shared/types'
import { Alerter } from './alerts'
import { accountTierFromRoster, hourlySeries, logsToCsv, normalizeScope, normalizeStat } from './core'
import { EngineManager } from './engine'
import { Gateway } from './gateway'
import { accountPartition, importCookiesFromJson, probeLogin, sessionFor } from './session'
import { Vault, dataDir, decryptSecret, encryptSecret, type StoredAccount } from './vault'
import { AccountViews } from './views'
import { applyImport, buildExport, decryptVault, encryptVault } from './vaultfile'

const isDev = !!process.env['ELECTRON_RENDERER_URL']
if (process.env.GEMINIMUX_DATA_DIR) {
  try {
    app.setPath('userData', process.env.GEMINIMUX_DATA_DIR)
  } catch {
    /* ignore */
  }
}
if (process.env.GEMINIMUX_DEBUG_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.GEMINIMUX_DEBUG_PORT)
}
let win: BrowserWindow | null = null
let tray: Tray | null = null
let vault: Vault
let engines: EngineManager
let gateway: Gateway
let views: AccountViews
let activeAccountId: string | null = null
let quitting = false
/** Controller abort per requestId (Playground/Panel/Ruang Grup) buat tombol "Hentikan". */
const runAborts = new Map<string, AbortController>()
let alerter: Alerter
let updateState: UpdateState = { status: 'dev' }
/** Backoff restart engine per akun (watchdog): fails + waktu boleh coba lagi. */
const engineBackoff = new Map<string, { fails: number; nextAt: number }>()

/** Log aplikasi (rotasi 1 MB → app.log.1) buat diagnosa crash/watchdog. */
function appLog(line: string): void {
  try {
    const dir = dataDir()
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, 'app.log')
    try {
      if (fs.statSync(file).size > 1024 * 1024) fs.renameSync(file, file + '.1')
    } catch {
      /* belum ada */
    }
    fs.appendFileSync(file, `${new Date().toISOString()} ${line}\n`)
  } catch {
    /* ignore */
  }
}

function accountInfo(a: StoredAccount): AccountInfo {
  const e = engines.info(a.id)
  return {
    id: a.id,
    label: a.label,
    email: a.email,
    loggedIn: a.loggedIn,
    allowApi: a.allowApi,
    createdAt: a.createdAt,
    lastCheck: a.lastCheck,
    defaultModel: a.defaultModel || null,
    tier: a.tier || null,
    modelCount: Array.isArray(a.models) ? a.models.length : 0,
    engine: { running: e.running, port: e.port, healthy: e.healthy }
  }
}

function buildState(): AppState {
  const now = new Date()
  const apiKeys: ApiKeyInfo[] = vault.data.apiKeys.map((k) => {
    const s = normalizeStat(vault.data.stats[k.id], now)
    return {
      id: k.id,
      label: k.label,
      prefix: k.prefix,
      hourlyLimit: k.hourlyLimit,
      dailyLimit: k.dailyLimit,
      requests: k.requests || 0,
      hourUsed: s.hourUsed,
      dayUsed: s.dayUsed,
      createdAt: k.createdAt,
      hours: hourlySeries(vault.data.stats[k.id], now),
      scope: k.scope ? normalizeScope(k.scope) : undefined
    }
  })
  const unionIds = new Set<string>()
  for (const a of vault.data.accounts) for (const m of a.models || []) unionIds.add(m)
  const models: ModelOption[] = MODELS.filter((m) => !unionIds.size || unionIds.has(m.id)).map((m) => ({
    id: m.id,
    label: m.label,
    description: m.description,
    tier: m.tier,
    accounts: vault.data.accounts.filter((a) => (a.models || []).includes(m.id)).map((a) => a.label)
  }))
  return {
    accounts: vault.data.accounts.map(accountInfo),
    activeAccountId,
    apiKeys,
    gateway: gateway.snapshot(),
    settings: {
      gatewayPort: vault.data.settings.gatewayPort,
      autoStart: vault.data.settings.autoStart,
      temporaryChats: vault.data.settings.temporaryChats === true,
      discordWebhook: vault.getWebhook(),
      gatewayHost: vault.data.settings.gatewayHost || '127.0.0.1',
      cacheTtlSec: Math.max(0, Number(vault.data.settings.cacheTtlSec || 0))
    },
    dataDir: dataDir(),
    version: app.getVersion(),
    models,
    arena: gateway.arenaState()
  }
}

function pushState(): void {
  if (win && !win.isDestroyed()) win.webContents.send('state', buildState())
  refreshTray()
}

const watchedSessions = new Set<string>()

/** Pantau rotasi cookie session akun (1PSIDTS) → EngineManager resync cookie pas idle. */
function watchCookies(accountId: string): void {
  if (watchedSessions.has(accountId)) return
  watchedSessions.add(accountId)
  try {
    sessionFor(accountPartition(accountId)).cookies.on('changed', (_ev, cookie, _cause, removed) => {
      if (!removed && /PSIDTS$/.test(cookie.name)) engines.markCookieChanged(accountId)
    })
  } catch {
    /* ignore */
  }
}

function notifyLogout(id: string, label: string): void {
  try {
    if (Notification.isSupported()) {
      new Notification({
        title: 'GeminiMux — akun logout',
        body: `${label} perlu login ulang. Buka akunnya di sidebar terus login lagi.`
      }).show()
    }
  } catch {
    /* ignore */
  }
  void alerter?.send(`logout:${id}`, `⚠️ GeminiMux: akun **${label}** logout — perlu login ulang.`)
}

function showWindow(): void {
  if (!win) return
  win.show()
  win.focus()
}

function toggleWindow(): void {
  if (!win) return
  if (win.isVisible()) win.hide()
  else showWindow()
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 980,
    minHeight: 620,
    show: false,
    backgroundColor: '#0e1014',
    title: 'GeminiMux',
    autoHideMenuBar: true,
    icon: path.join(app.getAppPath(), 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })
  win.once('ready-to-show', () => win?.show())
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      win?.hide()
    }
  })
  win.on('closed', () => {
    win = null
  })
  if (isDev) void win.loadURL(process.env['ELECTRON_RENDERER_URL'] as string)
  else void win.loadFile(path.join(__dirname, '../renderer/index.html'))
}

function sendOpenModal(m: string): void {
  if (win && !win.isDestroyed()) win.webContents.send('ui:open-modal', m)
}

async function toggleGatewayPause(): Promise<void> {
  const st = gateway.snapshot()
  if (st.running) await gateway.stop()
  else await gateway.start()
  pushState()
}

let lastTraySig = ''

function refreshTray(): void {
  if (!tray) return
  try {
    const ready = vault.data.accounts.filter((a) => a.loggedIn && a.allowApi).length
    const total = vault.data.accounts.length
    const gw = gateway ? gateway.snapshot() : null
    const sig = `${ready}/${total}|${gw?.running}|${gw?.baseUrl}|${vault.data.apiKeys.length}`
    if (sig === lastTraySig) return
    lastTraySig = sig
    const running = !!gw?.running
    tray.setToolTip(`GeminiMux — ${ready}/${total} akun siap · gateway ${running ? 'aktif' : 'mati'}`)
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: `Gateway ${running ? 'aktif' : 'mati'}${gw ? ' · ' + gw.baseUrl.replace('http://', '') : ''}`,
          enabled: false
        },
        { label: `${ready}/${total} akun siap · ${vault.data.apiKeys.length} API key`, enabled: false },
        { type: 'separator' },
        { label: 'Buka GeminiMux', click: () => showWindow() },
        {
          label: 'Playground',
          click: () => {
            showWindow()
            sendOpenModal('playground')
          }
        },
        {
          label: 'Pengaturan',
          click: () => {
            showWindow()
            sendOpenModal('settings')
          }
        },
        { label: running ? 'Pause gateway' : 'Resume gateway', click: () => void toggleGatewayPause() },
        { type: 'separator' },
        {
          label: 'Keluar',
          click: () => {
            quitting = true
            app.quit()
          }
        }
      ])
    )
  } catch {
    /* ignore */
  }
}

function createTray(): void {
  try {
    const iconPath = path.join(app.getAppPath(), 'build', 'icon.png')
    let img = nativeImage.createFromPath(iconPath)
    if (img.isEmpty()) return
    img = img.resize({ width: 16, height: 16 })
    tray = new Tray(img)
    tray.setToolTip('GeminiMux')
    refreshTray()
    tray.on('click', () => toggleWindow())
  } catch {
    tray = null
  }
}

function pushUpdateState(st: UpdateState): void {
  updateState = st
  if (win && !win.isDestroyed()) win.webContents.send('update:event', st)
}

async function checkUpdates(): Promise<UpdateState> {
  if (!app.isPackaged) return updateState
  try {
    pushUpdateState({ status: 'checking' })
    await autoUpdater.checkForUpdates()
  } catch (e: any) {
    pushUpdateState({ status: 'error', message: String(e?.message || e).slice(0, 160) })
  }
  return updateState
}

function setupUpdater(): void {
  if (!app.isPackaged) {
    updateState = { status: 'dev' }
    return
  }
  updateState = { status: 'idle' }
  try {
    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.on('checking-for-update', () => pushUpdateState({ status: 'checking' }))
    autoUpdater.on('update-available', (info: any) => pushUpdateState({ status: 'available', version: info?.version }))
    autoUpdater.on('update-not-available', () => pushUpdateState({ status: 'not-available' }))
    autoUpdater.on('download-progress', (p: any) =>
      pushUpdateState({ status: 'downloading', percent: Math.round(Number(p?.percent) || 0) })
    )
    autoUpdater.on('update-downloaded', (info: any) => pushUpdateState({ status: 'downloaded', version: info?.version }))
    autoUpdater.on('error', (e: any) =>
      pushUpdateState({ status: 'error', message: String(e?.message || e).slice(0, 160) })
    )
    setTimeout(() => void checkUpdates().catch(() => null), 8000)
  } catch {
    updateState = { status: 'error', message: 'electron-updater gak bisa dimuat' }
  }
}

async function refreshAccount(id: string, probe = true): Promise<AccountInfo | null> {
  const a = vault.findAccount(id)
  if (!a) return null
  if (probe) {
    try {
      const p = await probeLogin(sessionFor(accountPartition(id)))
      a.loggedIn = p.ok
      if (p.email) a.email = p.email
      a.lastCheck = Date.now()
      vault.save()
    } catch {
      /* ignore */
    }
  }
  if (a.loggedIn && a.allowApi) void engines.ensureStarted(id).then(() => pushState())
  else engines.stop(id)
  pushState()
  return accountInfo(a)
}

function registerIpc(): void {
  ipcMain.handle('state:get', () => buildState())

  ipcMain.handle('accounts:create', (_e, input: CreateAccountInput) => {
    const a = vault.addAccount(input?.label || '')
    watchCookies(a.id)
    pushState()
    return accountInfo(a)
  })

  ipcMain.handle('accounts:import', async (_e, input: ImportAccountInput) => {
    const a = vault.addAccount(input?.label || '')
    watchCookies(a.id)
    const ses = sessionFor(accountPartition(a.id))
    try {
      await importCookiesFromJson(ses, String(input?.cookieJson || ''))
    } catch (e: any) {
      vault.removeAccount(a.id)
      throw new Error(String(e?.message || e))
    }
    const p = await probeLogin(ses)
    a.loggedIn = p.ok
    if (p.email) a.email = p.email
    a.lastCheck = Date.now()
    vault.save()
    if (a.loggedIn && a.allowApi) void engines.ensureStarted(a.id).then(() => pushState())
    pushState()
    return accountInfo(a)
  })

  ipcMain.handle('accounts:update', (_e, id: string, patch: UpdateAccountInput) => {
    const a = vault.findAccount(id)
    if (!a) return
    if (patch?.label !== undefined) a.label = String(patch.label).trim() || a.label
    if (typeof patch?.allowApi === 'boolean') {
      a.allowApi = patch.allowApi
      if (a.allowApi && a.loggedIn) void engines.ensureStarted(id).then(() => pushState())
      else engines.stop(id)
    }
    if (patch?.defaultModel !== undefined) {
      const dm = patch.defaultModel === null ? '' : String(patch.defaultModel || '').trim()
      a.defaultModel = dm || null
    }
    vault.save()
    pushState()
  })

  ipcMain.handle('accounts:delete', (_e, id: string) => {
    const a = vault.findAccount(id)
    if (!a) return
    engines.stop(id)
    views.destroy(id)
    if (activeAccountId === id) activeAccountId = null
    vault.removeAccount(id)
    pushState()
  })

  ipcMain.handle('accounts:probe', (_e, id: string) => refreshAccount(id))

  ipcMain.handle('view:select', (_e, id: string | null) => {
    if (id === null) {
      activeAccountId = null
      views.setActive(null)
      pushState()
      return
    }
    const a = vault.findAccount(id)
    if (!a) return
    activeAccountId = id
    watchCookies(id)
    views.open(id, accountPartition(id))
    pushState()
  })
  ipcMain.handle('view:bounds', (_e, rect: ViewRect) => views.setBounds(rect))
  ipcMain.handle('view:overlay', (_e, overlay: boolean) => views.setOverlay(!!overlay))
  ipcMain.handle('view:reload', (_e, id: string) => views.reload(id))
  ipcMain.handle('view:login', (_e, id: string) => views.navigate(id, 'https://gemini.google.com/app'))

  ipcMain.handle('play:run', async (e, input: PlaygroundInput) => {
    const reqId = input?.requestId || ''
    const ac = reqId ? new AbortController() : null
    if (reqId && ac) runAborts.set(reqId, ac)
    try {
      return await gateway.chatStream({
        accountId: input.accountId ?? null,
        model: input.model,
        messages: input.messages,
        signal: ac?.signal,
        onDelta: (t) => {
          if (reqId) e.sender.send('play:event', { requestId: reqId, type: 'delta', text: t })
        }
      })
    } finally {
      if (reqId) runAborts.delete(reqId)
    }
  })
  ipcMain.handle('panel:run', async (e, input: PanelInput) => {
    const reqId = input?.requestId || ''
    const ac = reqId ? new AbortController() : null
    if (reqId && ac) runAborts.set(reqId, ac)
    const content: unknown = input.images?.length
      ? [{ type: 'text', text: input.prompt }, ...input.images.map((url) => ({ type: 'image_url', image_url: { url } }))]
      : input.prompt
    try {
      return await gateway.panel(
        { model: input.model, messages: [{ role: 'user', content }], accounts: input.accountIds, judge: input.judge },
        (ev) => {
          if (reqId) e.sender.send('panel:event', { requestId: reqId, ...ev })
        },
        ac?.signal
      )
    } finally {
      if (reqId) runAborts.delete(reqId)
    }
  })
  ipcMain.handle('group:run', async (e, input: GroupInput) => {
    const reqId = input?.requestId || ''
    const ac = reqId ? new AbortController() : null
    if (reqId && ac) runAborts.set(reqId, ac)
    try {
      return await gateway.group(
        {
          model: input.model,
          topic: input.topic,
          accounts: input.accountIds,
          rounds: input.rounds,
          summarize: input.summarize ?? true,
          images: input.images
        },
        (ev) => {
          if (reqId) e.sender.send('group:event', { requestId: reqId, ...ev })
        },
        ac?.signal
      )
    } finally {
      if (reqId) runAborts.delete(reqId)
    }
  })
  ipcMain.handle('arena:run', async (e, input: ArenaInput) => {
    const reqId = input?.requestId || ''
    const ac = reqId ? new AbortController() : null
    if (reqId && ac) runAborts.set(reqId, ac)
    try {
      const r = await gateway.arena(
        {
          prompt: String(input?.prompt || ''),
          modelA: String(input?.modelA || ''),
          modelB: String(input?.modelB || ''),
          judgeModel: input?.judgeModel,
          accountA: input?.accountA ?? null,
          accountB: input?.accountB ?? null,
          judge: input?.judge
        },
        (ev) => {
          if (reqId) e.sender.send('arena:event', { requestId: reqId, ...ev })
        },
        ac?.signal
      )
      pushState()
      return r
    } finally {
      if (reqId) runAborts.delete(reqId)
    }
  })
  ipcMain.handle('arena:decide', (_e, matchId: string, winner: 'a' | 'b' | 'draw') => {
    const ok = gateway.decideArena(String(matchId || ''), winner)
    pushState()
    return ok
  })

  ipcMain.handle('run:cancel', (_e, requestId: string) => {
    const ac = runAborts.get(requestId)
    if (!ac) return false
    ac.abort()
    return true
  })

  ipcMain.handle('keys:create', (_e, input: KeyInput): CreatedKey => {
    const { secret, rec } = vault.createKey(input?.label || '', input?.hourlyLimit ?? 0, input?.dailyLimit ?? 0, {
      models: input?.models,
      accounts: input?.accounts,
      endpoints: input?.endpoints
    })
    pushState()
    return { id: rec.id, key: secret }
  })
  ipcMain.handle('keys:update', (_e, id: string, patch: KeyPatch) => {
    vault.updateKey(String(id || ''), patch || {})
    pushState()
  })
  ipcMain.handle('keys:rotate', (_e, id: string) => {
    const r = vault.rotateKey(String(id || ''))
    pushState()
    return r?.secret || null
  })
  ipcMain.handle('keys:delete', (_e, id: string) => {
    vault.removeKey(id)
    pushState()
  })
  ipcMain.handle('keys:copy', (_e, id: string) => {
    const k = vault.data.apiKeys.find((x) => x.id === id)
    if (!k) return false
    const secret = decryptSecret(k.keyEnc)
    if (!secret) return false
    clipboard.writeText(secret)
    return true
  })

  ipcMain.handle('app:copyText', (_e, text: string) => {
    clipboard.writeText(String(text ?? ''))
  })
  ipcMain.handle('app:openDataDir', async () => {
    await shell.openPath(dataDir())
  })
  ipcMain.handle('app:openExternal', async (_e, url: string) => {
    const u = String(url || '')
    if (/^https?:\/\//i.test(u)) await shell.openExternal(u)
  })
  ipcMain.handle('logs:requests', () => gateway.logs())
  ipcMain.handle('logs:engine', (_e, id: string) => engines.readLog(String(id || '')))
  ipcMain.handle('logs:export', async (_e, format: 'json' | 'csv') => {
    if (!win) return null
    const csv = format === 'csv'
    const r = await dialog.showSaveDialog(win, {
      title: 'Export request logs',
      defaultPath: `geminimux-logs-${new Date().toISOString().slice(0, 10)}.${csv ? 'csv' : 'json'}`,
      filters: [{ name: csv ? 'CSV' : 'JSON', extensions: [csv ? 'csv' : 'json'] }]
    })
    if (r.canceled || !r.filePath) return null
    const logs = gateway.logs()
    await fs.promises.writeFile(r.filePath, csv ? logsToCsv(logs) : JSON.stringify(logs, null, 2), 'utf8')
    return r.filePath
  })
  ipcMain.handle('gateway:test', async (_e, keyId?: string) => {
    const key = keyId ? vault.data.apiKeys.find((k) => k.id === keyId) : vault.data.apiKeys[0]
    if (!key) return { ok: false, status: 0, ms: 0, models: 0, error: 'Belum ada API key' }
    const secret = decryptSecret(key.keyEnc)
    if (!secret) return { ok: false, status: 0, ms: 0, models: 0, error: 'Secret key gak bisa didekripsi' }
    const t0 = Date.now()
    try {
      const r = await fetch(`http://127.0.0.1:${vault.data.settings.gatewayPort}/v1/models`, {
        headers: { authorization: 'Bearer ' + secret },
        signal: AbortSignal.timeout(6000)
      })
      const j: any = await r.json().catch(() => null)
      return { ok: r.ok, status: r.status, ms: Date.now() - t0, models: Array.isArray(j?.data) ? j.data.length : 0 }
    } catch (e: any) {
      return { ok: false, status: 0, ms: Date.now() - t0, models: 0, error: String(e?.message || e) }
    }
  })
  ipcMain.handle('alerts:test', async () => {
    return alerter.send('test', '✅ GeminiMux: test notif Discord — webhook jalan.', 0)
  })
  ipcMain.handle('update:state', () => updateState)
  ipcMain.handle('update:check', () => checkUpdates())
  ipcMain.handle('update:install', () => {
    if (!app.isPackaged) return
    autoUpdater.quitAndInstall()
  })
  ipcMain.handle('vault:export', async (_e, passphrase: string) => {
    if (String(passphrase || '').length < 4) throw new Error('Passphrase minimal 4 karakter')
    if (!win) return null
    const r = await dialog.showSaveDialog(win, {
      title: 'Export vault GeminiMux',
      defaultPath: 'geminimux-vault.json',
      filters: [{ name: 'GeminiMux vault', extensions: ['json'] }]
    })
    if (r.canceled || !r.filePath) return null
    const enc = encryptVault(buildExport(vault, decryptSecret), String(passphrase))
    await fs.promises.writeFile(r.filePath, enc, 'utf8')
    return r.filePath
  })
  ipcMain.handle('vault:import', async (_e, passphrase: string) => {
    if (!String(passphrase || '')) throw new Error('Passphrase wajib diisi')
    if (!win) return null
    const r = await dialog.showOpenDialog(win, {
      title: 'Import vault GeminiMux',
      properties: ['openFile'],
      filters: [{ name: 'GeminiMux vault', extensions: ['json'] }]
    })
    if (r.canceled || !r.filePaths[0]) return null
    const text = await fs.promises.readFile(r.filePaths[0], 'utf8')
    const data = decryptVault(text, String(passphrase))
    const res = applyImport(vault, data, encryptSecret)
    vault.save()
    await gateway.restart()
    for (const a of vault.data.accounts) {
      watchCookies(a.id)
      if (a.loggedIn && a.allowApi) void engines.ensureStarted(a.id).then(() => pushState())
    }
    pushState()
    return { path: r.filePaths[0], ...res }
  })
  ipcMain.handle('app:quit', () => {
    quitting = true
    app.quit()
  })

  ipcMain.handle('settings:update', async (_e, patch: SettingsPatch) => {
    let needRestart = false
    if (patch && typeof patch.gatewayPort === 'number' && patch.gatewayPort >= 1024 && patch.gatewayPort <= 65535) {
      const np = Math.floor(patch.gatewayPort)
      if (np !== vault.data.settings.gatewayPort) {
        vault.data.settings.gatewayPort = np
        needRestart = true
      }
    }
    if (patch && typeof patch.autoStart === 'boolean') {
      vault.data.settings.autoStart = patch.autoStart
      try {
        app.setLoginItemSettings({ openAtLogin: patch.autoStart })
      } catch {
        /* dev / tidak didukung */
      }
    }
    let tempChanged = false
    if (patch && typeof patch.temporaryChats === 'boolean') {
      if (vault.data.settings.temporaryChats !== patch.temporaryChats) {
        vault.data.settings.temporaryChats = patch.temporaryChats
        tempChanged = true
      }
    }
    if (patch && typeof patch.discordWebhook === 'string') {
      vault.setWebhook(patch.discordWebhook.trim())
    }
    if (patch && typeof patch.gatewayHost === 'string' && ['127.0.0.1', '0.0.0.0'].includes(patch.gatewayHost)) {
      if (vault.data.settings.gatewayHost !== patch.gatewayHost) {
        vault.data.settings.gatewayHost = patch.gatewayHost
        needRestart = true
      }
    }
    if (patch && typeof patch.cacheTtlSec === 'number') {
      vault.data.settings.cacheTtlSec = Math.max(0, Math.min(3600, Math.floor(patch.cacheTtlSec)))
    }
    vault.save()
    if (needRestart) await gateway.restart()
    if (tempChanged) {
      for (const a of vault.data.accounts) {
        if (a.loggedIn && a.allowApi) {
          void engines
            .refresh(a.id)
            .catch(() => null)
            .then(() => pushState())
        }
      }
    }
    pushState()
  })
}

async function tick(): Promise<void> {
  // Probe rotasi bergiliran: 1 akun per tick (biar ringan), prioritas yang paling lama gak dicek.
  // Ini juga yang bikin cookie sesi akun tetap fresh walau view-nya gak kebuka.
  const targets = vault.data.accounts.filter((a) => a.loggedIn || views.has(a.id))
  if (targets.length) {
    targets.sort((x, y) => (x.lastCheck || 0) - (y.lastCheck || 0))
    const a = targets[0]
    try {
      const p = await probeLogin(sessionFor(accountPartition(a.id)))
      const changed = p.ok !== a.loggedIn || (!!p.email && p.email !== a.email)
      a.lastCheck = Date.now()
      if (changed) {
        const wasLoggedIn = a.loggedIn
        a.loggedIn = p.ok
        if (p.email) a.email = p.email
        vault.save()
        pushState()
        if (wasLoggedIn && !p.ok) notifyLogout(a.id, a.label)
      }
    } catch {
      /* ignore */
    }
  }
  for (const a of vault.data.accounts) {
    if (a.loggedIn && a.allowApi) {
      const info = engines.info(a.id)
      if (info.healthy) {
        if (engineBackoff.has(a.id)) appLog(`watchdog: engine ${a.label} sehat lagi`)
        engineBackoff.delete(a.id)
        continue
      }
      const st = engineBackoff.get(a.id) || { fails: 0, nextAt: 0 }
      if (Date.now() < st.nextAt) continue
      const prevFails = st.fails
      void engines
        .ensureStarted(a.id)
        .then(() => {
          const cur = engines.info(a.id)
          if (cur.healthy) {
            if (prevFails > 0) appLog(`watchdog: engine ${a.label} pulih setelah ${prevFails} percobaan`)
            engineBackoff.delete(a.id)
          } else {
            const fails = prevFails + 1
            const waitMs = Math.min(120000, 5000 * Math.pow(2, fails - 1))
            engineBackoff.set(a.id, { fails, nextAt: Date.now() + waitMs })
            if (fails === 1 || fails % 10 === 0) {
              appLog(`watchdog: engine ${a.label} gagal start (percobaan ${fails}), retry ${Math.round(waitMs / 1000)}s`)
            }
          }
          pushState()
        })
    } else {
      engineBackoff.delete(a.id)
      engines.stop(a.id)
    }
  }
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => showWindow())

  app.whenReady().then(async () => {
    vault = new Vault()
    engines = new EngineManager(vault)
    engines.setOnChange(() => pushState())
    createWindow()
    views = new AccountViews(win as BrowserWindow)
    gateway = new Gateway(vault, engines, () => pushState())
    alerter = new Alerter(() => vault.getWebhook())
    gateway.setAlerter((kind, text) => {
      appLog(`[alert ${kind}] ${text}`)
      void alerter.send(kind, text)
    })
    engines.setAlerter((kind, text) => {
      appLog(`[alert ${kind}] ${text}`)
      void alerter.send(kind, text)
    })
    engines.setIdleCheck(() => gateway.isIdle())
    engines.setOnRoster((id, roster) => {
      const a = vault.findAccount(id)
      if (!a) return
      const ids = [...new Set(roster.map((r) => r.id))]
      a.models = ids
      a.tier = accountTierFromRoster(ids)
      a.rosterAt = Date.now()
      vault.save()
      pushState()
    })
    gateway.setLogListener((e) => {
      if (win && !win.isDestroyed()) win.webContents.send('logs:event', e)
    })
    registerIpc()
    createTray()
    Menu.setApplicationMenu(null)
    setupUpdater()
    const gwOk = await gateway.start()
    appLog(`gateway ${gwOk ? 'aktif di ' + gateway.snapshot().baseUrl : 'GAGAL start: ' + (gateway.snapshot().error || 'unknown')}`)
    if (!gwOk) {
      void alerter.send('gateway:start', `⚠️ GeminiMux: gateway gagal start (${gateway.snapshot().error || 'unknown'}).`)
    }
    pushState()
    for (const a of vault.data.accounts) {
      watchCookies(a.id)
      if (a.loggedIn && a.allowApi) void engines.ensureStarted(a.id).then(() => pushState())
    }
    setInterval(() => {
      void tick()
    }, 12000)
  })

  app.on('before-quit', () => {
    quitting = true
    engines?.shutdownAll()
    void gateway?.stop()
    views?.destroyAll()
  })

  app.on('activate', () => {
    if (win) showWindow()
  })

  process.on('uncaughtException', (e) => appLog('uncaughtException: ' + String((e as any)?.stack || e)))
  process.on('unhandledRejection', (e: any) => appLog('unhandledRejection: ' + String(e?.stack || e)))
}
