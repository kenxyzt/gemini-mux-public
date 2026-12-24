import { useEffect, useRef, useState } from 'react'
import { MODELS } from '../../../shared/models'
import type { AppState, PlayResult } from '../../../shared/types'
import { errMsg, uid, type ToastKind } from '../lib'
import { IconSend } from './icons'
import { ImagePicker } from './ImagePicker'
import { Modal } from './Modal'

interface Turn {
  role: 'user' | 'assistant'
  content: string
}

interface Props {
  state: AppState
  onClose: () => void
  toast: (text: string, kind?: ToastKind) => void
}

export function PlaygroundModal({ state, onClose, toast }: Props): React.JSX.Element {
  const [model, setModel] = useState('')
  const [accountId, setAccountId] = useState('auto')
  const [system, setSystem] = useState('')
  const [input, setInput] = useState('')
  const [images, setImages] = useState<string[]>([])
  const [turns, setTurns] = useState<Turn[]>([])
  const [busy, setBusy] = useState(false)
  const [live, setLive] = useState('')
  const [result, setResult] = useState<PlayResult | null>(null)
  const reqRef = useRef('')

  useEffect(() => {
    return window.geminimux.onPlayEvent((ev) => {
      if (ev.requestId === reqRef.current && ev.type === 'delta') setLive((t) => t + ev.text)
    })
  }, [])

  const run = async (): Promise<void> => {
    if ((!input.trim() && !images.length) || busy) return
    const requestId = uid()
    reqRef.current = requestId
    setBusy(true)
    setResult(null)
    setLive('')
    const userText = input.trim() || 'Lihat gambar ini.'
    try {
      const content: unknown = images.length
        ? [{ type: 'text', text: userText }, ...images.map((url) => ({ type: 'image_url', image_url: { url } }))]
        : input
      const messages: { role: string; content: unknown }[] = []
      if (system.trim()) messages.push({ role: 'system', content: system.trim() })
      for (const t of turns) messages.push({ role: t.role, content: t.content })
      messages.push({ role: 'user', content })
      const r = await window.geminimux.playground({
        requestId,
        model: model || undefined,
        accountId: accountId === 'auto' ? null : accountId,
        messages
      })
      setResult(r)
      const cancelled = !r.ok && r.error === 'dibatalkan'
      if (r.ok || (cancelled && r.text)) {
        setTurns((cur) => [...cur, { role: 'user', content: userText }, { role: 'assistant', content: r.text || '(kosong)' }])
        setInput('')
        setImages([])
      }
    } catch (e) {
      toast(errMsg(e), 'err')
    } finally {
      setBusy(false)
    }
  }

  const clear = (): void => {
    setTurns([])
    setInput('')
    setImages([])
    setLive('')
    setResult(null)
  }

  const cancelled = !!result && !result.ok && result.error === 'dibatalkan'
  const statusLabel = result ? (result.ok ? 'OK' : cancelled ? 'Dihentikan' : 'Gagal') : ''
  const statusClass = result ? (result.ok ? 'badge-ok' : cancelled ? 'badge-warn' : 'badge-err') : ''

  return (
    <Modal
      title="Playground"
      subtitle="Multi-turn lewat engine lokal (streaming, tanpa API key). Pilih model Auto = default akun."
      onClose={onClose}
      width={720}
    >
      <div className="row">
        <label className="field grow">
          <span>Model</span>
          <select value={model} onChange={(e) => setModel(e.target.value)}>
            <option value="">Auto (default akun)</option>
            {MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} · {m.tier}
              </option>
            ))}
          </select>
        </label>
        <label className="field grow">
          <span>Akun</span>
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="auto">Auto (rotasi pool)</option>
            {state.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
                {a.email ? ` — ${a.email}` : ''}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="field">
        <span>System prompt (opsional)</span>
        <input type="text" value={system} placeholder="mis. Jawab singkat dalam bahasa Indonesia." onChange={(e) => setSystem(e.target.value)} />
      </label>

      {turns.length > 0 && (
        <div className="chat-log">
          {turns.map((t, i) => (
            <div key={i} className={`chat-row ${t.role}`}>
              <span className="chat-who">{t.role === 'user' ? 'LU' : 'GEMINI'}</span>
              <div className="chat-text">{t.content}</div>
            </div>
          ))}
        </div>
      )}

      {busy && (
        <div className="chat-log">
          <div className="chat-row assistant">
            <span className="chat-who">GEMINI</span>
            <div className="chat-text">
              {live}
              <span className="caret">▍</span>
            </div>
          </div>
        </div>
      )}

      {result && (
        <div className="result-head">
          <span className={statusClass}>{statusLabel}</span>
          {result.label && (
            <span>
              {result.label} · {result.ms} ms
            </span>
          )}
          {!result.ok && result.error && result.error !== 'dibatalkan' && <span className="badge-err">{result.error}</span>}
        </div>
      )}

      <label className="field">
        <span>Pesan</span>
        <textarea value={input} placeholder="Tanya apa aja…" onChange={(e) => setInput(e.target.value)} />
      </label>

      <ImagePicker images={images} onChange={setImages} max={4} />

      <div className="btn-row">
        <button className="btn primary" disabled={busy || (!input.trim() && !images.length)} onClick={() => void run()}>
          <IconSend size={13} /> {busy ? 'Menjawab…' : 'Kirim'}
        </button>
        {busy && (
          <button className="btn" onClick={() => void window.geminimux.cancelRun(reqRef.current)} title="Hentikan jawaban yang lagi jalan">
            Hentikan
          </button>
        )}
        {(turns.length > 0 || input || images.length > 0 || result) && (
          <button className="btn" onClick={clear}>
            Bersihkan
          </button>
        )}
        {turns.length > 0 && (
          <span className="hint" style={{ marginTop: 0 }}>
            {turns.length / 2} giliran
          </span>
        )}
      </div>
    </Modal>
  )
}
