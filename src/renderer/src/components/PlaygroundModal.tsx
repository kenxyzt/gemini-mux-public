import { useEffect, useRef, useState } from 'react'
import { DEFAULT_MODEL, MODELS } from '../../../shared/models'
import type { AppState, PlayResult } from '../../../shared/types'
import { errMsg, uid, type ToastKind } from '../lib'
import { IconSend } from './icons'
import { ImagePicker } from './ImagePicker'
import { Modal } from './Modal'

interface Props {
  state: AppState
  onClose: () => void
  toast: (text: string, kind?: ToastKind) => void
}

export function PlaygroundModal({ state, onClose, toast }: Props): React.JSX.Element {
  const [model, setModel] = useState(DEFAULT_MODEL)
  const [accountId, setAccountId] = useState('auto')
  const [input, setInput] = useState('')
  const [images, setImages] = useState<string[]>([])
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
    try {
      const content = images.length
        ? [{ type: 'text', text: input || 'Lihat gambar ini.' }, ...images.map((url) => ({ type: 'image_url', image_url: { url } }))]
        : input
      const r = await window.geminimux.playground({
        requestId,
        model,
        accountId: accountId === 'auto' ? null : accountId,
        messages: [{ role: 'user', content }]
      })
      setResult(r)
    } catch (e) {
      toast(errMsg(e), 'err')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Playground" subtitle="Tes cepat lewat engine lokal (streaming, tanpa API key)" onClose={onClose} width={720}>
      <div className="row">
        <label className="field grow">
          <span>Model</span>
          <select value={model} onChange={(e) => setModel(e.target.value)}>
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
        {result && (
          <button
            className="btn"
            onClick={() => {
              setResult(null)
              setInput('')
              setImages([])
              setLive('')
            }}
          >
            Bersihkan
          </button>
        )}
      </div>

      {result &&
        (() => {
          const cancelled = !result.ok && result.error === 'dibatalkan'
          const bodyText = result.ok ? result.text || '(jawaban kosong)' : result.text || result.error || 'error'
          return (
            <>
              <div className="result-head">
                <span className={result.ok ? 'badge-ok' : cancelled ? 'badge-warn' : 'badge-err'}>
                  {result.ok ? 'OK' : cancelled ? 'Dihentikan' : 'Gagal'}
                </span>
                {result.label && (
                  <span>
                    {result.label} · {result.ms} ms
                  </span>
                )}
              </div>
              <div className="answer-card" style={{ marginTop: 8 }}>
                <div className={`answer-text ${result.ok || (cancelled && result.text) ? '' : 'err'}`}>{bodyText}</div>
              </div>
            </>
          )
        })()}

      {!result && (busy || live) && (
        <>
          <div className="result-head">
            <span className="badge-ok">Streaming</span>
            <span>{busy ? 'menjawab…' : 'selesai'}</span>
          </div>
          <div className="answer-card" style={{ marginTop: 8 }}>
            <div className="answer-text">
              {live}
              {busy ? <span className="caret">▍</span> : null}
            </div>
          </div>
        </>
      )}
    </Modal>
  )
}
