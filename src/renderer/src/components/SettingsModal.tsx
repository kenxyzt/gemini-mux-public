import { useEffect, useState } from 'react'
import { DEFAULT_MODEL, MODELS, tierLabel } from '../../../shared/models'
import type { ApiKeyInfo, AppState, UpdateState } from '../../../shared/types'
import { errMsg, type ToastKind } from '../lib'
import { IconCopy, IconTrash } from './icons'
import { Modal } from './Modal'

interface Props {
  state: AppState
  onClose: () => void
  toast: (text: string, kind?: ToastKind) => void
}

const split = (s: string): string[] =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)

function updText(st: UpdateState): string {
  switch (st.status) {
    case 'dev':
      return 'auto-update aktif cuma di app packaged (installer)'
    case 'idle':
      return 'belum dicek'
    case 'checking':
      return 'ngecek update…'
    case 'available':
      return `update tersedia: v${st.version || '?'} — download otomatis…`
    case 'not-available':
      return 'udah versi terbaru'
    case 'downloading':
      return `download ${st.percent ?? 0}%…`
    case 'downloaded':
      return `update v${st.version || ''} siap dipasang`
    case 'error':
      return `error: ${st.message || 'gagal cek update'}`
  }
}

interface EditState {
  label: string
  hour: string
  day: string
  models: string
  accounts: string
  endpoints: string
}

export function SettingsModal({ state, onClose, toast }: Props) {
  const models = state.models && state.models.length ? state.models : MODELS
  const [port, setPort] = useState(String(state.settings.gatewayPort))
  const [kLabel, setKLabel] = useState('')
  const [kHour, setKHour] = useState('0')
  const [kDay, setKDay] = useState('0')
  const [kModels, setKModels] = useState('')
  const [kAccounts, setKAccounts] = useState('')
  const [kEndpoints, setKEndpoints] = useState('')
  const [newKey, setNewKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [pass, setPass] = useState('')
  const [hook, setHook] = useState(state.settings.discordWebhook || '')
  const [host, setHost] = useState(state.settings.gatewayHost || '127.0.0.1')
  const [cacheTtl, setCacheTtl] = useState(String(state.settings.cacheTtlSec ?? 0))
  const [testRes, setTestRes] = useState('')
  const [upd, setUpd] = useState<UpdateState>({ status: 'dev' })
  const [theme, setTheme] = useState<'dark' | 'light'>(() => (localStorage.getItem('gm.theme') === 'light' ? 'light' : 'dark'))
  const [editing, setEditing] = useState<string | null>(null)
  const [ed, setEd] = useState<EditState>({ label: '', hour: '0', day: '0', models: '', accounts: '', endpoints: '' })

  useEffect(() => {
    void window.geminimux
      .getUpdateState()
      .then(setUpd)
      .catch(() => null)
    return window.geminimux.onUpdateEvent(setUpd)
  }, [])

  const setThemeMode = (v: 'dark' | 'light'): void => {
    setTheme(v)
    try {
      localStorage.setItem('gm.theme', v)
    } catch {
      /* ignore */
    }
    document.documentElement.dataset.theme = v
  }

  const saveNet = async () => {
    try {
      await window.geminimux.updateSettings({ gatewayHost: host, cacheTtlSec: Math.max(0, Number(cacheTtl) || 0) })
      toast('Bind host & cache disimpan', 'ok')
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  const savePort = async () => {
    const n = Number(port)
    if (!Number.isInteger(n) || n < 1024 || n > 65535) {
      toast('Port harus 1024–65535', 'err')
      return
    }
    try {
      await window.geminimux.updateSettings({ gatewayPort: n })
      toast('Port gateway disimpan & server di-restart', 'ok')
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  const toggleAuto = async (v: boolean) => {
    try {
      await window.geminimux.updateSettings({ autoStart: v })
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  const toggleTemp = async (v: boolean) => {
    try {
      await window.geminimux.updateSettings({ temporaryChats: v })
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  const saveHook = async () => {
    try {
      await window.geminimux.updateSettings({ discordWebhook: hook.trim() })
      toast(hook.trim() ? 'Webhook Discord disimpan (terenkripsi)' : 'Webhook Discord dikosongin (alerts mati)', 'ok')
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  const testAlert = async () => {
    try {
      await window.geminimux.updateSettings({ discordWebhook: hook.trim() })
      const ok = await window.geminimux.sendAlertTest()
      toast(ok ? 'Notif test kekirim ke Discord' : 'Gagal kirim — cek URL webhook-nya', ok ? 'ok' : 'err')
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  const testGateway = async () => {
    setTestRes('ngecek…')
    try {
      const r = await window.geminimux.testGateway()
      setTestRes(r.ok ? `OK · HTTP ${r.status} · ${r.models} model · ${r.ms} ms` : `GAGAL · ${r.error || 'HTTP ' + r.status}`)
    } catch (e) {
      setTestRes('GAGAL · ' + errMsg(e))
    }
  }

  const saveDefaultModel = async (id: string, value: string) => {
    try {
      await window.geminimux.updateAccount(id, { defaultModel: value || null })
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  const copyKey = async (id: string) => {
    const ok = await window.geminimux.copyKey(id)
    toast(ok ? 'Kunci disalin' : 'Gagal menyalin kunci', ok ? 'ok' : 'err')
  }

  const delKey = async (id: string, label: string) => {
    if (!confirm(`Hapus API key "${label}"?`)) return
    try {
      await window.geminimux.deleteKey(id)
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  const startEdit = (k: ApiKeyInfo): void => {
    setEditing(k.id)
    setEd({
      label: k.label,
      hour: String(k.hourlyLimit),
      day: String(k.dailyLimit),
      models: (k.scope?.models || []).join(', '),
      accounts: (k.scope?.accounts || []).join(', '),
      endpoints: (k.scope?.endpoints || []).join(', ')
    })
  }

  const saveEdit = async (id: string): Promise<void> => {
    try {
      await window.geminimux.updateKey(id, {
        label: ed.label,
        hourlyLimit: Number(ed.hour) || 0,
        dailyLimit: Number(ed.day) || 0,
        models: split(ed.models),
        accounts: split(ed.accounts),
        endpoints: split(ed.endpoints)
      })
      setEditing(null)
      toast('Key diupdate', 'ok')
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  const rotate = async (k: ApiKeyInfo): Promise<void> => {
    if (!confirm(`Rotate key "${k.label}"? Key lama langsung gak berlaku.`)) return
    try {
      const nk = await window.geminimux.rotateKey(k.id)
      if (nk) {
        setNewKey(nk)
        toast('Key dirotate — salin yang baru sekarang', 'ok')
      } else {
        toast('Gagal rotate key', 'err')
      }
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  const createKey = async () => {
    setBusy(true)
    try {
      const r = await window.geminimux.createKey({
        label: kLabel,
        hourlyLimit: Number(kHour) || 0,
        dailyLimit: Number(kDay) || 0,
        models: split(kModels),
        accounts: split(kAccounts),
        endpoints: split(kEndpoints)
      })
      setNewKey(r.key)
      setKLabel('')
      setKHour('0')
      setKDay('0')
      setKModels('')
      setKAccounts('')
      setKEndpoints('')
      toast('Kunci dibuat — salin sekarang', 'ok')
    } catch (e) {
      toast(errMsg(e), 'err')
    } finally {
      setBusy(false)
    }
  }

  const exportVault = async () => {
    if (pass.length < 4) {
      toast('Passphrase minimal 4 karakter', 'err')
      return
    }
    try {
      const p = await window.geminimux.exportVault(pass)
      if (p) toast('Vault diexport: ' + p, 'ok')
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  const importVault = async () => {
    if (!pass) {
      toast('Isi passphrase dulu', 'err')
      return
    }
    try {
      const r = await window.geminimux.importVault(pass)
      if (r) toast(`Vault diimport — +${r.keysAdded} key, +${r.accountsAdded} akun`, 'ok')
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  const checkUpdates = async (): Promise<void> => {
    try {
      const st = await window.geminimux.checkUpdates()
      setUpd(st)
    } catch (e) {
      toast(errMsg(e), 'err')
    }
  }

  return (
    <Modal title="Pengaturan" subtitle="Gateway, API key, model, alert, update, data." onClose={onClose} width={660}>
      <div className="sec-title">Gateway</div>
      <div className="kv">
        <span className="k">Status</span>
        <span className="v">{state.gateway.running ? '● aktif' : '○ mati'}</span>
      </div>
      <div className="kv">
        <span className="k">Base URL</span>
        <span className="v">{state.gateway.baseUrl}</span>
      </div>
      {state.gateway.error && (
        <div className="kv">
          <span className="k">Error</span>
          <span className="v" style={{ color: 'var(--red)' }}>
            {state.gateway.error}
          </span>
        </div>
      )}
      <div className="row" style={{ marginTop: 8 }}>
        <label className="field grow">
          <span>Port gateway (1024–65535)</span>
          <input type="number" value={port} onChange={(e) => setPort(e.target.value)} />
        </label>
        <button className="btn" onClick={() => void savePort()}>
          Simpan & restart
        </button>
      </div>
      <div className="btn-row">
        <button className="btn sm" onClick={() => void testGateway()}>
          Test koneksi (key pertama)
        </button>
        {testRes && (
          <span className="hint" style={{ marginTop: 0 }}>
            {testRes}
          </span>
        )}
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <label className="field grow" style={{ marginTop: 0 }}>
          <span>Bind host (restart gateway kalau diganti)</span>
          <select value={host} onChange={(e) => setHost(e.target.value)}>
            <option value="127.0.0.1">127.0.0.1 — lokal aja (aman)</option>
            <option value="0.0.0.0">0.0.0.0 — semua interface (LAN / Tailscale)</option>
          </select>
        </label>
        <label className="field" style={{ width: 150, marginTop: 0 }}>
          <span>Cache respons (dtk · 0 = off)</span>
          <input type="number" min={0} max={3600} value={cacheTtl} onChange={(e) => setCacheTtl(e.target.value)} />
        </label>
        <button className="btn" onClick={() => void saveNet()}>
          Simpan
        </button>
      </div>
      {state.settings.gatewayHost === '0.0.0.0' && (
        <div className="hint" style={{ color: 'var(--yellow)' }}>
          Gateway kebuka ke semua interface — akses tetap butuh API key, tapi pastikan firewall/Tailscale lu aman.
        </div>
      )}

      <div className="sec-title">Aplikasi</div>
      <label className="check-row" style={{ paddingLeft: 0 }}>
        <input type="checkbox" checked={state.settings.autoStart} onChange={(e) => void toggleAuto(e.target.checked)} />
        <span>Jalan otomatis waktu login Windows (autostart)</span>
      </label>
      <label className="check-row" style={{ paddingLeft: 0 }}>
        <input type="checkbox" checked={state.settings.temporaryChats} onChange={(e) => void toggleTemp(e.target.checked)} />
        <span>Temporary chat (chat API gak masuk riwayat Gemini web; engine di-restart)</span>
      </label>
      <div className="row" style={{ marginTop: 8, alignItems: 'center' }}>
        <label className="field" style={{ width: 220, marginTop: 0 }}>
          <span>Tema tampilan</span>
          <select value={theme} onChange={(e) => setThemeMode(e.target.value === 'light' ? 'light' : 'dark')}>
            <option value="dark">Gelap — Workbench</option>
            <option value="light">Terang — Paper</option>
          </select>
        </label>
      </div>

      <div className="sec-title">Notif Discord</div>
      <div className="hint" style={{ marginTop: 0 }}>
        Webhook buat alert: akun logout, key kena 80% limit / kena limit, engine mati/gagal start, gateway gagal start. Disimpan terenkripsi
        (Windows safeStorage) & gak ikut ke-export vault.
      </div>
      <div className="inline-row">
        <input
          type="text"
          value={hook}
          placeholder="https://discord.com/api/webhooks/…"
          aria-label="Discord webhook URL"
          onChange={(e) => setHook(e.target.value)}
        />
        <button className="btn sm" onClick={() => void saveHook()}>
          Simpan
        </button>
        <button className="btn sm" onClick={() => void testAlert()}>
          Test notif
        </button>
      </div>

      <div className="sec-title">Update</div>
      <div className="kv">
        <span className="k">Versi</span>
        <span className="v">v{state.version}</span>
      </div>
      <div className="kv">
        <span className="k">Status</span>
        <span className="v">{updText(upd)}</span>
      </div>
      <div className="btn-row">
        <button className="btn sm" disabled={upd.status === 'checking' || upd.status === 'dev'} onClick={() => void checkUpdates()}>
          Cek update
        </button>
        {upd.status === 'downloaded' && (
          <button className="btn sm primary" onClick={() => void window.geminimux.installUpdate()}>
            Install & restart
          </button>
        )}
      </div>

      <div className="sec-title">Model default per akun</div>
      <div className="hint" style={{ marginTop: 0 }}>
        Dipakai kalau request gak nyebut model (Playground/API &quot;auto&quot;). Default aplikasi: <code>{DEFAULT_MODEL}</code>.
      </div>
      {state.accounts.length === 0 && <div className="hint">Belum ada akun.</div>}
      {state.accounts.map((a) => (
        <div className="key-row" key={a.id}>
          <div className="key-main">
            <div className="key-label">
              {a.label}
              {a.tier && (
                <span className="tier-pill" title="Tier kemampuan dari roster engine">
                  {tierLabel(a.tier)}
                </span>
              )}
            </div>
            <div className="key-meta">
              {a.email || (a.loggedIn ? 'online' : 'belum login')} · roster {a.modelCount} model
            </div>
          </div>
          <select
            className="sel-sm"
            value={a.defaultModel || ''}
            aria-label={`Model default ${a.label}`}
            onChange={(e) => void saveDefaultModel(a.id, e.target.value)}
          >
            <option value="">Auto ({DEFAULT_MODEL})</option>
            {models.map((m) => (
              <option key={m.id} value={m.id} title={m.description}>
                {m.id}
              </option>
            ))}
          </select>
        </div>
      ))}

      <div className="kv" style={{ marginTop: 4 }}>
        <span className="k">Folder data</span>
        <span className="v">{state.dataDir}</span>
      </div>
      <div className="btn-row">
        <button className="btn" onClick={() => void window.geminimux.openDataDir()}>
          Buka folder data
        </button>
      </div>

      <div className="sec-title">API key gateway</div>
      {state.apiKeys.length === 0 && <div className="hint">Belum ada API key. Bikin di bawah biar bot/client bisa akses gateway.</div>}
      {state.apiKeys.map((k) => (
        <div key={k.id}>
          <div className="key-row">
            <div className="key-main">
              <div className="key-label">{k.label}</div>
              <div className="key-meta">
                {k.prefix}… · {k.requests} req · {k.hourlyLimit || '∞'}/jam · {k.dailyLimit || '∞'}/hari
              </div>
              {k.scope && (
                <div className="key-meta">
                  scope: {k.scope.models.length ? `model=${k.scope.models.join('/')}` : 'semua model'} ·{' '}
                  {k.scope.accounts.length ? `akun=${k.scope.accounts.join('/')}` : 'semua akun'} ·{' '}
                  {k.scope.endpoints.length ? `ep=${k.scope.endpoints.join('/')}` : 'semua endpoint'}
                </div>
              )}
            </div>
            <div className="spark" title="Pemakaian 24 jam (kiri lama → kanan sekarang)" aria-label="Pemakaian 24 jam">
              {k.hours.map((n, i) => (
                <span
                  key={i}
                  className={n ? 'b on' : 'b'}
                  style={{ height: `${Math.max(8, Math.round((n / Math.max(1, ...k.hours)) * 100))}%` }}
                  title={`${n} req`}
                />
              ))}
            </div>
            <button className="btn sm" title="Edit label / limit / scope" onClick={() => (editing === k.id ? setEditing(null) : startEdit(k))}>
              {editing === k.id ? 'Tutup' : 'Edit'}
            </button>
            <button className="btn sm" title="Rotate key (secret baru, key lama mati)" onClick={() => void rotate(k)}>
              Rotate
            </button>
            <button className="btn sm" title="Salin kunci" onClick={() => void copyKey(k.id)}>
              <IconCopy size={12} />
            </button>
            <button className="btn sm" title="Hapus kunci" onClick={() => void delKey(k.id, k.label)}>
              <IconTrash size={12} />
            </button>
          </div>
          {editing === k.id && (
            <div className="key-edit">
              <div className="row">
                <label className="field grow">
                  <span>Label</span>
                  <input type="text" value={ed.label} onChange={(e) => setEd({ ...ed, label: e.target.value })} />
                </label>
                <label className="field num">
                  <span>Limit /jam</span>
                  <input type="number" value={ed.hour} onChange={(e) => setEd({ ...ed, hour: e.target.value })} />
                </label>
                <label className="field num">
                  <span>Limit /hari</span>
                  <input type="number" value={ed.day} onChange={(e) => setEd({ ...ed, day: e.target.value })} />
                </label>
              </div>
              <div className="row" style={{ marginTop: 6 }}>
                <label className="field grow">
                  <span>Scope model (koma · kosong = semua)</span>
                  <input type="text" value={ed.models} placeholder="gemini-4-neon, gemini-helium" onChange={(e) => setEd({ ...ed, models: e.target.value })} />
                </label>
                <label className="field grow">
                  <span>Scope akun</span>
                  <input type="text" value={ed.accounts} placeholder="Akun 1" onChange={(e) => setEd({ ...ed, accounts: e.target.value })} />
                </label>
                <label className="field grow">
                  <span>Endpoint (chat,panel,group)</span>
                  <input type="text" value={ed.endpoints} placeholder="chat" onChange={(e) => setEd({ ...ed, endpoints: e.target.value })} />
                </label>
              </div>
              <div className="btn-row" style={{ marginTop: 8 }}>
                <button className="btn primary sm" onClick={() => void saveEdit(k.id)}>
                  Simpan perubahan
                </button>
                <button className="btn sm" onClick={() => setEditing(null)}>
                  Batal
                </button>
              </div>
            </div>
          )}
        </div>
      ))}

      <div className="row" style={{ marginTop: 10 }}>
        <label className="field grow">
          <span>Label kunci</span>
          <input type="text" value={kLabel} placeholder="mis. bot-hama" onChange={(e) => setKLabel(e.target.value)} />
        </label>
        <label className="field num">
          <span>Limit /jam</span>
          <input type="number" value={kHour} onChange={(e) => setKHour(e.target.value)} />
        </label>
        <label className="field num">
          <span>Limit /hari</span>
          <input type="number" value={kDay} onChange={(e) => setKDay(e.target.value)} />
        </label>
      </div>
      <div className="row" style={{ marginTop: 6 }}>
        <label className="field grow">
          <span>Scope model (koma · kosong = semua)</span>
          <input type="text" value={kModels} placeholder="gemini-4-neon, gemini-helium" onChange={(e) => setKModels(e.target.value)} />
        </label>
        <label className="field grow">
          <span>Scope akun (label · kosong = semua)</span>
          <input type="text" value={kAccounts} placeholder="Akun 1" onChange={(e) => setKAccounts(e.target.value)} />
        </label>
        <label className="field grow">
          <span>Endpoint (chat,panel,group)</span>
          <input type="text" value={kEndpoints} placeholder="chat" onChange={(e) => setKEndpoints(e.target.value)} />
        </label>
      </div>
      <div className="btn-row">
        <button className="btn primary" disabled={busy} onClick={() => void createKey()}>
          {busy ? 'Membuat…' : 'Buat kunci baru'}
        </button>
        <span className="hint" style={{ marginTop: 0 }}>
          0 = tanpa batas · scope kosong = akses penuh
        </span>
      </div>

      {newKey && (
        <div className="key-box">
          <div className="key-meta">Kunci baru (cuma ditampilin sekali — salin sekarang):</div>
          <div className="keyval">{newKey}</div>
          <div className="btn-row">
            <button
              className="btn sm"
              onClick={() => {
                void window.geminimux.copyText(newKey)
                toast('Kunci disalin', 'ok')
              }}
            >
              <IconCopy size={12} /> Salin
            </button>
          </div>
        </div>
      )}

      <div className="sec-title">Vault (backup / pindah PC)</div>
      <div className="hint" style={{ marginTop: 0 }}>
        File export dienkripsi passphrase (AES-256-GCM): settings + API key + daftar akun. Sesi login/cookie dan webhook Discord{' '}
        <b>gak</b> ikut — akun hasil import perlu login ulang di jendelanya.
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <label className="field grow">
          <span>Passphrase vault</span>
          <input
            type="password"
            value={pass}
            placeholder="min. 4 karakter"
            autoComplete="new-password"
            onChange={(e) => setPass(e.target.value)}
          />
        </label>
        <button className="btn" disabled={pass.length < 4} onClick={() => void exportVault()}>
          Export…
        </button>
        <button className="btn" disabled={!pass} onClick={() => void importVault()}>
          Import…
        </button>
      </div>

      <div className="sec-title">Tentang</div>
      <div className="kv">
        <span className="k">Engine</span>
        <span className="v">gemini-web2api (Go, sidecar per akun)</span>
      </div>
      <div className="kv">
        <span className="k">Log aplikasi</span>
        <span className="v">%APPDATA%\GeminiMux\app.log</span>
      </div>
    </Modal>
  )
}
