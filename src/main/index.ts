import { app, BrowserWindow, Menu, Notification, Tray, clipboard, dialog, ipcMain, nativeImage, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type {
  CreateAccountInput,
  CreatedKey,
  GroupInput,
  ImportAccountInput,
  KeyInput,
  PanelInput,
  PlaygroundInput,
  SettingsPatch,
  UpdateAccountInput,
  ViewRect
} from '../shared/api'
import type { AccountInfo, ApiKeyInfo, AppState } from '../shared/types'
import { normalizeStat } from './core'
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
      createdAt: k.createdAt
    }
  })
  return {
    accounts: vault.data.accounts.map(accountInfo),
    activeAccountId,
    apiKeys,
    gateway: gateway.snapshot(),
    settings: {
      gatewayPort: vault.data.settings.gatewayPort,
      autoStart: vault.data.settings.autoStart,
      temporaryChats: vault.data.settings.temporaryChats === true
    },
    dataDir: dataDir(),
    version: app.getVersion()
  }
}

function pushState(): void {
  if (win && !win.isDestroyed()) win.webContents.send('state', buildState())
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

function notifyLogout(label: string): void {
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

function createTray(): void {
  try {
    const iconPath = path.join(app.getAppPath(), 'build', 'icon.png')
    let img = nativeImage.createFromPath(iconPath)
    if (img.isEmpty()) return
    img = img.resize({ width: 16, height: 16 })
    tray = new Tray(img)
    tray.setToolTip('GeminiMux')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Buka GeminiMux', click: () => showWindow() },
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
    tray.on('click', () => toggleWindow())
  } catch {
    tray = null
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
  ipcMain.handle('run:cancel', (_e, requestId: string) => {
    const ac = runAborts.get(requestId)
    if (!ac) return false
    ac.abort()
    return true
  })

  ipcMain.handle('keys:create', (_e, input: KeyInput): CreatedKey => {
    const { secret, rec } = vault.createKey(input?.label || '', input?.hourlyLimit ?? 0, input?.dailyLimit ?? 0)
    pushState()
    return { id: rec.id, key: secret }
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
        if (wasLoggedIn && !p.ok) notifyLogout(a.label)
      }
    } catch {
      /* ignore */
    }
  }
  for (const a of vault.data.accounts) {
    if (a.loggedIn && a.allowApi) void engines.ensureStarted(a.id).then(() => pushState())
    else engines.stop(a.id)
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
    engines.setIdleCheck(() => gateway.isIdle())
    registerIpc()
    createTray()
    Menu.setApplicationMenu(null)
    await gateway.start()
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
}
