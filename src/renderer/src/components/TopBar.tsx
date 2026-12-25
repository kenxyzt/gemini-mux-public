import type { AccountInfo, AppState } from '../../../shared/types'
import { IconGear, IconLogs, IconPanel, IconPlay, IconReload, IconUsers } from './icons'

export type ModalKind = 'add' | 'playground' | 'panel' | 'group' | 'settings' | 'palette' | 'logs' | 'arena'

interface Props {
  state: AppState
  active: AccountInfo | null
  onModal: (m: ModalKind) => void
  onReload: () => void
}

export function TopBar({ state, active, onModal, onReload }: Props) {
  return (
    <header className="topbar">
      <div className="top-left">
        {active ? (
          <>
            <h2 className="top-title">{active.label}</h2>
            <span className="top-sub">{active.email || 'belum login'}</span>
            <span className={`state-chip ${active.loggedIn ? 'ok' : 'off'}`}>
              {active.loggedIn ? 'Online' : 'Belum login'}
            </span>
            {active.loggedIn && (
              <span className={`state-chip ${active.engine.healthy ? 'ok' : 'off'}`} title="Engine sidecar per akun">
                {active.engine.healthy ? `Engine :${active.engine.port}` : 'Engine mati'}
              </span>
            )}
          </>
        ) : (
          <>
            <h2 className="top-title">Console</h2>
            <span className="top-sub">
              {state.accounts.length} akun · {state.apiKeys.length} API key
            </span>
          </>
        )}
      </div>
      <div className="top-actions">
        {active && !active.loggedIn && (
          <button className="btn primary" onClick={() => void window.geminimux.viewLogin(active.id)} title="Muat ulang halaman login akun ini">
            Login ulang
          </button>
        )}
        {active && (
          <button className="btn ghost" onClick={onReload} title="Muat ulang jendela akun" aria-label="Muat ulang jendela akun">
            <IconReload size={14} />
          </button>
        )}
        <button className="btn ghost" onClick={() => onModal('palette')} title="Cari akun / aksi (Ctrl+K)" aria-label="Cari akun atau aksi">
          Cari <kbd>Ctrl K</kbd>
        </button>
        <button className="btn" onClick={() => onModal('logs')}>
          <IconLogs size={13} /> Logs
        </button>
        <button className="btn" onClick={() => onModal('playground')}>
          <IconPlay size={13} /> Playground
        </button>
        <button className="btn" onClick={() => onModal('panel')}>
          <IconPanel size={13} /> Panel
        </button>
        <button className="btn" onClick={() => onModal('group')}>
          <IconUsers size={13} /> Ruang Grup
        </button>
        <button className="btn" onClick={() => onModal('arena')} title="Duel 2 model + leaderboard Elo lokal">
          Arena
        </button>
        <button className="btn ghost" onClick={() => onModal('settings')} title="Pengaturan" aria-label="Pengaturan">
          <IconGear size={14} />
        </button>
      </div>
    </header>
  )
}
