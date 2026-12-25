import { useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_MODEL, MODELS, modelLabel } from '../../../shared/models'
import type { AppState, ArenaAnswer, ArenaResult } from '../../../shared/types'
import { errMsg, uid, type ToastKind } from '../lib'
import { Markdown } from '../markdown'
import { Modal } from './Modal'

interface Props {
  state: AppState
  onClose: () => void
  toast: (text: string, kind?: ToastKind) => void
}

function hhmm(ts: number): string {
  const d = new Date(ts)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

export function ArenaModal({ state, onClose, toast }: Props): React.JSX.Element {
  const modelIds = useMemo(
    () => (state.models && state.models.length ? state.models.map((m) => m.id) : MODELS.map((m) => m.id)),
    [state.models]
  )
  const first = modelIds.includes(DEFAULT_MODEL) ? DEFAULT_MODEL : modelIds[0] || DEFAULT_MODEL
  const second = modelIds.find((m) => m !== first) || 'gemini-helium'
  const [modelA, setModelA] = useState(first)
  const [modelB, setModelB] = useState(second)
  const [judgeModel, setJudgeModel] = useState(first)
  const [useJudge, setUseJudge] = useState(true)
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [live, setLive] = useState<ArenaAnswer[]>([])
  const [res, setRes] = useState<ArenaResult | null>(null)
  const [manualNote, setManualNote] = useState('')
  const reqRef = useRef('')

  useEffect(() => {
    return window.geminimux.onArenaEvent((ev) => {
      if (ev.requestId !== reqRef.current) return
      if (ev.type === 'answer') setLive((cur) => [...cur.filter((x) => x.side !== ev.answer.side), ev.answer])
    })
  }, [])

  const arena = state.arena || { ratings: {}, matches: [] }
  const ratingOf = (id: string): number => arena.ratings[id]?.rating ?? 1500
  const board = useMemo(() => {
    return Object.entries(arena.ratings)
      .map(([id, e]) => ({ id, ...e }))
      .sort((a, b) => b.rating - a.rating)
  }, [arena.ratings])

  const run = async (): Promise<void> => {
    if (!prompt.trim() || busy) return
    if (modelA === modelB) {
      toast('Pilih dua model yang beda buat duel', 'err')
      return
    }
    const requestId = uid()
    reqRef.current = requestId
    setBusy(true)
    setRes(null)
    setLive([])
    setManualNote('')
    try {
      const r = await window.geminimux.arenaRun({
        requestId,
        prompt: prompt.trim(),
        modelA,
        modelB,
        judgeModel,
        judge: useJudge
      })
      setRes(r)
    } catch (e) {
      toast(errMsg(e), 'err')
    } finally {
      setBusy(false)
    }
  }

  const decide = async (winner: 'a' | 'b' | 'draw'): Promise<void> => {
    if (!res) return
    try {
      const ok = await window.geminimux.arenaDecide(res.id, winner)
      if (ok) {
        setManualNote(winner === 'draw' ? 'Diputus manual: seri' : `Diputus manual: ${winner === 'a' ? res.modelA : res.modelB} menang`)
        toast('Elo diupdate', 'ok')
      } else {
        toast('Match ini udah diputus', 'err')
      }
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  const answers = res ? res.answers : live
  const ansA = answers.find((a) => a.side === 'a')
  const ansB = answers.find((a) => a.side === 'b')
  const winnerLabel =
    res && res.winner
      ? res.winner === 'draw'
        ? 'Seri'
        : `${modelLabel(res.winner === 'a' ? res.modelA : res.modelB)} menang`
      : ''

  return (
    <Modal
      title="Arena"
      subtitle="Duel 2 model di prompt yang sama, dinilai juri — Elo lokal buat lihat siapa yang paling cocok buat tugas lu."
      onClose={onClose}
      width={820}
    >
      <label className="field">
        <span>Prompt duel</span>
        <textarea value={prompt} placeholder="Tulis pertanyaan / tugas buat kedua model…" onChange={(e) => setPrompt(e.target.value)} />
      </label>

      <div className="row">
        <label className="field grow">
          <span>Model A · Elo {ratingOf(modelA)}</span>
          <select value={modelA} onChange={(e) => setModelA(e.target.value)}>
            {modelIds.map((id) => (
              <option key={id} value={id}>
                {modelLabel(id)} · Elo {ratingOf(id)}
              </option>
            ))}
          </select>
        </label>
        <label className="field grow">
          <span>Model B · Elo {ratingOf(modelB)}</span>
          <select value={modelB} onChange={(e) => setModelB(e.target.value)}>
            {modelIds.map((id) => (
              <option key={id} value={id}>
                {modelLabel(id)} · Elo {ratingOf(id)}
              </option>
            ))}
          </select>
        </label>
        <label className="field grow">
          <span>Model juri (kalau pakai juri)</span>
          <select value={judgeModel} onChange={(e) => setJudgeModel(e.target.value)}>
            {modelIds.map((id) => (
              <option key={id} value={id}>
                {modelLabel(id)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="check-row" style={{ paddingLeft: 0 }}>
        <input type="checkbox" checked={useJudge} onChange={(e) => setUseJudge(e.target.checked)} />
        <span>Pakai juri (1 request tambahan ke model juri; jarang salah, tapi bisa gw fallback manual kalau gak jelas)</span>
      </label>

      <div className="btn-row">
        <button className="btn primary" disabled={busy || !prompt.trim()} onClick={() => void run()}>
          {busy ? 'Duel jalan…' : 'Mulai Duel'}
        </button>
        {busy && (
          <button className="btn" onClick={() => void window.geminimux.cancelRun(reqRef.current)}>
            Hentikan
          </button>
        )}
        {answers.length > 0 && (
          <span className="hint" style={{ marginTop: 0 }}>
            {answers.length}/2 model jawab
          </span>
        )}
      </div>

      {(ansA || ansB || res) && (
        <div className="arena-cols">
          {(['a', 'b'] as const).map((side) => {
            const ans = side === 'a' ? ansA : ansB
            const m = side === 'a' ? modelA : modelB
            return (
              <div key={side} className={`answer-card ${ans && !ans.ok ? 'bad' : ''}`}>
                <div className="answer-head">
                  <span>
                    {side.toUpperCase()} · {modelLabel(res ? (side === 'a' ? res.modelA : res.modelB) : m)}
                  </span>
                  <span>{ans ? `${ans.ms} ms` : '…'}</span>
                </div>
                <div className={`answer-text md-host ${ans && !ans.ok ? 'err' : ''}`}>
                  {!ans && busy ? <span className="spinner" /> : ans ? ans.ok ? <Markdown text={ans.text || '(kosong)'} /> : ans.error || 'gagal' : ''}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {res?.judge && (
        <div className="judge-card">
          <div className="judge-head">
            JURI · {modelLabel(res.judge.model)} {res.judge.ok ? '' : ' (gagal)'}
          </div>
          <div className={`answer-text md-host ${res.judge.ok ? '' : 'err'}`}>
            {res.judge.ok ? <Markdown text={res.judge.text} /> : res.judge.error}
          </div>
        </div>
      )}

      {res && (
        <div className="result-head">
          <span className={res.winner ? 'badge-ok' : 'badge-warn'}>
            {winnerLabel || 'Pemenang belum diputus'}
          </span>
          <span>
            {res.ms} ms{res.decidedBy ? ` · ${res.decidedBy}` : ''}
          </span>
        </div>
      )}

      {res && !res.winner && (
        <div className="btn-row">
          <span className="hint" style={{ marginTop: 0 }}>Putusin manual:</span>
          <button className="btn sm" onClick={() => void decide('a')}>
            {modelLabel(res.modelA)} menang
          </button>
          <button className="btn sm" onClick={() => void decide('b')}>
            {modelLabel(res.modelB)} menang
          </button>
          <button className="btn sm" onClick={() => void decide('draw')}>
            Seri
          </button>
        </div>
      )}
      {manualNote && <div className="hint">{manualNote}</div>}

      <div className="sec-title">Leaderboard Elo</div>
      {board.length === 0 && <div className="hint">Belum ada duel — mulai satu buat ngisi leaderboard lokal.</div>}
      {board.length > 0 && (
        <div className="arena-lb">
          {board.map((r, i) => (
            <div className="arena-lb-row" key={r.id}>
              <span className="arena-rank">{i + 1}</span>
              <span className="ell">{modelLabel(r.id)}</span>
              <span className="arena-elo">{r.rating}</span>
              <span className="arena-wld">
                {r.wins}W {r.losses}L {r.draws}D
              </span>
            </div>
          ))}
        </div>
      )}

      {arena.matches.length > 0 && (
        <>
          <div className="sec-title">Duel terakhir</div>
          <div className="arena-matches">
            {arena.matches.slice(0, 6).map((m) => (
              <div className="arena-match" key={m.id}>
                <span className="mono-dim">{hhmm(m.ts)}</span>
                <span className="ell">
                  {modelLabel(m.modelA)} vs {modelLabel(m.modelB)}
                </span>
                <span className={m.winner ? 'arena-win' : 'arena-undecided'}>
                  {m.winner === 'draw' ? 'seri' : m.winner ? modelLabel(m.winner === 'a' ? m.modelA : m.modelB) : 'belum diputus'}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </Modal>
  )
}
