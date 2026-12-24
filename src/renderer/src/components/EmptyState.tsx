import type { AppState } from '../../../shared/types'
import type { ToastKind } from '../lib'
import { IconCopy, IconPlus } from './icons'

interface Props {
  state: AppState
  onAdd: () => void
  onSettings: () => void
  toast: (text: string, kind?: ToastKind) => void
}

/** Console / hub: status strip + langkah operasional + contoh request (bukan hero landing page). */
export function EmptyState({ state, onAdd, onSettings, toast }: Props): React.JSX.Element {
  const ready = state.accounts.filter((a) => a.loggedIn && a.allowApi).length
  const hasKey = state.apiKeys.length > 0
  const baseUrl = state.gateway.baseUrl
  const done = [state.accounts.length > 0, hasKey, ready > 0 && hasKey]
  const curl = `curl ${baseUrl}/chat/completions \\\n  -H "Authorization: Bearer <API_KEY>" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"gemini-4-argon","messages":[{"role":"user","content":"halo"}]}'`

  const copy = async (text: string, label: string): Promise<void> => {
    await window.geminimux.copyText(text)
    toast(`${label} disalin`, 'ok')
  }
  const copyKey = async (): Promise<void> => {
    const k = state.apiKeys[0]
    if (!k) return
    const ok = await window.geminimux.copyKey(k.id)
    toast(ok ? 'API key disalin' : 'Gagal menyalin', ok ? 'ok' : 'err')
  }
  const stepNo = (i: number, n: string): string => (done[i] ? '✓' : n)

  return (
    <div className="home">
      <div className="home-inner">
        <p className="home-lede">
          Gateway OpenAI-compatible lokal di atas akun-akun Gemini web. Pilih akun di sidebar buat buka jendelanya, atau
          mulai dari langkah di bawah.
        </p>

        <div className="hstats" role="list" aria-label="Status">
          <div className="hstat" role="listitem">
            <span className="hstat-k">Gateway</span>
            <span className="hstat-v">{state.gateway.running ? baseUrl.replace('http://', '') : 'mati'}</span>
          </div>
          <div className="hstat" role="listitem">
            <span className="hstat-k">Akun siap</span>
            <span className="hstat-v">
              {ready}
              <span className="dim">/{state.accounts.length}</span>
            </span>
          </div>
          <div className="hstat" role="listitem">
            <span className="hstat-k">API key</span>
            <span className="hstat-v">{state.apiKeys.length}</span>
          </div>
        </div>

        <section className="home-block" aria-label="Langkah cepat">
          <h2 className="blk-title">Langkah cepat</h2>
          <ol className="steps">
            <li className={`step ${done[0] ? 'done' : ''}`}>
              <span className="step-n" aria-label={done[0] ? 'selesai' : undefined}>
                {stepNo(0, '01')}
              </span>
              <div className="step-body">
                <b>Tambah akun Gemini</b>
                <p>Jendela terisolasi per akun. Login Google di situ — email & status kebaca otomatis.</p>
              </div>
              <button className="btn sm" onClick={onAdd}>
                <IconPlus size={12} /> Tambah Akun
              </button>
            </li>
            <li className={`step ${done[1] ? 'done' : ''}`}>
              <span className="step-n" aria-label={done[1] ? 'selesai' : undefined}>
                {stepNo(1, '02')}
              </span>
              <div className="step-body">
                <b>Bikin API key</b>
                <p>
                  Kunci <code>gm_…</code> buat bot / client, bisa dibatasi per jam dan per hari.
                </p>
              </div>
              <button className="btn sm" onClick={onSettings}>
                {hasKey ? 'Atur key' : 'Bikin key'}
              </button>
            </li>
            <li className={`step ${done[2] ? 'done' : ''}`}>
              <span className="step-n" aria-label={done[2] ? 'selesai' : undefined}>
                {stepNo(2, '03')}
              </span>
              <div className="step-body">
                <b>Arahkan client</b>
                <p>OpenAI SDK / Cherry Studio / ChatBox: isi Base URL + API key dari langkah 2.</p>
              </div>
              <button className="btn sm" onClick={() => void copy(baseUrl, 'Base URL')}>
                <IconCopy size={12} /> Salin Base URL
              </button>
            </li>
          </ol>
        </section>

        <section className="home-block" aria-label="Contoh request">
          <h2 className="blk-title">Contoh request</h2>
          <div className="code-block">
            <pre>{curl}</pre>
            <button className="btn sm" onClick={() => void copy(curl, 'Contoh curl')}>
              Salin
            </button>
          </div>
          <div className="btn-row">
            {hasKey ? (
              <button className="btn sm" onClick={() => void copyKey()}>
                <IconCopy size={12} /> Salin API key
              </button>
            ) : (
              <span className="hint" style={{ marginTop: 0 }}>
                Belum ada API key — bikin di Pengaturan.
              </span>
            )}
            <span className="hint" style={{ marginTop: 0 }}>
              MCP (stdio): <code>node mcp/geminimux-mcp.mjs</code> · tool <code>gemini_ask</code>, <code>gemini_panel</code>
            </span>
          </div>
        </section>
      </div>
    </div>
  )
}
