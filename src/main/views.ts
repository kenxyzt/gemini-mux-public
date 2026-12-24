import { WebContentsView, type BrowserWindow } from 'electron'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** Satu WebContentsView (partition sendiri) per akun; cuma yang aktif yang kelihatan. */
export class AccountViews {
  private views = new Map<string, WebContentsView>()
  private bounds: Rect = { x: 0, y: 0, width: 0, height: 0 }
  private activeId: string | null = null
  private overlay = false

  constructor(private win: BrowserWindow) {}

  has(accountId: string): boolean {
    return this.views.has(accountId)
  }

  open(accountId: string, partition: string): void {
    if (!this.views.has(accountId)) {
      const v = new WebContentsView({
        webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false }
      })
      v.setBackgroundColor('#0e1014')
      v.webContents.setWindowOpenHandler(({ url }) => {
        // Popup login Google -> buka di view yang sama
        if (/^https:\/\/(accounts\.google\.|accounts\.google\.co\.id)/.test(url)) {
          void v.webContents.loadURL(url)
        }
        return { action: 'deny' }
      })
      this.win.contentView.addChildView(v)
      this.views.set(accountId, v)
      void v.webContents.loadURL('https://gemini.google.com/app').catch(() => {})
    }
    this.activeId = accountId
    this.applyLayout()
  }

  setActive(accountId: string | null): void {
    this.activeId = accountId
    this.applyLayout()
  }

  setBounds(rect: Rect): void {
    this.bounds = {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    }
    this.applyLayout()
  }

  setOverlay(overlay: boolean): void {
    this.overlay = overlay
    this.applyLayout()
  }

  reload(accountId: string): void {
    this.views.get(accountId)?.webContents.reload()
  }

  navigate(accountId: string, url: string): void {
    const v = this.views.get(accountId)
    if (v) void v.webContents.loadURL(url).catch(() => {})
  }

  destroy(accountId: string): void {
    const v = this.views.get(accountId)
    if (!v) return
    this.views.delete(accountId)
    if (this.activeId === accountId) this.activeId = null
    try {
      this.win.contentView.removeChildView(v)
      v.webContents.close()
    } catch {
      /* ignore */
    }
    this.applyLayout()
  }

  destroyAll(): void {
    for (const id of [...this.views.keys()]) this.destroy(id)
  }

  private applyLayout(): void {
    for (const [id, v] of this.views) {
      const show =
        !this.overlay && id === this.activeId && this.bounds.width > 10 && this.bounds.height > 10
      v.setVisible(show)
      if (show) v.setBounds(this.bounds)
    }
  }
}
