import { useEffect, useMemo, useState } from 'react'
import type { AppState } from '../../../shared/types'
import { Modal } from './Modal'
import type { ModalKind } from './TopBar'

interface Props {
  state: AppState
  onClose: () => void
  onModal: (m: ModalKind) => void
}

interface Item {
  key: string
  kind: string
  label: string
  hint?: string
  run: () => void
}

/** Ctrl+K: lompat ke akun atau buka modal dari keyboard. */
export function QuickSwitcher({ state, onClose, onModal }: Props): React.JSX.Element {
  const [q, setQ] = useState('')
  const [idx, setIdx] = useState(0)

  const items = useMemo<Item[]>(() => {
    const list: Item[] = state.accounts.map((a) => ({
      key: 'acct-' + a.id,
      kind: 'Akun',
      label: a.label,
      hint: a.email || (a.loggedIn ? 'online' : 'belum login'),
      run: () => {
        void window.geminimux.selectAccount(a.id)
        onClose()
      }
    }))
    const actions: Item[] = [
      { key: 'act-play', kind: 'Buka', label: 'Playground', hint: 'tes chat + streaming', run: () => onModal('playground') },
      { key: 'act-panel', kind: 'Buka', label: 'Panel', hint: 'best-of-N + juri', run: () => onModal('panel') },
      { key: 'act-group', kind: 'Buka', label: 'Ruang Grup', hint: 'diskusi multi-akun', run: () => onModal('group') },
      { key: 'act-arena', kind: 'Buka', label: 'Arena', hint: 'duel 2 model + Elo lokal', run: () => onModal('arena') },
      { key: 'act-settings', kind: 'Buka', label: 'Pengaturan', hint: 'API key · port · vault', run: () => onModal('settings') },
      { key: 'act-add', kind: 'Buka', label: 'Tambah Akun', hint: 'login akun Gemini baru', run: () => onModal('add') }
    ]
    return [...list, ...actions]
  }, [state.accounts, onClose, onModal])

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return items
    return items.filter((it) => `${it.label} ${it.hint || ''} ${it.kind}`.toLowerCase().includes(s))
  }, [items, q])

  useEffect(() => {
    setIdx(0)
  }, [q])

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setIdx((i) => Math.min(filtered.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setIdx((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      filtered[idx]?.run()
    }
  }

  return (
    <Modal title="Cari & pindah" subtitle="Ctrl+K · ↑↓ pilih · Enter jalanin · Esc tutup" onClose={onClose} width={520}>
      <input
        className="palette-input"
        autoFocus
        value={q}
        placeholder="Cari akun atau aksi…"
        aria-label="Cari akun atau aksi"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className="palette-list" role="listbox" aria-label="Hasil">
        {filtered.length === 0 && <div className="palette-empty">Gak ada yang cocok.</div>}
        {filtered.map((it, i) => (
          <button
            key={it.key}
            className={`palette-item ${i === idx ? 'active' : ''}`}
            role="option"
            aria-selected={i === idx}
            onMouseEnter={() => setIdx(i)}
            onClick={() => it.run()}
          >
            <span className="palette-kind">{it.kind}</span>
            <span>{it.label}</span>
            {it.hint && <span className="palette-hint">{it.hint}</span>}
          </button>
        ))}
      </div>
    </Modal>
  )
}
