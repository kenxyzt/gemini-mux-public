import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppState } from '../../shared/types'
import { errMsg, type ToastKind } from './lib'
import { AddAccountModal } from './components/AddAccountModal'
import { EmptyState } from './components/EmptyState'
import { ArenaModal } from './components/ArenaModal'
import { GroupChatModal } from './components/GroupChatModal'
import { PanelModal } from './components/PanelModal'
import { PlaygroundModal } from './components/PlaygroundModal'
import { SettingsModal } from './components/SettingsModal'
import { LogsModal } from './components/LogsModal'
import { QuickSwitcher } from './components/QuickSwitcher'
import { Sidebar } from './components/Sidebar'
import { Toasts, type ToastItem } from './components/Toasts'
import { TopBar, type ModalKind } from './components/TopBar'

/** Placeholder transparan — WebContentsView akun dipasang di atas area ini. */
function ViewSlot(): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const send = (): void => {
      const r = el.getBoundingClientRect()
      void window.geminimux.setViewBounds({ x: r.x, y: r.y, width: r.width, height: r.height })
    }
    send()
    const ro = new ResizeObserver(send)
    ro.observe(el)
    window.addEventListener('resize', send)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', send)
    }
  }, [])
  return <div ref={ref} className="view-slot" />
}

export default function App(): React.JSX.Element {
  const [state, setState] = useState<AppState | null>(null)
  const [modal, setModal] = useState<ModalKind | null>(null)
  const [toasts, setToasts] = useState<ToastItem[]>([])

  const toast = useCallback((text: string, kind: ToastKind = 'info') => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t, { id, text, kind }])
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3600)
  }, [])

  useEffect(() => {
    void window.geminimux
      .getState()
      .then(setState)
      .catch((e) => toast(errMsg(e), 'err'))
    return window.geminimux.onState(setState)
  }, [toast])

  useEffect(() => {
    void window.geminimux.setOverlay(modal !== null)
  }, [modal])

  useEffect(() => {
    return window.geminimux.onOpenModal((m) => {
      if (m === 'playground' || m === 'panel' || m === 'group' || m === 'settings' || m === 'add' || m === 'logs' || m === 'palette' || m === 'arena') {
        setModal(m as ModalKind)
      }
    })
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setModal(null)
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setModal((m) => (m === 'palette' ? null : 'palette'))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (!state) return <div className="boot">Memuat GeminiMux…</div>

  const active = state.accounts.find((a) => a.id === state.activeAccountId) || null
  const selectAccount = (id: string | null): void => {
    void window.geminimux.selectAccount(id)
  }
  const onCreated = (id: string): void => {
    setModal(null)
    void window.geminimux.selectAccount(id)
  }

  return (
    <div className="app">
      <Sidebar state={state} onSelect={(id) => selectAccount(id)} onAdd={() => setModal('add')} toast={toast} />
      <main className="main">
        <TopBar
          state={state}
          active={active}
          onModal={setModal}
          onReload={() => {
            if (active) void window.geminimux.reloadView(active.id)
          }}
        />
        <div className="content">{active ? <ViewSlot /> : <EmptyState state={state} onAdd={() => setModal('add')} onSettings={() => setModal('settings')} toast={toast} />}</div>
      </main>

      {modal === 'add' && <AddAccountModal onClose={() => setModal(null)} onCreated={onCreated} toast={toast} />}
      {modal === 'playground' && <PlaygroundModal state={state} onClose={() => setModal(null)} toast={toast} />}
      {modal === 'panel' && <PanelModal state={state} onClose={() => setModal(null)} toast={toast} />}
      {modal === 'group' && <GroupChatModal state={state} onClose={() => setModal(null)} toast={toast} />}
      {modal === 'settings' && <SettingsModal state={state} onClose={() => setModal(null)} toast={toast} />}
      {modal === 'palette' && <QuickSwitcher state={state} onClose={() => setModal(null)} onModal={setModal} />}
      {modal === 'logs' && <LogsModal state={state} onClose={() => setModal(null)} toast={toast} />}
      {modal === 'arena' && <ArenaModal state={state} onClose={() => setModal(null)} toast={toast} />}

      <Toasts items={toasts} />
    </div>
  )
}
