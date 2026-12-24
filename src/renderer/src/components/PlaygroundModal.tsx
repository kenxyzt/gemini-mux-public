import { useEffect, useRef, useState } from 'react'
import { MODELS } from '../../../shared/models'
import type { AppState, PlayResult } from '../../../shared/types'
import { errMsg, uid, type ToastKind } from '../lib'
import { Markdown } from '../markdown'
import { IconSend } from './icons'
import { ImagePicker } from './ImagePicker'
import { Modal } from './Modal'

interface Turn {
  role: 'user' | 'assistant'
  content: string
}

const HISTORY_KEY = 'gm.playground.turns.v1'
const PROMPTS_KEY = 'gm.playground.prompts.v1'

function loadTurns(): Turn[] {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]')
    if (!Array.isArray(raw)) return []
    return raw
      .filter((t: any) => t && (t.role === 'user' || t.role === 'assistant') && typeof t.content === 'string')
      .slice(-40) as Turn[]
  } catch {
    return []
  }
}

function loadPrompts(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PROMPTS_KEY) || '[]')
    return Array.isArray(raw) ? raw.filter((x: any) => typeof x === 'string' && x.trim()).slice(0, 12) : []
  } catch {
    return []
  }
}

interface Props {
  state: AppState
  onClose: () => void
  toast: (text: string, kind?: ToastKind) => void
}

export function PlaygroundModal({ state, onClose, toast }: Props): React.JSX.Element {
  const models = state.models && state.models.length ? state.models : MODELS
  const [model, setModel] = useState('')
  const [accountId, setAccountId] = useState('auto')
  const [system, setSystem] = useState('')
  const [input, setInput] = useState('')
  const [images, setImages] = useState<string[]>([])
  const [turns, setTurns] = useState<Turn[]>(loadTurns)
  const [prompts, setPrompts] = useState<string[]>(loadPrompts)
  const [busy, setBusy] = useState(false)
  const [live, setLive] = useState('')
  const [result, setResult] = useState<PlayResult | null>(null)
  const reqRef = useRef('')

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(turns.slice(-40)))
    } catch {
      /* storage penuh -> abaikan */
    }
  }, [turns])

  useEffect(() => {
    try {
      localStorage.setItem(PROMPTS_KEY, JSON.stringify(prompts))
    } catch {
      /* ignore */
    }
  }, [prompts])

  useEffect(() => {
    return window.geminimux.onPlayEvent((ev) => {
      if (ev.requestId === reqRef.current && ev.type === 'delta') setLive((t) => t + ev.text)
    })
  }, [])

  const savePrompt = (): void => {
    const p = input.trim()
    if (!p) return
    if (prompts.includes(p)) {
      toast('Prompt itu udah ada di library')
      return
    }
    setPrompts((cur) => [p, ...cur].slice(0, 12))
    toast('Prompt disimpan', 'ok')
  }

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

  const cancel = (): void => {
    void window.geminimux.cancelRun(reqRef.current)
  }

  const cancelled = !!result && !result.ok && result.error === 'dibatalkan'
  const statusLabel = result ? (result.ok ? 'OK' : cancelled ? 'Dihentikan' : 'Gagal') : ''
  const statusClass = result ? (result.ok ? 'badge-ok' : cancelled ? 'badge-warn' : 'badge-err') : ''

  return (
    <Modal
      title="Playground"
      subtitle="Multi-turn lewat engine lokal (streaming, tanpa API key). Riwayat & prompt tersimpan di perangkat ini."
      onClose={onClose}
      width={760}
    >
      <div className="row">
        <label className="field grow">
          <span>Model</span>
          <select value={model} onChange={(e) => setModel(e.target.value)} title="Daftar model dari roster akun">
            <option value="">Auto (default akun)</option>
            {models.map((m) => (
              <option key={m.id} value={m.id} title={m.description}>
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
              {t.role === 'assistant' ? (
                <div className="chat-text md-host">
                  <Markdown text={t.content} />
                </div>
              ) : (
                <div className="chat-text">{t.content}</div>
              )}
            </div>
          ))}
        </div>
      )}

      {busy && (
        <div className="chat-log">
          <div className="chat-row assistant">
            <span className="chat-who">GEMINI</span>
            <div className="chat-text md-host">
              <Markdown text={live} />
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

      {prompts.length > 0 && (
        <div className="prompt-row" aria-label="Prompt library">
          {prompts.map((p, i) => (
            <span className="prompt-chip" key={i}>
              <button className="prompt-use" title={p} onClick={() => setInput(p)}>
                {p.length > 36 ? p.slice(0, 36) + '…' : p}
              </button>
              <button className="prompt-x" title="Hapus prompt" onClick={() => setPrompts((cur) => cur.filter((_, j) => j !== i))}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      <label className="field">
        <span>Pesan</span>
        <textarea
          value={input}
          placeholder="Tanya apa aja… (Ctrl+Enter buat kirim)"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault()
              void run()
            }
          }}
        />
      </label>

      <ImagePicker images={images} onChange={setImages} max={4} />

      <div className="btn-row">
        <button className="btn primary" disabled={busy || (!input.trim() && !images.length)} onClick={() => void run()}>
          <IconSend size={13} /> {busy ? 'Menjawab…' : 'Kirim'}
        </button>
        {busy && (
          <button className="btn" onClick={cancel} title="Hentikan jawaban yang lagi jalan">
            Hentikan
          </button>
        )}
        {(turns.length > 0 || input || images.length > 0 || result) && (
          <button className="btn" onClick={clear}>
            Bersihkan
          </button>
        )}
        <button className="btn" disabled={!input.trim() || prompts.includes(input.trim())} onClick={savePrompt} title="Simpan pesan ini ke prompt library">
          ＋ Prompt
        </button>
        {turns.length > 0 && (
          <span className="hint" style={{ marginTop: 0 }}>
            {Math.ceil(turns.length / 2)} giliran
          </span>
        )}
      </div>
    </Modal>
  )
}
