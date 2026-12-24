import { useEffect, useState } from 'react'
import type { AppState, EngineLogInfo, RequestLogEntry } from '../../../shared/types'
import type { ToastKind } from '../lib'
import { IconReload } from './icons'
import { Modal } from './Modal'

interface Props {
  state: AppState
  onClose: () => void
  toast: (text: string, kind?: ToastKind) => void
}

function hhmmss(ts: number): string {
  const d = new Date(ts)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/** Request inspector (ring buffer gateway) + tail engine.log per akun. */
export function LogsModal({ state, onClose }: Props): React.JSX.Element {
  const [logs, setLogs] = useState<RequestLogEntry[]>([])
  const [accId, setAccId] = useState(state.accounts[0]?.id || '')
  const [eng, setEng] = useState<EngineLogInfo | null>(null)
  const [loading, setLoading] = useState(false)

  const load = async (): Promise<void> => {
    setLoading(true)
    try {
      setLogs(await window.geminimux.getLogs())
      if (accId) setEng(await window.geminimux.getEngineLog(accId))
    } catch {
      /* ignore */
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (accId) void window.geminimux.getEngineLog(accId).then(setEng).catch(() => null)
  }, [accId])

  const reloadEng = (): void => {
    if (accId) void window.geminimux.getEngineLog(accId).then(setEng).catch(() => null)
  }

  return (
    <Modal title="Logs" subtitle="Request terakhir lewat gateway + tail engine.log per akun." onClose={onClose} width={800}>
      <div className="sec-title">
        Request inspector <span className="dim">(maks 100 · terbaru di atas)</span>
      </div>
      <div className="btn-row" style={{ marginTop: 0 }}>
        <button className="btn sm" onClick={() => void load()} disabled={loading}>
          <IconReload size={12} /> Refresh
        </button>
        <span className="hint" style={{ marginTop: 0 }}>
          {logs.length} entri
        </span>
      </div>

      {logs.length === 0 && <div className="hint">Belum ada request lewat gateway (chat / panel / group).</div>}
      {logs.length > 0 && (
        <div className="log-table" role="table" aria-label="Request terakhir">
          <div className="log-row log-head" role="row">
            <span>Jam</span>
            <span>Endpoint</span>
            <span>Key</span>
            <span>Model</span>
            <span>Akun</span>
            <span>MS</span>
            <span>Status</span>
          </div>
          {logs.map((l) => (
            <div className="log-row" role="row" key={l.id} title={l.error || `${l.keyPrefix}…`}>
              <span className="mono">{hhmmss(l.ts)}</span>
              <span className="mono">
                {l.endpoint.replace('/v1/', '')}
                {l.stream ? ' ⚡' : ''}
              </span>
              <span className="ell">{l.key}</span>
              <span className="mono ell">{l.model}</span>
              <span className="ell">{l.account || '—'}</span>
              <span className="mono">{l.ms}</span>
              <span className={l.ok ? 'st ok' : 'st err'}>{l.status || (l.ok ? 200 : 'err')}</span>
            </div>
          ))}
        </div>
      )}

      <div className="sec-title">Engine log</div>
      <div className="inline-row">
        <select value={accId} onChange={(e) => setAccId(e.target.value)} aria-label="Pilih akun">
          {state.accounts.length === 0 && <option value="">(belum ada akun)</option>}
          {state.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
        <button className="btn sm" onClick={reloadEng}>
          <IconReload size={12} /> Muat ulang
        </button>
      </div>
      {eng?.summary && (
        <div className="hint">
          Roster: <code>{eng.summary}</code>
        </div>
      )}
      {eng?.path && (
        <div className="hint">
          File: <code>{eng.path}</code>
        </div>
      )}
      <pre className="log-pre">{eng?.text || '(log kosong — engine belum pernah jalan buat akun ini)'}</pre>
    </Modal>
  )
}
