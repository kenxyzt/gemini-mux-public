import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scryptSync } from 'node:crypto'

const MAGIC = 'GMX-VAULT-1'

/** Bentuk minimal Vault (biar file ini gampang dites tanpa Electron) */
export interface VaultLike {
  data: {
    accounts: any[]
    apiKeys: any[]
    settings: any
    stats: Record<string, unknown>
  }
  save(): void
}

/**
 * Payload export: settings + API key (secret plain — file hasilnya dienkripsi passphrase)
 * + daftar akun (tanpa email/sesi; cookie login gak pernah ikut ke-export).
 */
export function buildExport(vault: VaultLike, decrypt: (enc: string) => string): unknown {
  return {
    v: 1,
    // webhook Discord = secret lokal, jangan ikut ke-export
    settings: { ...vault.data.settings, discordWebhook: '', discordWebhookEnc: '' },
    apiKeys: vault.data.apiKeys.map((k) => ({
      id: k.id,
      label: k.label,
      prefix: k.prefix,
      keyHash: k.keyHash,
      hourlyLimit: k.hourlyLimit,
      dailyLimit: k.dailyLimit,
      createdAt: k.createdAt,
      keyPlain: decrypt(k.keyEnc)
    })),
    accounts: vault.data.accounts.map((a) => ({
      id: a.id,
      label: a.label,
      allowApi: a.allowApi !== false,
      createdAt: a.createdAt
    }))
  }
}

/** Gabungin isi vault import ke vault sekarang: settings ditimpa, key & akun yang belum ada ditambahin. */
export function applyImport(
  vault: VaultLike,
  data: any,
  encrypt: (plain: string) => string
): { keysAdded: number; accountsAdded: number } {
  let keysAdded = 0
  let accountsAdded = 0
  if (!data || typeof data !== 'object') return { keysAdded, accountsAdded }

  if (data.settings && typeof data.settings === 'object') {
    const st = vault.data.settings
    const p = data.settings
    if (typeof p.gatewayPort === 'number' && p.gatewayPort >= 1024 && p.gatewayPort <= 65535) {
      st.gatewayPort = Math.floor(p.gatewayPort)
    }
    if (typeof p.autoStart === 'boolean') st.autoStart = p.autoStart
    if (typeof p.temporaryChats === 'boolean') st.temporaryChats = p.temporaryChats
  }

  if (Array.isArray(data.apiKeys)) {
    for (const k of data.apiKeys) {
      if (!k || typeof k.keyPlain !== 'string' || typeof k.keyHash !== 'string') continue
      const hash = createHash('sha256').update(k.keyPlain).digest('hex')
      if (hash !== k.keyHash) continue
      if (vault.data.apiKeys.some((x) => x.keyHash === k.keyHash || (k.id && x.id === k.id))) continue
      vault.data.apiKeys.push({
        id: typeof k.id === 'string' ? k.id : randomUUID(),
        label: String(k.label || 'kunci'),
        prefix: String(k.prefix || k.keyPlain.slice(0, 8)),
        keyHash: hash,
        keyEnc: encrypt(k.keyPlain),
        hourlyLimit: Math.max(0, Math.floor(Number(k.hourlyLimit) || 0)),
        dailyLimit: Math.max(0, Math.floor(Number(k.dailyLimit) || 0)),
        createdAt: Number(k.createdAt) || Date.now(),
        requests: 0
      })
      keysAdded++
    }
  }

  if (Array.isArray(data.accounts)) {
    for (const a of data.accounts) {
      if (!a || typeof a.id !== 'string' || vault.data.accounts.some((x) => x.id === a.id)) continue
      vault.data.accounts.push({
        id: a.id,
        label: String(a.label || 'Akun'),
        email: null,
        loggedIn: false,
        allowApi: a.allowApi !== false,
        createdAt: Date.now(),
        lastCheck: null
      })
      accountsAdded++
    }
  }
  return { keysAdded, accountsAdded }
}

export function encryptVault(data: unknown, passphrase: string): string {
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const key = scryptSync(passphrase, salt, 32)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const pt = Buffer.from(JSON.stringify({ magic: MAGIC, exportedAt: Date.now(), data }), 'utf8')
  const ct = Buffer.concat([cipher.update(pt), cipher.final()])
  const tag = cipher.getAuthTag()
  return JSON.stringify({
    format: 'geminimux-vault',
    v: 1,
    kdf: 'scrypt',
    cipher: 'aes-256-gcm',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: ct.toString('base64')
  })
}

export function decryptVault(fileText: string, passphrase: string): unknown {
  let obj: any
  try {
    obj = JSON.parse(fileText)
  } catch {
    throw new Error('File vault bukan JSON yang valid')
  }
  if (!obj || obj.format !== 'geminimux-vault') throw new Error('File bukan vault GeminiMux')
  try {
    const key = scryptSync(passphrase, Buffer.from(String(obj.salt), 'base64'), 32)
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(String(obj.iv), 'base64'))
    decipher.setAuthTag(Buffer.from(String(obj.tag), 'base64'))
    const pt = Buffer.concat([decipher.update(Buffer.from(String(obj.data), 'base64')), decipher.final()]).toString('utf8')
    const payload = JSON.parse(pt)
    if (payload?.magic !== MAGIC) throw new Error('isi')
    return payload.data
  } catch {
    throw new Error('Passphrase salah atau file vault rusak')
  }
}
