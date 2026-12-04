/**
 * The 1.12 format (format version 1), kept to read what earlier versions wrote: vaults, backups
 * and share links encrypted with AES-256-GCM (WebCrypto) under PBKDF2-SHA256 keys, and passkey
 * records sealed under HKDF-SHA256 of the PRF output. Nothing new is encrypted in this format,
 * except `legacySeal`: the bridge record that lets a way into a migrated vault that is still in
 * this format (the password before it is typed again, a passkey record of 1.12) reach the new key.
 *
 * This is the only module that still does cryptography with WebCrypto: the format imposes it, and
 * a device key of 1.12 is a non-extractable WebCrypto key that only WebCrypto can use.
 */

/** A value sealed with AES-256-GCM under a 1.12 key. */
export interface LegacySealed {
  iv: string
  data: string
}

/** Data encrypted under a password by 1.12 and earlier (backups, share links). */
export interface LegacyPayload extends LegacySealed {
  salt: string
  /** PBKDF2-SHA256 rounds; absent in payloads written before it was stored: 100,000 */
  iterations?: number
}

/** What payloads written before the `iterations` field existed were derived with. */
export const LEGACY_DEFAULT_ITERATIONS = 100_000
/**
 * The most PBKDF2 rounds read from stored data. 1.12 wrote 600,000: a payload asking for more
 * (a crafted backup or link) is refused before any work, instead of freezing the page.
 */
export const LEGACY_MAX_ITERATIONS = 1_000_000

const IV_LENGTH = 12
const utf8 = new TextEncoder()

function toBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary)
}

export function isLegacySealed(value: unknown): value is LegacySealed {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as LegacySealed).iv === 'string' &&
    typeof (value as LegacySealed).data === 'string'
  )
}

/** Whether `iterations` is a round count this version agrees to run. */
export function isAcceptedIterations(iterations: unknown): iterations is number {
  return typeof iterations === 'number' && Number.isInteger(iterations) && iterations >= 1 && iterations <= LEGACY_MAX_ITERATIONS
}

/**
 * The 1.12 key PBKDF2-SHA256 derives from a password (non-extractable AES-GCM key, as 1.12 made it).
 * @throws Error for a round count above `LEGACY_MAX_ITERATIONS` (before any work)
 */
export async function legacyDeriveKey(password: string, salt: string, iterations: number): Promise<CryptoKey> {
  if (!isAcceptedIterations(iterations)) throw new Error('Unsupported key derivation cost')
  const material = await crypto.subtle.importKey('raw', utf8.encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: toBytes(salt), iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

/** A 1.12 key from its raw bytes (what a 1.12 passkey record holds). */
export function legacyImportKey(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

/** The key a 1.12 passkey record is sealed under: HKDF-SHA256 of the PRF output. */
export async function legacyKeyFromPrf(prfOutput: ArrayBuffer): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', prfOutput, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: utf8.encode('loyalty-card-vault/passkey') },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

/** Whether `value` is a WebCrypto key (a 1.12 device key). */
export function isCryptoKey(value: unknown): value is CryptoKey {
  return typeof value === 'object' && value !== null && 'algorithm' in value && 'usages' in value
}

/**
 * Opens a value 1.12 sealed under `key`, `context` (e.g. `card:<id>`) authenticated with it, none
 * for backups and share links.
 * @throws Error for another key, another context or tampered data
 */
export async function legacyUnseal(key: CryptoKey, sealed: LegacySealed, context = ''): Promise<string> {
  try {
    const plain = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toBytes(sealed.iv),
        ...(context ? { additionalData: utf8.encode(context) } : {}),
      },
      key,
      toBytes(sealed.data)
    )
    return new TextDecoder('utf-8', { fatal: true }).decode(plain)
  } catch {
    throw new Error('Decryption failed. Wrong password or corrupted data.')
  }
}

/** Seals `text` under a 1.12 key, as 1.12 did; only for the bridge record (see above). */
export async function legacySeal(key: CryptoKey, text: string, context: string): Promise<LegacySealed> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH))
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: utf8.encode(context) },
    key,
    utf8.encode(text)
  )
  return { iv: toBase64(iv), data: toBase64(new Uint8Array(data)) }
}

/** Whether `value` is a payload 1.12 encrypted under a password (backup, share link). */
export function isLegacyPayload(value: unknown): value is LegacyPayload {
  if (!isLegacySealed(value)) return false
  const { salt, iterations } = value as LegacyPayload
  return typeof salt === 'string' && (iterations === undefined || typeof iterations === 'number')
}

/**
 * Decrypts a backup or share link of 1.12 and earlier with its password.
 * @throws Error for a wrong password, tampered data or a round count above the limit
 */
export async function legacyDecrypt(payload: LegacyPayload, password: string): Promise<string> {
  const iterations = payload.iterations ?? LEGACY_DEFAULT_ITERATIONS
  if (!isAcceptedIterations(iterations)) throw new Error('Unsupported key derivation cost')
  let key: CryptoKey
  try {
    key = await legacyDeriveKey(password, payload.salt, iterations)
  } catch {
    throw new Error('Decryption failed. Wrong password or corrupted data.')
  }
  return legacyUnseal(key, payload)
}
