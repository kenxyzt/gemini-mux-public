import type { AppState } from '../../../shared/types'
import { tierLabel } from '../../../shared/models'
import { errMsg, type ToastKind } from '../lib'
import { IconCopy, IconPlus, IconSpark, IconTrash } from './icons'

interface Props {
  state: AppState
  onSelect: (id: string) => void
  onAdd: () => void
  toast: (text: string, kind?: ToastKind) => void
}

export function Sidebar({ state, onSelect, onAdd, toast }: Props) {
  const { accounts, activeAccountId, gateway, apiKeys } = state
  const logged = accounts.filter((a) => a.loggedIn).length

  const copyUrl = async () => {
    await window.geminimux.copyText(gateway.baseUrl)
    toast('Base URL disalin', 'ok')
  }
  const copyKey = async () => {
    const k = apiKeys[0]
    if (!k) {
      toast('Belum ada API key — buat di Pengaturan')
      return
    }
    const ok = await window.geminimux.copyKey(k.id)
    toast(ok ? `Kunci "${k.label}" disalin` : 'Gagal menyalin kunci', ok ? 'ok' : 'err')
  }
  const toggleApi = async (id: string, allowApi: boolean) => {
    try {
      await window.geminimux.updateAccount(id, { allowApi: !allowApi })
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }
  const remove = async (a: { id: string; label: string }) => {
    if (!confirm(`Hapus akun "${a.label}"? Sesi login-nya ikut kehapus.`)) return
    try {
      await window.geminimux.deleteAccount(a.id)
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark">
          <IconSpark size={17} />
        </div>
        <div>
          <div className="brand-name">GeminiMux</div>
          <div className="brand-ver">v{state.version}</div>
        </div>
      </div>

      <div className="side-label">
        <span>Akun Gemini</span>
        <span className="side-count">
          {accounts.length ? `${logged}/${accounts.length} online` : 'kosong'}
        </span>
      </div>

      <div className="acct-list">
        {accounts.length === 0 && <div className="acct-empty">Belum ada akun. Klik “Tambah Akun” di bawah.</div>}
        {accounts.map((a) => (
          <div
            key={a.id}
            className={`acct-btn ${a.id === activeAccountId ? 'active' : ''}`}
            role="button"
            tabIndex={0}
            onClick={() => onSelect(a.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onSelect(a.id)
            }}
          >
            <span className={`dot ${a.loggedIn ? 'ok' : 'off'}`} title={a.loggedIn ? 'Login' : 'Belum login'} />
            <div className="acct-main">
              <div className="acct-label">
                {a.label}
                {a.tier && a.loggedIn && <span className="tier-pill" title={`Tier kemampuan dari roster engine · ${a.modelCount} model`}>{tierLabel(a.tier)}</span>}
              </div>
              <div className="acct-mail">
                {a.email || (a.loggedIn ? 'login' : 'belum login')}
                {a.loggedIn && a.modelCount > 0 ? ` · ${a.modelCount} model` : ''}
              </div>
            </div>
            <button
              className={`api-pill ${a.allowApi ? 'on' : 'off'}`}
              title={a.allowApi ? 'Dipakai gateway API (klik untuk matikan)' : 'Tidak dipakai gateway (klik untuk pakai)'}
              onClick={(e) => {
                e.stopPropagation()
                void toggleApi(a.id, a.allowApi)
              }}
            >
              API
            </button>
            <button
              className="acct-x"
              title="Hapus akun"
              onClick={(e) => {
                e.stopPropagation()
                void remove(a)
              }}
            >
              <IconTrash size={13} />
            </button>
          </div>
        ))}
      </div>

      <button className="add-btn" onClick={onAdd}>
        <IconPlus size={14} /> Tambah Akun
      </button>

      <div className="gw-card">
        <div className="gw-line">
          <span className={`dot ${gateway.running ? 'ok' : 'off'}`} />
          <b>Gateway</b>
          <span className="gw-state">{gateway.running ? 'aktif' : 'mati'}</span>
        </div>
        <div className="gw-url">{gateway.baseUrl}</div>
        {gateway.error && <div className="gw-err">{gateway.error}</div>}
        <div className="gw-actions">
          <button className="mini-btn" onClick={() => void copyUrl()}>
            <IconCopy size={12} /> URL
          </button>
          <button className="mini-btn" onClick={() => void copyKey()}>
            <IconCopy size={12} /> API key
          </button>
        </div>
      </div>
    </aside>
  )
}

export type { AppState }
