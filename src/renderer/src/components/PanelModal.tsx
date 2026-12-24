import { useEffect, useRef, useState } from 'react'
import { DEFAULT_MODEL, MODELS } from '../../../shared/models'
import type { AppState, PanelAnswer, PanelResult } from '../../../shared/types'
import { errMsg, uid, type ToastKind } from '../lib'
import { ImagePicker } from './ImagePicker'
import { Markdown } from '../markdown'
import { Modal } from './Modal'

interface Props {
  state: AppState
  onClose: () => void
  toast: (text: string, kind?: ToastKind) => void
}

export function PanelModal({ state, onClose, toast }: Props): React.JSX.Element {
  const models = state.models && state.models.length ? state.models : MODELS
  const eligible = state.accounts.filter((a) => a.loggedIn && a.allowApi)
  const [prompt, setPrompt] = useState('')
  const [images, setImages] = useState<string[]>([])
  const [model, setModel] = useState(DEFAULT_MODEL)
  const [sel, setSel] = useState<string[]>(() => eligible.slice(0, 4).map((a) => a.id))
  const [judge, setJudge] = useState(true)
  const [busy, setBusy] = useState(false)
  const [res, setRes] = useState<PanelResult | null>(null)
  const [live, setLive] = useState<PanelAnswer[]>([])
  const [liveJudge, setLiveJudge] = useState<PanelAnswer | null>(null)
  const reqRef = useRef('')

  useEffect(() => {
    return window.geminimux.onPanelEvent((ev) => {
      if (ev.requestId !== reqRef.current) return
      if (ev.type === 'answer') {
        setLive((cur) => [...cur.filter((x) => x.accountId !== ev.answer.accountId), ev.answer])
      } else {
        setLiveJudge(ev.judge)
      }
    })
  }, [])

  const toggle = (id: string): void => {
    setSel((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : cur.length >= 4 ? cur : [...cur, id]))
  }

  const run = async (): Promise<void> => {
    if (!prompt.trim() && !images.length) {
      toast('Isi prompt dulu', 'err')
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
    setLiveJudge(null)
    try {
      const r = await window.geminimux.panelRun({ requestId, model, prompt, images, accountIds: sel, judge })
      setRes(r)
    } catch (e) {
      toast(errMsg(e), 'err')
    } finally {
      setBusy(false)
    }
  }

  const answers = res ? res.answers : live
  const judgeShow: PanelAnswer | undefined = res ? res.judge : liveJudge ?? undefined
  const showResult = !!res || live.length > 0 || (busy && (live.length > 0 || liveJudge !== null))

  return (
    <Modal
      title="Panel"
      subtitle="Best-of-N: satu prompt dikirim ke beberapa akun, lalu dinilai juri."
      onClose={onClose}
      width={760}
    >
      <label className="field">
        <span>Prompt</span>
        <textarea value={prompt} placeholder="Tulis pertanyaan / tugas…" onChange={(e) => setPrompt(e.target.value)} />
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
        <div className="field">
          <span>Peserta (maks 4 · dipilih {sel.length})</span>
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
        <input type="checkbox" checked={judge} onChange={(e) => setJudge(e.target.checked)} />
        <span>Pakai juri (1 request tambahan — akun pertama yang jawab OK jadi juri)</span>
      </label>

      <div className="btn-row">
        <button className="btn primary" disabled={busy || (!prompt.trim() && !images.length) || !sel.length} onClick={() => void run()}>
          {busy ? 'Menunggu jawaban…' : 'Jalankan Panel'}
        </button>
        {busy && (
          <button className="btn" onClick={() => void window.geminimux.cancelRun(reqRef.current)} title="Hentikan panel yang lagi jalan">
            Hentikan
          </button>
        )}
      </div>

      {busy && (
        <div className="busy-note">
          <span className="spinner" /> {live.length}/{sel.length} akun sudah jawab…
        </div>
      )}

      {showResult && (
        <>
          <div className="result-head">
            <span className={res ? 'badge-ok' : 'badge-ok'}>{res ? 'Panel selesai' : busy ? 'Mengumpulkan jawaban…' : 'Hasil'}</span>
            <span>
              {answers.length} akun{res ? ` · ${res.ms} ms` : ''}
            </span>
          </div>
          <div className="answer-grid">
            {answers.map((a) => (
              <div key={a.accountId} className={`answer-card ${a.ok ? '' : 'bad'}`}>
                <div className="answer-head">
                  <span>{a.label}</span>
                  <span>{a.ms} ms</span>
                </div>
                <div className={`answer-text md-host ${a.ok ? '' : 'err'}`}>
                  {a.ok ? <Markdown text={a.text || '(kosong)'} /> : a.error || 'gagal'}
                </div>
              </div>
            ))}
          </div>
          {judgeShow && (
            <div className="judge-card">
              <div className="judge-head">
                JURI · {judgeShow.label}
                {judgeShow.ok ? '' : ' (gagal)'}
              </div>
              <div className={`answer-text md-host ${judgeShow.ok ? '' : 'err'}`}>
                {judgeShow.ok ? <Markdown text={judgeShow.text} /> : judgeShow.error}
              </div>
            </div>
          )}
          {!res && busy && judge ? (
            <div className="busy-note">
              <span className="spinner" /> Menunggu juri…
            </div>
          ) : null}
        </>
      )}
    </Modal>
  )
}
