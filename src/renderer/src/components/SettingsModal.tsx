import { useState } from 'react'
import type { AppState } from '../../../shared/types'
import { errMsg, type ToastKind } from '../lib'
import { IconCopy, IconTrash } from './icons'
import { Modal } from './Modal'

interface Props {
  state: AppState
  onClose: () => void
  toast: (text: string, kind?: ToastKind) => void
}

export function SettingsModal({ state, onClose, toast }: Props) {
  const [port, setPort] = useState(String(state.settings.gatewayPort))
  const [kLabel, setKLabel] = useState('')
  const [kHour, setKHour] = useState('0')
  const [kDay, setKDay] = useState('0')
  const [newKey, setNewKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [pass, setPass] = useState('')

  const exportVault = async () => {
    if (pass.length < 4) {
      toast('Passphrase minimal 4 karakter', 'err')
      return
    }
    try {
      const p = await window.geminimux.exportVault(pass)
      if (p) toast('Vault diexport: ' + p, 'ok')
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  const importVault = async () => {
    if (!pass) {
      toast('Isi passphrase dulu', 'err')
      return
    }
    try {
      const r = await window.geminimux.importVault(pass)
      if (r) toast(`Vault diimport — +${r.keysAdded} key, +${r.accountsAdded} akun`, 'ok')
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  const savePort = async () => {
    const n = Number(port)
    if (!Number.isInteger(n) || n < 1024 || n > 65535) {
      toast('Port harus 1024–65535', 'err')
      return
    }
    try {
      await window.geminimux.updateSettings({ gatewayPort: n })
      toast('Port gateway disimpan & server di-restart', 'ok')
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  const toggleAuto = async (v: boolean) => {
    try {
      await window.geminimux.updateSettings({ autoStart: v })
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  const toggleTemp = async (v: boolean) => {
    try {
      await window.geminimux.updateSettings({ temporaryChats: v })
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  const copyKey = async (id: string) => {
    const ok = await window.geminimux.copyKey(id)
    toast(ok ? 'Kunci disalin' : 'Gagal menyalin kunci', ok ? 'ok' : 'err')
  }

  const delKey = async (id: string, label: string) => {
    if (!confirm(`Hapus API key "${label}"?`)) return
    try {
      await window.geminimux.deleteKey(id)
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  const createKey = async () => {
    setBusy(true)
    try {
      const r = await window.geminimux.createKey({
        label: kLabel,
        hourlyLimit: Number(kHour) || 0,
        dailyLimit: Number(kDay) || 0
      })
      setNewKey(r.key)
      setKLabel('')
      setKHour('0')
      setKDay('0')
      toast('Kunci dibuat — salin sekarang', 'ok')
    } catch (e) {
      toast(errMsg(e), 'err')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Pengaturan" subtitle="Gateway, API key, autostart, data." onClose={onClose} width={600}>
      <div className="sec-title">Gateway</div>
      <div className="kv">
        <span className="k">Status</span>
        <span className="v">{state.gateway.running ? '● aktif' : '○ mati'}</span>
      </div>
      <div className="kv">
        <span className="k">Base URL</span>
        <span className="v">{state.gateway.baseUrl}</span>
      </div>
      {state.gateway.error && (
        <div className="kv">
          <span className="k">Error</span>
          <span className="v" style={{ color: 'var(--red)' }}>
            {state.gateway.error}
          </span>
        </div>
      )}
      <div className="row" style={{ marginTop: 8 }}>
        <label className="field grow">
          <span>Port gateway (1024–65535)</span>
          <input type="number" value={port} onChange={(e) => setPort(e.target.value)} />
        </label>
        <button className="btn" onClick={() => void savePort()}>
          Simpan & restart
        </button>
      </div>

      <div className="sec-title">Aplikasi</div>
      <label className="check-row" style={{ paddingLeft: 0 }}>
        <input type="checkbox" checked={state.settings.autoStart} onChange={(e) => void toggleAuto(e.target.checked)} />
        <span>Jalan otomatis waktu login Windows (autostart)</span>
      </label>
      <label className="check-row" style={{ paddingLeft: 0 }}>
        <input type="checkbox" checked={state.settings.temporaryChats} onChange={(e) => void toggleTemp(e.target.checked)} />
        <span>Temporary chat (chat API gak masuk riwayat Gemini web; engine di-restart)</span>
      </label>
      <div className="kv" style={{ marginTop: 4 }}>
        <span className="k">Folder data</span>
        <span className="v">{state.dataDir}</span>
      </div>
      <div className="btn-row">
        <button className="btn" onClick={() => void window.geminimux.openDataDir()}>
          Buka folder data
        </button>
      </div>

      <div className="sec-title">API key gateway</div>
      {state.apiKeys.length === 0 && <div className="hint">Belum ada API key. Bikin di bawah biar bot/client bisa akses gateway.</div>}
      {state.apiKeys.map((k) => (
        <div className="key-row" key={k.id}>
          <div className="key-main">
            <div className="key-label">{k.label}</div>
            <div className="key-meta">
              {k.prefix}… · {k.requests} req · {k.hourlyLimit || '∞'}/jam · {k.dailyLimit || '∞'}/hari
            </div>
          </div>
          <button className="btn sm" title="Salin kunci" onClick={() => void copyKey(k.id)}>
            <IconCopy size={12} />
          </button>
          <button className="btn sm" title="Hapus kunci" onClick={() => void delKey(k.id, k.label)}>
            <IconTrash size={12} />
          </button>
        </div>
      ))}

      <div className="row" style={{ marginTop: 10 }}>
        <label className="field grow">
          <span>Label kunci</span>
          <input type="text" value={kLabel} placeholder="mis. bot-hama" onChange={(e) => setKLabel(e.target.value)} />
        </label>
        <label className="field num">
          <span>Limit /jam</span>
          <input type="number" value={kHour} onChange={(e) => setKHour(e.target.value)} />
        </label>
        <label className="field num">
          <span>Limit /hari</span>
          <input type="number" value={kDay} onChange={(e) => setKDay(e.target.value)} />
        </label>
      </div>
      <div className="btn-row">
        <button className="btn primary" disabled={busy} onClick={() => void createKey()}>
          {busy ? 'Membuat…' : 'Buat kunci baru'}
        </button>
        <span className="hint" style={{ marginTop: 0 }}>
          0 = tanpa batas
        </span>
      </div>

      {newKey && (
        <div className="key-box">
          <div className="key-meta">Kunci baru (cuma ditampilin sekali — salin sekarang):</div>
          <div className="keyval">{newKey}</div>
          <div className="btn-row">
            <button
              className="btn sm"
              onClick={() => {
                void window.geminimux.copyText(newKey)
                toast('Kunci disalin', 'ok')
              }}
            >
              <IconCopy size={12} /> Salin
            </button>
          </div>
        </div>
      )}

      <div className="sec-title">Vault (backup / pindah PC)</div>
      <div className="hint" style={{ marginTop: 0 }}>
        File export dienkripsi passphrase (AES-256-GCM): settings + API key + daftar akun. Sesi login/cookie{' '}
        <b>gak</b> ikut — akun hasil import perlu login ulang di jendelanya.
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <label className="field grow">
          <span>Passphrase vault</span>
          <input
            type="password"
            value={pass}
            placeholder="min. 4 karakter"
            autoComplete="new-password"
            onChange={(e) => setPass(e.target.value)}
          />
        </label>
        <button className="btn" disabled={pass.length < 4} onClick={() => void exportVault()}>
          Export…
        </button>
        <button className="btn" disabled={!pass} onClick={() => void importVault()}>
          Import…
        </button>
      </div>

      <div className="sec-title">Tentang</div>
      <div className="kv">
        <span className="k">Versi</span>
        <span className="v">GeminiMux v{state.version}</span>
      </div>
      <div className="kv">
        <span className="k">Engine</span>
        <span className="v">gemini-web2api (Go, sidecar per akun)</span>
      </div>
    </Modal>
  )
}
