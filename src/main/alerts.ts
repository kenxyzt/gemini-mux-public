// Notifikasi Discord via webhook — pure (tanpa Electron) biar bisa di-unit-test.

/** Rate limiter per "kind" + kirim POST ke webhook Discord. */
export class Alerter {
  private last = new Map<string, number>()

  constructor(private getUrl: () => string) {}

  /** true kalau kekirim. cooldownMs=0 buat test/manual. */
  async send(kind: string, text: string, cooldownMs = 60000): Promise<boolean> {
    const url = String(this.getUrl() || '').trim()
    if (!/^https?:\/\//i.test(url)) return false
    const now = Date.now()
    if (cooldownMs > 0 && now - (this.last.get(kind) || 0) < cooldownMs) return false
    this.last.set(kind, now)
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: String(text).slice(0, 1900), allowed_mentions: { parse: [] } }),
        signal: AbortSignal.timeout(8000)
      })
      return r.ok
    } catch {
      return false
    }
  }
}
