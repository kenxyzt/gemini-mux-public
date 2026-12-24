import { useState } from 'react'
import { errMsg, type ToastKind } from '../lib'
import { Modal } from './Modal'

interface Props {
  onClose: () => void
  onCreated: (id: string) => void
  toast: (text: string, kind?: ToastKind) => void
}

export function AddAccountModal({ onClose, onCreated, toast }: Props) {
  const [tab, setTab] = useState<'login' | 'cookie'>('login')
  const [label, setLabel] = useState('')
  const [cookieJson, setCookieJson] = useState('')
  const [busy, setBusy] = useState(false)

  const createLogin = async () => {
    try {
      setBusy(true)
      const info = await window.geminimux.createAccount({ label })
      toast('Akun dibuat — login Google di jendela akunnya')
      onCreated(info.id)
    } catch (e) {
      toast(errMsg(e), 'err')
    } finally {
      setBusy(false)
    }
  }

  const importCookie = async () => {
    if (!cookieJson.trim()) {
      toast('Tempel dulu cookie JSON-nya', 'err')
      return
    }
    try {
      setBusy(true)
      const info = await window.geminimux.importAccount({ label, cookieJson })
      if (info.loggedIn) {
        toast(`Akun siap: ${info.email || info.label}`, 'ok')
        onCreated(info.id)
      } else {
        toast('Cookie keimport tapi belum kebaca login — coba export ulang dari browser', 'err')
      }
    } catch (e) {
      toast(errMsg(e), 'err')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title="Tambah Akun Gemini"
      subtitle="Satu jendela terisolasi per akun — login sekali, cookie-nya diurus app."
      onClose={onClose}
      width={540}
    >
      <div className="tabs">
        <button className={`tab ${tab === 'login' ? 'active' : ''}`} onClick={() => setTab('login')}>
          Login di jendela
        </button>
        <button className={`tab ${tab === 'cookie' ? 'active' : ''}`} onClick={() => setTab('cookie')}>
          Import cookie JSON
        </button>
      </div>

      <label className="field">
        <span>Nama akun (bebas)</span>
        <input type="text" value={label} placeholder="mis. Akun 1 — Pro" onChange={(e) => setLabel(e.target.value)} />
      </label>

      {tab === 'login' ? (
        <>
          <p className="hint">
            Setelah klik tombol di bawah, jendela Gemini kebuka untuk akun ini. Login Google seperti biasa di situ —
            email kebaca otomatis dan engine API-nya nyala sendiri.
          </p>
          <div className="btn-row">
            <button className="btn primary" disabled={busy} onClick={() => void createLogin()}>
              {busy ? 'Membuat…' : 'Buat akun & buka jendela login'}
            </button>
          </div>
        </>
      ) : (
        <>
          <label className="field">
            <span>Cookie JSON (format Cookie-Editor / cookie.json)</span>
            <textarea
              value={cookieJson}
              placeholder='[{"domain":".google.com","name":"SID","value":"…"}]'
              onChange={(e) => setCookieJson(e.target.value)}
            />
          </label>
          <p className="hint">
            Export dari browser yang sudah login (Cookie-Editor → Export → JSON) atau tempel isi <code>cookie.json</code>{' '}
            lama. Yang wajib ikut: cookie host <code>gemini.google.com</code> (OSID / __Secure-OSID).
          </p>
          <div className="btn-row">
            <button className="btn primary" disabled={busy} onClick={() => void importCookie()}>
              {busy ? 'Mengimport…' : 'Import cookie'}
            </button>
          </div>
        </>
      )}
    </Modal>
  )
}
