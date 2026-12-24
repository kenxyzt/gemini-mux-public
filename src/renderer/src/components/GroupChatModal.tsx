import { useEffect, useRef, useState } from 'react'
import { DEFAULT_MODEL, MODELS } from '../../../shared/models'
import type { AppState, GroupResult, GroupTurn, PanelAnswer } from '../../../shared/types'
import { errMsg, uid, type ToastKind } from '../lib'
import { ImagePicker } from './ImagePicker'
import { Markdown } from '../markdown'
import { Modal } from './Modal'

interface Props {
  state: AppState
  onClose: () => void
  toast: (text: string, kind?: ToastKind) => void
}

export function GroupChatModal({ state, onClose, toast }: Props): React.JSX.Element {
  const models = state.models && state.models.length ? state.models : MODELS
  const eligible = state.accounts.filter((a) => a.loggedIn && a.allowApi)
  const [topic, setTopic] = useState('')
  const [images, setImages] = useState<string[]>([])
  const [model, setModel] = useState(DEFAULT_MODEL)
  const [sel, setSel] = useState<string[]>(() => eligible.slice(0, 4).map((a) => a.id))
  const [rounds, setRounds] = useState(2)
  const [summarize, setSummarize] = useState(true)
  const [busy, setBusy] = useState(false)
  const [res, setRes] = useState<GroupResult | null>(null)
  const [live, setLive] = useState<GroupTurn[]>([])
  const [liveFinal, setLiveFinal] = useState<PanelAnswer | null>(null)
  const reqRef = useRef('')

  useEffect(() => {
    return window.geminimux.onGroupEvent((ev) => {
      if (ev.requestId !== reqRef.current) return
      if (ev.type === 'turn') setLive((cur) => [...cur, ev.turn])
      else setLiveFinal(ev.final)
    })
  }, [])

  const toggle = (id: string): void => {
    setSel((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : cur.length >= 6 ? cur : [...cur, id]))
  }

  const run = async (): Promise<void> => {
    if (!topic.trim()) {
      toast('Isi topik dulu', 'err')
      return
    }
    if (!sel.length) {
      toast('Pilih minimal 1 akun', 'err')
      return
    }
    const requestId = uid()
    reqRef.current = requestId
    setBusy(true)
    setRes(null)
    setLive([])
    setLiveFinal(null)
    try {
      const r = await window.geminimux.groupRun({ requestId, model, topic, accountIds: sel, rounds, summarize, images })
      setRes(r)
    } catch (e) {
      toast(errMsg(e), 'err')
    } finally {
      setBusy(false)
    }
  }

  const turns = res ? res.turns : live
  const finalShow = res ? res.final : liveFinal

  return (
    <Modal
      title="Ruang Grup"
      subtitle="Beberapa akun ngobrol bergiliran soal satu topik, lalu dirangkum."
      onClose={onClose}
      width={760}
    >
      <label className="field">
        <span>Topik</span>
        <textarea value={topic} placeholder="mis. Enaknya belajar framework apa dulu buat pemula web?" onChange={(e) => setTopic(e.target.value)} />
      </label>

      <ImagePicker images={images} onChange={setImages} max={4} />

      <div className="row">
        <label className="field grow">
          <span>Model</span>
          <select value={model} onChange={(e) => setModel(e.target.value)}>
            {models.map((m) => (
              <option key={m.id} value={m.id} title={m.description}>
                {m.label} · {m.tier}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Ronde</span>
          <select value={rounds} onChange={(e) => setRounds(Number(e.target.value))}>
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <div className="field">
          <span>Peserta (maks 6 · dipilih {sel.length})</span>
          <div className="check-grid">
            {state.accounts.map((a) => {
              const usable = a.loggedIn && a.allowApi
              return (
                <label key={a.id} className={`check-row ${usable ? '' : 'disabled'}`}>
                  <input type="checkbox" disabled={!usable} checked={sel.includes(a.id)} onChange={() => toggle(a.id)} />
                  <span className="cr-label">{a.label}</span>
                  <span className="cr-meta">{usable ? '' : a.loggedIn ? 'API off' : 'belum login'}</span>
                </label>
              )
            })}
            {state.accounts.length === 0 && <span className="hint">Belum ada akun.</span>}
          </div>
        </div>
      </div>

      <label className="check-row" style={{ paddingLeft: 0 }}>
        <input type="checkbox" checked={summarize} onChange={(e) => setSummarize(e.target.checked)} />
        <span>Rangkum kesimpulan di akhir (1 request tambahan)</span>
      </label>

      <div className="btn-row">
        <button className="btn primary" disabled={busy || !topic.trim() || !sel.length} onClick={() => void run()}>
          {busy ? 'Diskusi jalan…' : 'Mulai Diskusi'}
        </button>
        {busy && (
          <button className="btn" onClick={() => void window.geminimux.cancelRun(reqRef.current)} title="Hentikan diskusi yang lagi jalan">
            Hentikan
          </button>
        )}
      </div>

      {busy && (
        <div className="busy-note">
          <span className="spinner" /> {live.length} giliran selesai · {sel.length} akun × {rounds} ronde
        </div>
      )}

      {(res || turns.length > 0 || finalShow) && (
        <>
          <div className="result-head">
            <span className="badge-ok">{res ? 'Diskusi selesai' : busy ? 'Diskusi jalan…' : 'Diskusi'}</span>
            <span>
              {turns.length} giliran{res ? ` · ${res.ms} ms` : ''}
            </span>
          </div>
          {turns.map((t, i) => (
            <div key={i} className={`answer-card ${t.ok ? '' : 'bad'}`} style={{ marginTop: 8 }}>
              <div className="answer-head">
                <span>
                  Ronde {t.round} · {t.label}
                </span>
                <span>{t.ms} ms</span>
              </div>
              <div className={`answer-text md-host ${t.ok ? '' : 'err'}`}>
                {t.ok ? <Markdown text={t.text || '(kosong)'} /> : t.error || 'gagal'}
              </div>
            </div>
          ))}
          {finalShow && (
            <div className="judge-card">
              <div className="judge-head">KESIMPULAN · {finalShow.label}</div>
              <div className={`answer-text md-host ${finalShow.ok ? '' : 'err'}`}>
                {finalShow.ok ? <Markdown text={finalShow.text} /> : finalShow.error}
              </div>
            </div>
          )}
        </>
      )}
    </Modal>
  )
}
