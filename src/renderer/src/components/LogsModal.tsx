import { useEffect, useMemo, useState } from 'react'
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

interface Bucket {
  key: string
  count: number
  err: number
  avgMs: number
}

function aggregate(logs: RequestLogEntry[], field: 'account' | 'model'): Bucket[] {
  const map = new Map<string, { count: number; err: number; total: number }>()
  for (const l of logs) {
    const k = String(l[field] || '').trim()
    if (!k) continue
    const b = map.get(k) || { count: 0, err: 0, total: 0 }
    b.count++
    b.total += l.ms
    if (!l.ok) b.err++
    map.set(k, b)
  }
  return [...map.entries()]
    .map(([key, b]) => ({ key, count: b.count, err: b.err, avgMs: Math.round(b.total / b.count) }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
}

/** Request inspector (ring buffer gateway, live) + stats + tail engine.log per akun. */
export function LogsModal({ state, onClose, toast }: Props): React.JSX.Element {
  const [logs, setLogs] = useState<RequestLogEntry[]>([])
  const [accId, setAccId] = useState(state.accounts[0]?.id || '')
  const [eng, setEng] = useState<EngineLogInfo | null>(null)
  const [loading, setLoading] = useState(false)
  const [q, setQ] = useState('')
  const [live, setLive] = useState(true)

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
    if (!live) return
    return window.geminimux.onLogEvent((e) => {
      setLogs((cur) => [e, ...cur.filter((x) => x.id !== e.id)].slice(0, 100))
    })
  }, [live])

  useEffect(() => {
    if (!accId) return
    void window.geminimux
      .getEngineLog(accId)
      .then(setEng)
      .catch(() => null)
  }, [accId])

  // tail engine.log (polling 1.5 dtk) selama toggle Live nyala
  useEffect(() => {
    if (!live || !accId) return
    const t = window.setInterval(() => {
      void window.geminimux
        .getEngineLog(accId)
        .then(setEng)
        .catch(() => null)
    }, 1500)
    return () => window.clearInterval(t)
  }, [live, accId])

  const reloadEng = (): void => {
    if (accId) {
      void window.geminimux
        .getEngineLog(accId)
        .then(setEng)
        .catch(() => null)
    }
  }

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return logs
    return logs.filter((l) =>
      [l.endpoint, l.key, l.model, l.account, String(l.status), l.error || ''].some((v) =>
        String(v).toLowerCase().includes(s)
      )
    )
  }, [logs, q])

  const stats = useMemo(() => {
    const total = logs.length
    const ok = logs.filter((l) => l.ok).length
    const ms = logs.map((l) => l.ms).sort((a, b) => a - b)
    const avg = total ? Math.round(ms.reduce((a, b) => a + b, 0) / total) : 0
    const p95 = total ? ms[Math.min(total - 1, Math.floor(total * 0.95))] : 0
    return { total, ok, okPct: total ? Math.round((ok / total) * 100) : 0, avg, p95 }
  }, [logs])

  const byAcct = useMemo(() => aggregate(logs, 'account'), [logs])
  const byModel = useMemo(() => aggregate(logs, 'model'), [logs])

  const exportLogs = async (fmt: 'json' | 'csv'): Promise<void> => {
    try {
      const p = await window.geminimux.exportLogs(fmt)
      if (p) toast('Logs diexport: ' + p, 'ok')
    } catch (e: any) {
      toast(String(e?.message || e), 'err')
    }
  }

  return (
    <Modal title="Logs" subtitle="Request terakhir (live) + statistik + ekor engine.log per akun." onClose={onClose} width={820}>
      <div className="log-stats">
        <div className="lstat">
          <span>Request</span>
          <b>{stats.total}</b>
        </div>
        <div className="lstat">
          <span>Sukses</span>
          <b>{stats.okPct}%</b>
        </div>
        <div className="lstat">
          <span>Rata-rata</span>
          <b>{stats.avg} ms</b>
        </div>
        <div className="lstat">
          <span>p95</span>
          <b>{stats.p95} ms</b>
        </div>
      </div>

      <div className="filter-row">
        <input
          type="text"
          value={q}
          placeholder="Filter: endpoint / key / model / akun / status…"
          aria-label="Filter log"
          onChange={(e) => setQ(e.target.value)}
        />
        <label className="check-row" style={{ padding: '0 4px', whiteSpace: 'nowrap' }}>
          <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} />
          <span>Live</span>
        </label>
        <button className="btn sm" onClick={() => void load()} disabled={loading}>
          <IconReload size={12} /> Refresh
        </button>
        <button className="btn sm" onClick={() => void exportLogs('json')} title="Export 100 log terakhir ke JSON">
          JSON
        </button>
        <button className="btn sm" onClick={() => void exportLogs('csv')} title="Export 100 log terakhir ke CSV">
          CSV
        </button>
      </div>

      {(byAcct.length > 0 || byModel.length > 0) && (
        <div className="log-breakdown">
          <div>
            <div className="sec-title">Per akun</div>
            {byAcct.map((b) => (
              <div className="lb-row" key={b.key}>
                <span className="ell">{b.key}</span>
                <span className="lb-n">{b.count}×</span>
                <span className="lb-n">{b.avgMs} ms</span>
                {b.err > 0 && <span className="lb-err">{b.err} err</span>}
              </div>
            ))}
            {byAcct.length === 0 && <div className="hint">—</div>}
          </div>
          <div>
            <div className="sec-title">Per model</div>
            {byModel.map((b) => (
              <div className="lb-row" key={b.key}>
                <span className="ell mono-sm">{b.key}</span>
                <span className="lb-n">{b.count}×</span>
                <span className="lb-n">{b.avgMs} ms</span>
                {b.err > 0 && <span className="lb-err">{b.err} err</span>}
              </div>
            ))}
            {byModel.length === 0 && <div className="hint">—</div>}
          </div>
        </div>
      )}

      {filtered.length === 0 && (
        <div className="hint">{logs.length === 0 ? 'Belum ada request lewat gateway (chat / panel / group).' : 'Gak ada log yang cocok filter.'}</div>
      )}
      {filtered.length > 0 && (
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
          {filtered.map((l) => (
            <div className="log-row" role="row" key={l.id} title={l.error || `${l.keyPrefix}…`}>
              <span className="mono">{hhmmss(l.ts)}</span>
              <span className="mono ell">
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
