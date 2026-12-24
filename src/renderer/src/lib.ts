export type ToastKind = 'info' | 'ok' | 'err'

export function errMsg(e: unknown): string {
  const s = String((e as { message?: string })?.message || e || 'terjadi kesalahan')
  return s.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

export function uid(): string {
  const c = globalThis.crypto as Crypto & { randomUUID?: () => string }
  return c.randomUUID ? c.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)
}

/** Baca file gambar -> data URL JPEG (resize sisi terpanjang ke maxSide, quality 0..1). */
export async function fileToDataUrl(file: File, maxSide = 1568, quality = 0.86): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const w = Math.max(1, Math.round(bitmap.width * scale))
  const h = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas gak tersedia')
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close?.()
  return canvas.toDataURL('image/jpeg', quality)
}

export function timeAgo(ts: number | null | undefined): string {
  if (!ts) return ''
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (s < 60) return `${s} dtk lalu`
  if (s < 3600) return `${Math.round(s / 60)} mnt lalu`
  return `${Math.round(s / 3600)} jam lalu`
}
