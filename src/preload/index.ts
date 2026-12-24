import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { GeminiMuxApi } from '../shared/api'
import type { AppState } from '../shared/types'

const api: GeminiMuxApi = {
  getState: () => ipcRenderer.invoke('state:get'),
  onState: (cb) => {
    const listener = (_e: IpcRendererEvent, state: AppState): void => cb(state)
    ipcRenderer.on('state', listener)
    return () => {
      ipcRenderer.removeListener('state', listener)
    }
  },

  createAccount: (input) => ipcRenderer.invoke('accounts:create', input),
  importAccount: (input) => ipcRenderer.invoke('accounts:import', input),
  updateAccount: (id, patch) => ipcRenderer.invoke('accounts:update', id, patch),
  deleteAccount: (id) => ipcRenderer.invoke('accounts:delete', id),
  probeAccount: (id) => ipcRenderer.invoke('accounts:probe', id),

  selectAccount: (id) => ipcRenderer.invoke('view:select', id),
  setViewBounds: (rect) => ipcRenderer.invoke('view:bounds', rect),
  setOverlay: (overlay) => ipcRenderer.invoke('view:overlay', overlay),
  reloadView: (id) => ipcRenderer.invoke('view:reload', id),
  viewLogin: (id) => ipcRenderer.invoke('view:login', id),

  playground: (input) => ipcRenderer.invoke('play:run', input),
  panelRun: (input) => ipcRenderer.invoke('panel:run', input),
  groupRun: (input) => ipcRenderer.invoke('group:run', input),
  cancelRun: (requestId) => ipcRenderer.invoke('run:cancel', requestId),
  onPlayEvent: (cb) => {
    const listener = (_e: IpcRendererEvent, ev: Parameters<typeof cb>[0]): void => cb(ev)
    ipcRenderer.on('play:event', listener)
    return () => {
      ipcRenderer.removeListener('play:event', listener)
    }
  },
  onPanelEvent: (cb) => {
    const listener = (_e: IpcRendererEvent, ev: Parameters<typeof cb>[0]): void => cb(ev)
    ipcRenderer.on('panel:event', listener)
    return () => {
      ipcRenderer.removeListener('panel:event', listener)
    }
  },
  onGroupEvent: (cb) => {
    const listener = (_e: IpcRendererEvent, ev: Parameters<typeof cb>[0]): void => cb(ev)
    ipcRenderer.on('group:event', listener)
    return () => {
      ipcRenderer.removeListener('group:event', listener)
    }
  },

  createKey: (input) => ipcRenderer.invoke('keys:create', input),
  deleteKey: (id) => ipcRenderer.invoke('keys:delete', id),
  copyKey: (id) => ipcRenderer.invoke('keys:copy', id),
  copyText: (text) => ipcRenderer.invoke('app:copyText', text),

  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  exportVault: (passphrase) => ipcRenderer.invoke('vault:export', passphrase),
  importVault: (passphrase) => ipcRenderer.invoke('vault:import', passphrase),
  openDataDir: () => ipcRenderer.invoke('app:openDataDir'),
  quitApp: () => ipcRenderer.invoke('app:quit')
}

contextBridge.exposeInMainWorld('geminimux', api)
