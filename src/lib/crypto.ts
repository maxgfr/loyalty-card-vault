import type { EncryptedPayload } from '../types'
import type { KdfRequest, KdfResponse } from './kdf.worker'
import { ARGON2, FORMAT_VERSION, LABELS, label } from './crypto-format'

export { ARGON2, FORMAT_VERSION, LABELS, label }

/**
 * Every cryptographic operation of the app goes through pqbox (https://github.com/maxgfr/pqbox),
 * compiled to WebAssembly:
 * - keys from passwords: Argon2id (`passwordDeriveKey`), from a random salt kept with the data,
 *   with the costs of the format version (pqbox's defaults: 64 MiB, 3 passes, 1 lane);
 * - encryption: XChaCha20-Poly1305 with a random 192-bit nonce and a label
 *   `loyalty-card-vault/v2/<purpose>` (e.g. with the card id) authenticated with it. A sealed value is pqbox's ciphertext object (header, nonce,
 *   ciphertext, tag), in base64;
 * - the passkey's key: HKDF-SHA-256 of its PRF output;
 * - random vault keys and share passwords: pqbox's generator (the browser's CSPRNG).
 *
 * pqbox (about 1 MB with its WebAssembly) is loaded on first use, in its own chunk, and Argon2id
 * runs in a worker so the page stays responsive while a key is derived.
 */

type Pqbox = typeof import('pqbox')

let loading: Promise<Pqbox> | null = null

/**
 * pqbox, loaded once. A failed load (offline before the chunk was cached, a storage hiccup) is not
 * kept: the next call tries again, and the failure is never taken for a wrong key.
 */
function pqbox(): Promise<Pqbox> {
  loading ??= import('pqbox').catch((error: unknown) => {
    loading = null
    throw error
  })
  return loading
}

const DECRYPTION_FAILED = 'Decryption failed. Wrong password or corrupted data.'

/**
 * The data does not open under this key and label: another key, another label, tampered or
 * malformed data. Only this error says "not this key": anything else (pqbox failing to load) is
 * another error, on which nothing may be decided, let alone deleted.
 */
export class DecryptionError extends Error {
  constructor() {
    super(DECRYPTION_FAILED)
    this.name = 'DecryptionError'
  }
}

/**
 * A key that was cleared (all zeros) was about to be used: a bug, never a wrong key. Nothing is
 * sealed or wrapped under it, and nothing is decided on it (it is not a DecryptionError).
 */
export class KeyClearedError extends Error {
  constructor() {
    super('A cleared key was about to be used')
    this.name = 'KeyClearedError'
  }
}

/** @throws KeyClearedError when `key` holds only zeros (cleared by `wipe`) */
function assertNotCleared(key: Uint8Array): void {
  if (key.every(byte => byte === 0)) throw new KeyClearedError()
}

/** Overwrites key material held in `buffers` with zeros, once it is no longer needed. */
export function wipe(...buffers: Array<Uint8Array | ArrayBuffer | null | undefined>): void {
  for (const buffer of buffers) {
    if (!buffer) continue
    try {
      ;(buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)).fill(0)
    } catch {
      // A detached buffer holds nothing any more
    }
  }
}

const KEY_LENGTH = 32

const utf8 = new TextEncoder()

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  return bytesToBase64(new Uint8Array(buffer))
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  return base64ToBytes(base64).buffer
}

/** A 256-bit key (vault, passkey or password key), as bytes. */
export type Key = Uint8Array

/** Whether `value` is a key's 32 bytes. */
export function isKey(value: unknown): value is Key {
  return ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === '[object Uint8Array]' && value.byteLength === KEY_LENGTH
}

/** A key read back from storage, as this page's own bytes; null for anything else. */
export function asKey(value: unknown): Key | null {
  return isKey(value) ? new Uint8Array(value) : null
}

/** A fresh random vault key. */
export async function randomKey(): Promise<Key> {
  return (await pqbox()).generateKey()
}

/** A fresh random salt (16 bytes) for a key derived from a password, in base64. */
export async function newSalt(): Promise<string> {
  return bytesToBase64((await pqbox()).passwordGenerateSalt())
}

/** Argon2id in a worker, so that the page keeps responding. */
function deriveInWorker(request: KdfRequest): Promise<Key> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./kdf.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<KdfResponse>) => {
      worker.terminate()
      if ('key' in event.data) resolve(event.data.key)
      else reject(new Error(event.data.error))
    }
    worker.onerror = event => {
      worker.terminate()
      reject(new Error(event.message || 'Key derivation failed'))
    }
    worker.postMessage(request)
  })
}

/** The key Argon2id derives from `password` and `salt` (base64), with the format's costs. */
export async function deriveKeyFromPassword(password: string, salt: string): Promise<Key> {
  const request: KdfRequest = { password, salt: base64ToBytes(salt) }
  if (typeof Worker !== 'undefined') return deriveInWorker(request)
  const { passwordDeriveKey } = await pqbox()
  return passwordDeriveKey(password, request.salt, ARGON2)
}

/** The key a passkey's PRF output (WebAuthn `prf` extension) seals the vault key with. */
export async function keyFromPrf(prfOutput: ArrayBuffer): Promise<Key> {
  const { hkdfSha256 } = await pqbox()
  return hkdfSha256(new Uint8Array(prfOutput), { info: utf8.encode(LABELS.passkeyPrf), length: KEY_LENGTH })
}

/** A string sealed with a key: pqbox's XChaCha20-Poly1305 ciphertext object, in base64. */
export interface SealedData {
  data: string
}

/** Seals `text` under `key`. `context` (a `label(...)`) is authenticated, not encrypted. */
export async function seal(key: Key, text: string, context: string): Promise<SealedData> {
  const { encrypt: aeadEncrypt } = await pqbox()
  // Checked once nothing is awaited any more: what is sealed is what was checked
  assertNotCleared(key)
  return { data: bytesToBase64(aeadEncrypt(key, utf8.encode(text), { aad: utf8.encode(context) })) }
}

/**
 * Opens what `seal` produced.
 * @throws DecryptionError for another key, another context or tampered data; the loading error
 * when pqbox cannot be loaded
 */
export async function unseal(key: Key, sealed: SealedData, context: string): Promise<string> {
  const { decrypt: aeadDecrypt } = await pqbox()
  assertNotCleared(key)
  try {
    const plain = aeadDecrypt(key, base64ToBytes(sealed.data), { aad: utf8.encode(context) })
    return new TextDecoder('utf-8', { fatal: true }).decode(plain)
  } catch {
    throw new DecryptionError()
  }
}

/** Seals `key` under `wrappingKey` (a password's key, a passkey's key). */
export async function wrapKey(wrappingKey: Key, key: Key, context: string): Promise<SealedData> {
  // `key` is read here, before anything is awaited; `wrappingKey` is checked by `seal`
  assertNotCleared(key)
  return seal(wrappingKey, bytesToBase64(key), context)
}

/**
 * Opens what `wrapKey` sealed.
 * @throws DecryptionError for another key, another context, tampered data or no key
 */
export async function unwrapKey(wrappingKey: Key, wrapped: SealedData, context: string): Promise<Key> {
  const key = base64ToBytes(await unseal(wrappingKey, wrapped, context))
  if (!isKey(key)) {
    wipe(key)
    throw new DecryptionError()
  }
  return key
}

/** Encrypts `text` under a key Argon2id derives from `password` and a new salt. */
export async function encrypt(text: string, password: string, context: string): Promise<EncryptedPayload> {
  const salt = await newSalt()
  const key = await deriveKeyFromPassword(password, salt)
  try {
    return { v: FORMAT_VERSION, salt, ...(await seal(key, text, context)) }
  } finally {
    wipe(key)
  }
}

/**
 * Decrypts what `encrypt` produced.
 * @throws Error for another format version, a wrong password, another context or tampered data
 */
export async function decrypt(payload: EncryptedPayload, password: string, context: string): Promise<string> {
  if (payload.v !== FORMAT_VERSION) throw new Error('Unsupported format version')
  let key: Key
  try {
    key = await deriveKeyFromPassword(password, payload.salt)
  } catch {
    throw new Error(DECRYPTION_FAILED)
  }
  try {
    return await unseal(key, payload, context)
  } finally {
    wipe(key)
  }
}

/**
 * Generate a unique ID (not a secret: a record key, also authenticated with the card)
 */
export function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`
}

/** Uppercase letters and digits without the ambiguous 0, O, 1 and I: 32 symbols, 5 bits each. */
export const PASSWORD_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/**
 * Generate a random password (alphanumeric, no ambiguous characters). 32 characters, and 256 is a
 * multiple of 32: every random byte maps to one without bias, so each character carries 5 bits.
 * At most 32 characters (one per byte of a random key).
 */
export async function generatePassword(length: number = 8): Promise<string> {
  if (!Number.isInteger(length) || length < 1 || length > KEY_LENGTH) throw new Error('Invalid password length')
  const random = await randomKey()
  let password = ''
  for (let i = 0; i < length; i++) {
    password += PASSWORD_CHARS[random[i] % PASSWORD_CHARS.length]
  }
  wipe(random)
  return password
}
