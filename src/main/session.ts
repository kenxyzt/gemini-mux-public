import { session, type Session } from 'electron'
import { cookiesForEngine, type EngineCookie } from './core'

const EMAIL_RE = /[A-Za-z0-9._%+-]+@(?:gmail|googlemail)\.[a-z.]+/

export function sessionFor(partition: string): Session {
  return session.fromPartition(partition)
}

export function accountPartition(accountId: string): string {
  return `persist:gemini-${accountId}`
}

export async function probeLogin(ses: Session): Promise<{ ok: boolean; email: string | null }> {
  try {
    const resp = await ses.fetch('https://gemini.google.com/app', {
      credentials: 'include',
      headers: { 'Accept-Language': 'en-US,en;q=0.9' }
    })
    const html = await resp.text()
    const url = resp.url || ''
    const ok = resp.ok && !/accounts\.google\./i.test(url) && html.includes('SNlM0e')
    const m = html.match(EMAIL_RE)
    return { ok, email: m ? m[0].toLowerCase() : null }
  } catch {
    return { ok: false, email: null }
  }
}

export async function exportEngineCookies(ses: Session): Promise<EngineCookie[]> {
  const all = await ses.cookies.get({})
  return cookiesForEngine(all as never)
}

/** Import cookie JSON ala Cookie-Editor / cookie.json ke session Electron. */
export async function importCookiesFromJson(ses: Session, jsonText: string): Promise<number> {
  let arr: unknown
  try {
    arr = JSON.parse(jsonText)
  } catch {
    throw new Error('JSON gak valid')
  }
  if (!Array.isArray(arr) || !arr.length) throw new Error('Format harus array cookie (export Cookie-Editor / cookie.json)')
  let n = 0
  for (const raw of arr as Record<string, unknown>[]) {
    if (!raw || typeof raw.name !== 'string' || typeof raw.value !== 'string') continue
    const domain = String(raw.domain || 'gemini.google.com')
    const host = domain.replace(/^\./, '')
    const sameSite =
      raw.sameSite === 'no_restriction' || raw.sameSite === 'lax' || raw.sameSite === 'strict' ? raw.sameSite : 'unspecified'
    const details: Electron.CookiesSetDetails = {
      url: 'https://' + host + (raw.path ? String(raw.path) : '/'),
      name: raw.name,
      value: raw.value,
      path: raw.path ? String(raw.path) : '/',
      secure: !!raw.secure,
      httpOnly: !!raw.httpOnly,
      sameSite
    }
    if (!raw.session && typeof raw.expirationDate === 'number') details.expirationDate = raw.expirationDate
    if (raw.hostOnly !== true) details.domain = domain
    try {
      await ses.cookies.set(details)
      n++
    } catch {
      /* cookie ditolak -> skip */
    }
  }
  return n
}
