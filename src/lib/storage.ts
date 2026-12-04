import { openDB, type IDBPDatabase } from 'idb'
import type { LoyaltyCard, AppSettings } from '../types'
import {
  arrayBufferToBase64,
  base64ToArrayBuffer,
  base64ToBytes,
  bytesToBase64,
  deriveKeyFromPassword,
  asKey,
  isKey,
  keyFromPrf,
  LABELS,
  newSalt,
  randomKey,
  seal,
  unseal,
  unwrapKey,
  wrapKey,
  type Key,
  type SealedData,
} from './crypto'
import {
  isAcceptedIterations,
  isCryptoKey,
  isLegacySealed,
  legacyDeriveKey,
  legacyImportKey,
  legacyKeyFromPrf,
  legacySeal,
  legacyUnseal,
  type LegacySealed,
} from './legacy-crypto'
import { createPasskey, getPrfOutput } from './passkey'
import { sortByRecentUse } from './card-order'

/**
 * The vault, in IndexedDB. Every card is sealed with XChaCha20-Poly1305 (pqbox) under the vault's
 * data key: 256 random bits, kept in memory only while the vault is unlocked. The data key is
 * stored only wrapped, once per way in:
 * - the master password: under the key Argon2id derives from it (64 MiB, 3 passes, the costs of
 *   the format version) and the salt of the vault record (`wrapped`);
 * - a passkey (Touch ID, Face ID, fingerprint): under HKDF-SHA-256 of the passkey's PRF output,
 *   which only the authenticator gives back, after user verification (the `passkey` record);
 * - "don't ask on this device", and the vault without a lock: the data key itself, in IndexedDB
 *   (`vaultDeviceKey`). Anyone holding the device, and any script of the origin, can then read it.
 * IndexedDB belongs to the origin, which every maxgfr.github.io app shares: without a way in, what
 * they can read is ciphertext. The last way in can never be removed.
 *
 * Earlier formats are read, never refused, and moved to this one without losing anything:
 * - 1.12 and earlier (format version 1: PBKDF2-SHA256, AES-GCM, a vault key derived from the
 *   password or random, a non-extractable WebCrypto device key). The first unlock, whichever way
 *   (password, passkey or device key), decrypts every card with the 1.12 key and writes, in one
 *   transaction, every card sealed under a new data key, the new vault record, the passkey record
 *   (when the passkey was used) and the device key (when there was one). If anything fails,
 *   nothing changes. A record that cannot be decrypted is left as it is, never deleted.
 *   A way in that was not used keeps working: the data key is also sealed under the 1.12 key (the
 *   vault record's `bridge`, AES-GCM as 1.12 sealed everything), so the password still opens the
 *   vault through PBKDF2 (`kdf: 'pbkdf2-sha256'`) until it is typed once, which wraps the data key
 *   under Argon2id instead, and a 1.12 passkey record still opens it until it is used once, which
 *   seals the data key under the passkey again. The bridge goes as soon as no 1.12 way in is left.
 * - 1.13.0 and 1.13.1 (format version 2 without a data key: the password's Argon2id key sealed
 *   the cards itself, and the device key was kept under `deviceKey`): read as they are.
 */

const DB_NAME = 'loyalty-card-vault'
const DB_VERSION = 1
const CARDS_STORE = 'cards'
const SETTINGS_STORE = 'settings'
const VAULT_KEY = 'vault'
/** Sealed under the vault key to recognise the right key, even with no cards. */
const CHECK_TEXT = 'loyalty-card-vault'
const CHECK_CONTEXT = LABELS.vaultCheck
const PASSKEY_KEY = 'passkey'
const PASSKEY_CONTEXT = LABELS.passkey
/** The data key, wrapped under the password's Argon2id key. */
const WRAPPED_KEY_CONTEXT = LABELS.vaultKey
/** The data key, sealed under the 1.12 key for the ways in still in that format. */
const BRIDGE_CONTEXT = LABELS.legacyBridge
/**
 * The data key's bytes ("don't ask on this device", no lock). A name of its own: 1.12 deletes a
 * `deviceKey` it cannot use, so going back to 1.12 would lose the only way into a vault without a
 * lock. 1.12 never reads this one.
 */
const DEVICE_KEY = 'vaultDeviceKey'
/** 1.12: a non-extractable CryptoKey; 1.13: the key's bytes. Read, then replaced by DEVICE_KEY. */
const LEGACY_DEVICE_KEY = 'deviceKey'
/** The contexts 1.12 sealed its check, passkey record and cards with. */
const LEGACY_CHECK_CONTEXT = 'vault-check'
const LEGACY_PASSKEY_CONTEXT = 'vault-passkey'

/** What the settings store keeps about the vault: never the password, never the key in clear. */
export type VaultMeta = PasswordVaultMeta | BridgedPasswordVaultMeta | PasskeyVaultMeta

interface VaultMetaBase {
  version: 2
  /** CHECK_TEXT sealed under the data key */
  check: SealedData
  /** The data key (base64) sealed under the 1.12 key, while a 1.12 way in is left */
  bridge?: LegacySealed
}

/** The password's key is Argon2id(password, salt), with the costs of format version 2 (never stored). */
export interface PasswordVaultMeta extends VaultMetaBase {
  kdf: 'argon2id'
  /** Base64 of the random salt */
  salt: string
  /** The data key (base64), sealed under the password's key. Absent in 1.13: that key is the data key */
  wrapped?: SealedData
}

/**
 * Migrated from 1.12 by the passkey or the device key: the password still derives the 1.12 key
 * (PBKDF2-SHA256 with this salt and round count), which opens the bridge. Typed once, it moves to
 * Argon2id.
 */
export interface BridgedPasswordVaultMeta extends VaultMetaBase {
  kdf: 'pbkdf2-sha256'
  salt: string
  iterations: number
  bridge: LegacySealed
}

/** No password: only the passkey, or the device key, opens the vault. */
export interface PasskeyVaultMeta extends VaultMetaBase {
  kdf: 'none'
}

/** The 1.12 vault record (format version 1). */
interface LegacyVaultMeta {
  version: 1
  kdf: 'PBKDF2-SHA256' | 'none'
  iterations?: number
  salt?: string
  check: LegacySealed
}

/** A passkey that opens the vault: the data key, sealed under HKDF of its PRF output. */
export interface PasskeyRecord {
  version: 2
  /** Base64 of the credential's raw id */
  credentialId: string
  /** Base64 of the salt the PRF is evaluated with */
  prfSalt: string
  wrapped: SealedData
}

/** The 1.12 passkey record: the 1.12 key's raw bytes, sealed with AES-GCM under HKDF of the PRF output. */
interface LegacyPasskeyRecord {
  version: 1
  credentialId: string
  prfSalt: string
  wrapped: LegacySealed
}

type AnyPasskeyRecord = PasskeyRecord | LegacyPasskeyRecord

/** A card as stored: sealed under the data key, its id authenticated with it. */
export interface SealedCard extends SealedData {
  v: 2
}

/** A card as 1.12 stored it: AES-GCM under the 1.12 key. */
interface LegacySealedCard extends LegacySealed {
  v: 1
}

/** Also what earlier versions left: cards in clear, or sealed in a format this one migrates. */
type StoredCard = SealedCard | LegacySealedCard | LoyaltyCard | Record<string, unknown>

interface CardVaultDB {
  cards: {
    key: string
    value: StoredCard
  }
  settings: {
    key: string
    value: AppSettings | string | boolean | number | VaultMeta | LegacyVaultMeta | AnyPasskeyRecord | Key | CryptoKey
  }
}

export type VaultState = 'none' | 'locked' | 'unlocked'

export class WrongPasswordError extends Error {
  constructor() {
    super('Wrong password')
    this.name = 'WrongPasswordError'
  }
}

export class VaultLockedError extends Error {
  constructor() {
    super('The vault is locked')
    this.name = 'VaultLockedError'
  }
}

/** The passkey was found, but what it unseals is not this vault's key (vault erased and set up again). */
export class PasskeyMismatchError extends Error {
  constructor() {
    super('This passkey does not open the vault')
    this.name = 'PasskeyMismatchError'
  }
}

/** The vault record is in a format this version does not know: nothing is read or written. */
export class UnsupportedVaultError extends Error {
  constructor() {
    super('This vault was written by a newer version of the app')
    this.name = 'UnsupportedVaultError'
  }
}

/** Another tab changed the vault while this one was moving it to the new format: nothing was written. */
export class VaultChangedError extends Error {
  constructor() {
    super('The vault changed in another tab: try again')
    this.name = 'VaultChangedError'
  }
}

let dbInstance: IDBPDatabase<CardVaultDB> | null = null
/**
 * The unlocked vault: its data key (memory only) and record, and the key from the passkey's PRF
 * output once the passkey was used, to seal the data key again without a second prompt.
 */
interface Session {
  key: Key
  meta: VaultMeta
  prfKey?: Key
}
let session: Session | null = null

async function initDB(): Promise<IDBPDatabase<CardVaultDB>> {
  if (dbInstance) {
    return dbInstance
  }

  dbInstance = await openDB<CardVaultDB>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(CARDS_STORE)) {
        db.createObjectStore(CARDS_STORE)
      }
      if (!db.objectStoreNames.contains(SETTINGS_STORE)) {
        db.createObjectStore(SETTINGS_STORE)
      }
    },
    // Another tab deleting the database (reset): let it, and reopen next time.
    blocking() {
      dbInstance?.close()
      dbInstance = null
    },
  })

  return dbInstance
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isSealed(value: StoredCard): value is SealedCard {
  return 'v' in value && value.v === 2 && typeof value.data === 'string'
}

function isLegacySealedCard(value: StoredCard): value is LegacySealedCard {
  return 'v' in value && value.v === 1 && isLegacySealed(value)
}

function isPlainCard(value: StoredCard): value is LoyaltyCard {
  return 'id' in value && 'barcodeData' in value
}

function cardContext(id: string): string {
  return LABELS.card(id)
}

function unlocked(): Session {
  if (!session) throw new VaultLockedError()
  return session
}

async function sealCard(key: Key, card: LoyaltyCard): Promise<SealedCard> {
  return { v: 2, ...(await seal(key, JSON.stringify(card), cardContext(card.id))) }
}

function hasPasswordMeta(meta: VaultMeta): meta is PasswordVaultMeta | BridgedPasswordVaultMeta {
  return meta.kdf === 'argon2id' || meta.kdf === 'pbkdf2-sha256'
}

/** A password vault record: the data key wrapped under the key Argon2id derives from `password`. */
async function passwordMeta(key: Key, password: string, check: SealedData): Promise<PasswordVaultMeta> {
  const salt = await newSalt()
  const passwordKey = await deriveKeyFromPassword(password, salt)
  return {
    version: 2,
    kdf: 'argon2id',
    salt,
    wrapped: await wrapKey(passwordKey, key, WRAPPED_KEY_CONTEXT),
    check,
  }
}

function checkFor(key: Key): Promise<SealedData> {
  return seal(key, CHECK_TEXT, CHECK_CONTEXT)
}

/** `meta` without its bridge, unless a 1.12 way in is left (the password, or `record`). */
function pruneBridge(meta: VaultMeta, record: AnyPasskeyRecord | undefined): VaultMeta {
  if (meta.kdf === 'pbkdf2-sha256' || record?.version === 1 || !meta.bridge) return meta
  const rest = { ...meta }
  delete rest.bridge
  return rest
}

/**
 * The session, its vault record without a bridge nothing needs any more (left by a move that could
 * not write it away). Failing to write it changes nothing: the bridge only opens the same key.
 */
async function withoutStaleBridge(opened: Session): Promise<Session> {
  const pruned = pruneBridge(opened.meta, await getPasskeyRecord())
  if (pruned === opened.meta) return opened
  try {
    await writeAll([{ store: SETTINGS_STORE, key: VAULT_KEY, value: pruned }], opened.meta)
    return { ...opened, meta: pruned }
  } catch (error) {
    console.error('Failed to remove the bridge to the 1.12 key:', error)
    return opened
  }
}

type Write =
  /** `undefined` deletes the key */
  | { store: typeof CARDS_STORE; key: string; value: StoredCard | undefined }
  /** `undefined` deletes the key */
  | { store: typeof SETTINGS_STORE; key: string; value: CardVaultDB['settings']['value'] | undefined }

function sameRecord(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * Applies every write in one transaction, in order: all or nothing. Encrypt before calling: a
 * transaction cannot wait on anything else (loading pqbox, deriving a key) without committing early.
 * With `expectedMeta`, the vault record is read first in the same transaction: if another tab
 * changed it, nothing is written (VaultChangedError).
 * @throws the first refused write (nothing is changed then)
 */
async function writeAll(writes: Write[], expectedMeta?: unknown): Promise<void> {
  const db = await initDB()
  const tx = db.transaction([CARDS_STORE, SETTINGS_STORE], 'readwrite')
  // Its failure is handled below, once every write has settled.
  tx.done.catch(() => {})
  const cards = tx.objectStore(CARDS_STORE)
  const settings = tx.objectStore(SETTINGS_STORE)
  const abort = (reason: unknown): never => {
    try {
      tx.abort()
    } catch {
      // Already aborted by the browser
    }
    throw reason
  }
  if (expectedMeta !== undefined && !sameRecord(await settings.get(VAULT_KEY), expectedMeta)) {
    abort(new VaultChangedError())
  }
  // A put can also throw at once (e.g. DataCloneError): count that as a refused write too.
  const attempt = (write: Write): Promise<unknown> => {
    try {
      const store = write.store === CARDS_STORE ? cards : settings
      return write.value === undefined ? store.delete(write.key) : store.put(write.value, write.key)
    } catch (error) {
      return Promise.reject(error)
    }
  }
  const results = await Promise.allSettled(writes.map(attempt))
  const refused = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
  // Any write refused: roll every one back.
  if (refused) abort(refused.reason)
  await tx.done
}

/**
 * The writes that seal the cards an earlier version left in clear text. Nothing else is touched:
 * a record this version cannot read stays as it is.
 */
async function sealPlainCards(key: Key): Promise<Write[]> {
  const db = await initDB()
  const plain = (await db.getAll(CARDS_STORE)).filter(isPlainCard)
  return Promise.all(
    plain.map(async card => ({ store: CARDS_STORE, key: card.id, value: await sealCard(key, card) }) as const)
  )
}

/** A new passkey, and the record that seals the data key under its PRF output. */
async function registerPasskey(key: Key): Promise<{ record: PasskeyRecord; prfKey: Key }> {
  const prfSalt = crypto.getRandomValues(new Uint8Array(32)).buffer
  const { credentialId, prfOutput } = await createPasskey(prfSalt)
  const prfKey = await keyFromPrf(prfOutput)
  return { record: await passkeyRecord(credentialId, arrayBufferToBase64(prfSalt), prfKey, key), prfKey }
}

async function passkeyRecord(credentialId: string, prfSalt: string, prfKey: Key, key: Key): Promise<PasskeyRecord> {
  return { version: 2, credentialId, prfSalt, wrapped: await wrapKey(prfKey, key, PASSKEY_CONTEXT) }
}

/** What the passkey's PRF output opens: the data key (version 2), or the 1.12 key (version 1). */
type PasskeyOpening =
  | { version: 2; prfKey: Key; key: Key }
  | { version: 1; prfOutput: ArrayBuffer; legacyKey: CryptoKey }

/** Asks for the passkey and opens `record` with its PRF output. @throws PasskeyMismatchError */
async function promptPasskey(record: AnyPasskeyRecord): Promise<PasskeyOpening> {
  const prfOutput = await getPrfOutput(record.credentialId, base64ToArrayBuffer(record.prfSalt))
  if (record.version === 1) {
    try {
      const raw = base64ToBytes(await legacyUnseal(await legacyKeyFromPrf(prfOutput), record.wrapped, LEGACY_PASSKEY_CONTEXT))
      return { version: 1, prfOutput, legacyKey: await legacyImportKey(raw) }
    } catch {
      throw new PasskeyMismatchError()
    }
  }
  const prfKey = await keyFromPrf(prfOutput)
  try {
    return { version: 2, prfKey, key: await unwrapKey(prfKey, record.wrapped, PASSKEY_CONTEXT) }
  } catch {
    throw new PasskeyMismatchError()
  }
}

type StoredMeta =
  | { format: 2; meta: VaultMeta }
  | { format: 1; meta: LegacyVaultMeta }
  | { format: 'unknown' }

function isSealedData(value: unknown): value is SealedData {
  return isObject(value) && typeof value.data === 'string'
}

function parseMeta(value: unknown): StoredMeta {
  if (!isObject(value)) return { format: 'unknown' }
  if (value.version === 2 && isSealedData(value.check)) {
    const bridgeOk = value.bridge === undefined || isLegacySealed(value.bridge)
    if (value.kdf === 'none' && bridgeOk) return { format: 2, meta: value as unknown as PasskeyVaultMeta }
    if (
      value.kdf === 'argon2id' &&
      typeof value.salt === 'string' &&
      (value.wrapped === undefined || isSealedData(value.wrapped)) &&
      bridgeOk
    ) {
      return { format: 2, meta: value as unknown as PasswordVaultMeta }
    }
    if (
      value.kdf === 'pbkdf2-sha256' &&
      typeof value.salt === 'string' &&
      typeof value.iterations === 'number' &&
      isLegacySealed(value.bridge)
    ) {
      return { format: 2, meta: value as unknown as BridgedPasswordVaultMeta }
    }
  }
  if (value.version === 1 && isLegacySealed(value.check)) {
    if (value.kdf === 'none') return { format: 1, meta: value as unknown as LegacyVaultMeta }
    if (value.kdf === 'PBKDF2-SHA256' && typeof value.salt === 'string' && typeof value.iterations === 'number') {
      return { format: 1, meta: value as unknown as LegacyVaultMeta }
    }
  }
  return { format: 'unknown' }
}

/** The vault record as stored (any format), or undefined when there is no vault. */
async function readRawMeta(): Promise<unknown> {
  const db = await initDB()
  return db.get(SETTINGS_STORE, VAULT_KEY)
}

async function readMeta(): Promise<StoredMeta | undefined> {
  const raw = await readRawMeta()
  return raw === undefined ? undefined : parseMeta(raw)
}

/** The vault record when it is in the current format. */
async function getVaultMeta(): Promise<VaultMeta | undefined> {
  const stored = await readMeta()
  return stored?.format === 2 ? stored.meta : undefined
}

/** Whether `key` is the vault's data key. */
async function opensVault(key: Key, meta: VaultMeta): Promise<boolean> {
  try {
    return (await unseal(key, meta.check, CHECK_CONTEXT)) === CHECK_TEXT
  } catch {
    return false
  }
}

/** Whether `legacyKey` is the key of a 1.12 vault. */
async function opensLegacyVault(legacyKey: CryptoKey, meta: LegacyVaultMeta): Promise<boolean> {
  try {
    return (await legacyUnseal(legacyKey, meta.check, LEGACY_CHECK_CONTEXT)) === CHECK_TEXT
  } catch {
    return false
  }
}

/** The data key a 1.12 key opens through the bridge, when it is this vault's; null otherwise. */
async function keyFromBridge(legacyKey: CryptoKey, meta: VaultMeta): Promise<Key | null> {
  if (!meta.bridge) return null
  try {
    const key = base64ToBytes(await legacyUnseal(legacyKey, meta.bridge, BRIDGE_CONTEXT))
    return isKey(key) && (await opensVault(key, meta)) ? key : null
  } catch {
    return null
  }
}

async function getPasskeyRecord(): Promise<AnyPasskeyRecord | undefined> {
  const db = await initDB()
  const record = await db.get(SETTINGS_STORE, PASSKEY_KEY)
  if (
    !isObject(record) ||
    typeof record.credentialId !== 'string' ||
    typeof record.prfSalt !== 'string'
  ) {
    return undefined
  }
  if (record.version === 2 && isSealedData(record.wrapped)) return record as unknown as PasskeyRecord
  if (record.version === 1 && isLegacySealed(record.wrapped)) return record as unknown as LegacyPasskeyRecord
  return undefined
}

/** How a 1.12 vault was opened, for the migration. */
type LegacyWayIn =
  | { by: 'password'; password: string }
  | { by: 'passkey'; record: LegacyPasskeyRecord; prfOutput: ArrayBuffer }
  | { by: 'device' }

/**
 * Moves a 1.12 vault, opened with `legacyKey`, to the current format: a new data key, every card
 * the 1.12 key opens (or left in clear) sealed under it, the vault record, the passkey record when
 * the passkey opened it, the device key when there is one, all in one transaction, guarded against
 * another tab changing the vault meanwhile. A record that cannot be decrypted is left as it is.
 * The 1.12 records are replaced only by that transaction: if it fails, nothing changes and the 1.12
 * vault opens as before.
 * @returns the unlocked session
 */
async function migrateLegacyVault(old: LegacyVaultMeta, legacyKey: CryptoKey, way: LegacyWayIn): Promise<Session> {
  const db = await initDB()
  const key = await randomKey()
  const writes: Write[] = []

  for (const id of await db.getAllKeys(CARDS_STORE)) {
    const value = await db.get(CARDS_STORE, id)
    if (!isObject(value)) continue
    let card: LoyaltyCard | null = null
    if (isLegacySealedCard(value)) {
      try {
        card = JSON.parse(await legacyUnseal(legacyKey, value, `card:${String(id)}`)) as LoyaltyCard
      } catch {
        // Not readable with this key (tampered, moved, or sealed by another vault): kept as is.
        console.error(`Card ${String(id)} could not be decrypted: left as it is`)
      }
    } else if (isPlainCard(value)) {
      card = value
    }
    // A card is sealed under its own id: one without an id cannot be written, and stays as it was
    if (card && typeof card.id === 'string' && card.id) {
      writes.push({ store: CARDS_STORE, key: card.id, value: await sealCard(key, card) })
    }
  }

  const check = await checkFor(key)
  const record = await getPasskeyRecord()
  const passwordStays = old.kdf === 'PBKDF2-SHA256' && way.by !== 'password'
  const legacyPasskeyStays = record?.version === 1 && way.by !== 'passkey'
  const bridge =
    passwordStays || legacyPasskeyStays ? await legacySeal(legacyKey, bytesToBase64(key), BRIDGE_CONTEXT) : undefined

  let meta: VaultMeta
  if (old.kdf === 'PBKDF2-SHA256' && way.by === 'password') {
    meta = await passwordMeta(key, way.password, check)
  } else if (old.kdf === 'PBKDF2-SHA256' && bridge) {
    meta = { version: 2, kdf: 'pbkdf2-sha256', salt: old.salt!, iterations: old.iterations!, check, bridge }
  } else {
    meta = { version: 2, kdf: 'none', check }
  }
  if (bridge && meta.kdf !== 'pbkdf2-sha256') meta = { ...meta, bridge }
  writes.push({ store: SETTINGS_STORE, key: VAULT_KEY, value: meta })

  let prfKey: Key | undefined
  if (way.by === 'passkey') {
    prfKey = await keyFromPrf(way.prfOutput)
    const upgraded = await passkeyRecord(way.record.credentialId, way.record.prfSalt, prfKey, key)
    writes.push({ store: SETTINGS_STORE, key: PASSKEY_KEY, value: upgraded })
  }

  const deviceKey = await db.get(SETTINGS_STORE, LEGACY_DEVICE_KEY)
  if (way.by === 'device' || (isCryptoKey(deviceKey) && (await opensLegacyVault(deviceKey, old)))) {
    writes.push({ store: SETTINGS_STORE, key: DEVICE_KEY, value: key })
    writes.push({ store: SETTINGS_STORE, key: LEGACY_DEVICE_KEY, value: undefined })
  }

  await writeAll(writes, old)
  return { key, meta, prfKey }
}

/**
 * Opens the vault with the key kept on this device, if any: the data key's bytes, or a 1.12 device
 * key (through the bridge), which is then replaced by the data key. A key of bytes that does not
 * open this vault is forgotten; a 1.12 key never is.
 */
async function openWithDeviceKey(meta: VaultMeta): Promise<Session | null> {
  const db = await initDB()
  const stored = await db.get(SETTINGS_STORE, DEVICE_KEY)
  if (stored !== undefined) {
    const key = asKey(stored)
    if (key && (await opensVault(key, meta))) return { key, meta }
    await db.delete(SETTINGS_STORE, DEVICE_KEY)
  }

  const legacy = await db.get(SETTINGS_STORE, LEGACY_DEVICE_KEY)
  if (legacy === undefined) return null
  let key: Key | null = null
  if (isCryptoKey(legacy)) {
    key = await keyFromBridge(legacy, meta)
  } else {
    // 1.13 kept the key's bytes under this name
    key = asKey(legacy)
    if (!key || !(await opensVault(key, meta))) {
      await db.delete(SETTINGS_STORE, LEGACY_DEVICE_KEY)
      return null
    }
  }
  if (!key) return null
  try {
    await writeAll([
      { store: SETTINGS_STORE, key: DEVICE_KEY, value: key },
      { store: SETTINGS_STORE, key: LEGACY_DEVICE_KEY, value: undefined },
    ])
  } catch (error) {
    // The earlier key still opens the vault next time
    console.error('Failed to move the device key:', error)
  }
  return { key, meta }
}

/**
 * Whether a vault exists, and whether this page holds its key. A key kept on this device
 * ("don't ask on this device", no lock) unlocks the vault here; a 1.12 vault it opens is moved to
 * the current format on the way.
 * @throws when a 1.12 vault opened with its device key could not be moved (nothing changed then)
 */
export async function getVaultState(): Promise<VaultState> {
  if (session) return 'unlocked'
  const stored = await readMeta()
  if (!stored) return 'none'

  if (stored.format === 1) {
    const db = await initDB()
    const deviceKey = await db.get(SETTINGS_STORE, LEGACY_DEVICE_KEY)
    if (isCryptoKey(deviceKey) && (await opensLegacyVault(deviceKey, stored.meta))) {
      session = await migrateLegacyVault(stored.meta, deviceKey, { by: 'device' })
      return 'unlocked'
    }
    return 'locked'
  }

  if (stored.format === 2) {
    const opened = await openWithDeviceKey(stored.meta)
    if (opened) {
      session = opened
      return 'unlocked'
    }
  }
  // A record of an unknown format is a vault too: never "none", so that no setup replaces it.
  return 'locked'
}

/** Cards an earlier version left in clear text, to be sealed when the vault is created. */
export async function countPlainCards(): Promise<number> {
  const db = await initDB()
  const values = await db.getAll(CARDS_STORE)
  return values.filter(isPlainCard).length
}

async function refuseExistingVault(): Promise<void> {
  if ((await readRawMeta()) !== undefined) throw new Error('A vault already exists')
}

/**
 * Creates the vault with this password, sealing every card left in clear text by an earlier
 * version. The sealed cards replace the plain ones and the vault is recorded in one transaction:
 * if it fails, nothing changes (the plain cards stay) and this throws. Nothing else is removed.
 */
export async function createVault(password: string): Promise<void> {
  await refuseExistingVault()
  const key = await randomKey()
  const meta = await passwordMeta(key, password, await checkFor(key))
  await writeAll([
    ...(await sealPlainCards(key)),
    { store: SETTINGS_STORE, key: VAULT_KEY, value: meta },
    { store: SETTINGS_STORE, key: 'useEncryption', value: true },
  ])
  session = { key, meta }
}

/**
 * Creates the vault with no password: a random key, sealed under a new passkey's PRF output (the
 * system prompt shows). Like `createVault`, plain cards are sealed in the same transaction.
 * @throws PasskeyUnsupportedError, PasskeyCancelledError (nothing is created then)
 */
export async function createVaultWithPasskey(): Promise<void> {
  await refuseExistingVault()
  const key = await randomKey()
  const meta: PasskeyVaultMeta = { version: 2, kdf: 'none', check: await checkFor(key) }
  const { record, prfKey } = await registerPasskey(key)
  await writeAll([
    ...(await sealPlainCards(key)),
    { store: SETTINGS_STORE, key: VAULT_KEY, value: meta },
    { store: SETTINGS_STORE, key: PASSKEY_KEY, value: record },
    { store: SETTINGS_STORE, key: 'useEncryption', value: true },
  ])
  session = { key, meta, prfKey }
}

/**
 * Creates the vault with no lock: a random key, kept on this device as with "don't ask on this
 * device", so that the app opens straight away. A password or a passkey can be added later.
 */
export async function createVaultWithoutLock(): Promise<void> {
  await refuseExistingVault()
  const key = await randomKey()
  const meta: PasskeyVaultMeta = { version: 2, kdf: 'none', check: await checkFor(key) }
  await writeAll([
    ...(await sealPlainCards(key)),
    { store: SETTINGS_STORE, key: VAULT_KEY, value: meta },
    { store: SETTINGS_STORE, key: DEVICE_KEY, value: key },
    { store: SETTINGS_STORE, key: 'useEncryption', value: true },
  ])
  session = { key, meta }
}

async function hasDeviceKey(): Promise<boolean> {
  const db = await initDB()
  return (
    (await db.get(SETTINGS_STORE, DEVICE_KEY)) !== undefined ||
    (await db.get(SETTINGS_STORE, LEGACY_DEVICE_KEY)) !== undefined
  )
}

function forgetDeviceKeyWrites(): Write[] {
  return [
    { store: SETTINGS_STORE, key: DEVICE_KEY, value: undefined },
    { store: SETTINGS_STORE, key: LEGACY_DEVICE_KEY, value: undefined },
  ]
}

/** Whether the key kept on this device is the only way in (no password, no passkey). */
async function deviceKeyIsOnlyWayIn(): Promise<boolean> {
  const stored = await readMeta()
  if (!stored) return false
  if (stored.format === 2 && hasPasswordMeta(stored.meta)) return false
  if (stored.format === 1 && stored.meta.kdf === 'PBKDF2-SHA256') return false
  // An unknown format: keep everything
  return stored.format === 'unknown' || (await getPasskeyRecord()) === undefined
}

/** Whether the vault has a master password (a vault created with a passkey only has none). */
export async function hasPassword(): Promise<boolean> {
  const stored = await readMeta()
  if (stored?.format === 2) return hasPasswordMeta(stored.meta)
  return stored?.format === 1 && stored.meta.kdf === 'PBKDF2-SHA256'
}

/**
 * The data key `password` opens, from the vault record; null for a wrong password.
 * A 1.13 record has no wrapped key: the password's key is the data key.
 */
async function keyFromPassword(meta: VaultMeta, password: string): Promise<Key | null> {
  let key: Key | null = null
  if (meta.kdf === 'argon2id') {
    const passwordKey = await deriveKeyFromPassword(password, meta.salt)
    if (!meta.wrapped) {
      key = passwordKey
    } else {
      try {
        key = await unwrapKey(passwordKey, meta.wrapped, WRAPPED_KEY_CONTEXT)
      } catch {
        return null
      }
    }
  } else if (meta.kdf === 'pbkdf2-sha256') {
    if (!isAcceptedIterations(meta.iterations)) throw new UnsupportedVaultError()
    key = await keyFromBridge(await legacyDeriveKey(password, meta.salt, meta.iterations), meta)
  }
  return key && (await opensVault(key, meta)) ? key : null
}

/**
 * Unlocks the vault with its password. A 1.12 vault is moved to the current format first (see the
 * top of this module), and a password still in the 1.12 format moves to Argon2id.
 * @throws WrongPasswordError (nothing changes), or the failure of the move (nothing changes either)
 */
export async function unlockVault(password: string): Promise<void> {
  const stored = await readMeta()
  if (!stored) throw new Error('No vault to unlock')
  if (stored.format === 'unknown') throw new UnsupportedVaultError()

  if (stored.format === 1) {
    const old = stored.meta
    if (old.kdf !== 'PBKDF2-SHA256') throw new Error('This vault has no password')
    if (!isAcceptedIterations(old.iterations)) throw new UnsupportedVaultError()
    const legacyKey = await legacyDeriveKey(password, old.salt!, old.iterations)
    if (!(await opensLegacyVault(legacyKey, old))) throw new WrongPasswordError()
    session = await migrateLegacyVault(old, legacyKey, { by: 'password', password })
    return
  }

  const meta = stored.meta
  if (!hasPasswordMeta(meta)) throw new Error('This vault has no password')
  const key = await keyFromPassword(meta, password)
  if (!key) throw new WrongPasswordError()
  if (meta.kdf === 'argon2id') {
    session = await withoutStaleBridge({ key, meta })
    return
  }
  session = { key, meta }

  // A password still in the 1.12 format, typed at last: wrap the data key under Argon2id, and drop
  // the bridge if nothing needs it any more.
  try {
    const upgraded = pruneBridge(
      { ...(await passwordMeta(key, password, meta.check)), bridge: meta.bridge },
      await getPasskeyRecord()
    )
    await writeAll([{ store: SETTINGS_STORE, key: VAULT_KEY, value: upgraded }], meta)
    session = { key, meta: upgraded }
  } catch (error) {
    // The 1.12 password keeps opening the vault: the move is tried again next time.
    console.error('Failed to move the password to Argon2id:', error)
  }
}

/**
 * Forgets the key, here and on this device ("don't ask on this device" is turned off): the cards
 * stay sealed until the vault is unlocked again. A vault without a lock keeps its device key, its
 * only way in: it opens again on the next launch.
 */
export async function lockVault(): Promise<void> {
  const keep = await deviceKeyIsOnlyWayIn()
  session = null
  if (keep) return
  await writeAll(forgetDeviceKeyWrites())
}

/** Whether a passkey can unlock the vault. */
export async function hasPasskeyUnlock(): Promise<boolean> {
  return (await getPasskeyRecord()) !== undefined
}

/**
 * Registers a passkey that unlocks the vault. With a password, it is asked again to confirm who
 * asks (a password still in the 1.12 format moves to Argon2id on the way).
 * @throws VaultLockedError, WrongPasswordError, PasskeyUnsupportedError, PasskeyCancelledError
 */
export async function enablePasskeyUnlock(password?: string): Promise<void> {
  const current = unlocked()
  let meta = current.meta
  if (!hasPasswordMeta(meta)) {
    if (await getPasskeyRecord()) throw new Error('This vault already opens with its passkey')
  } else {
    const confirmed = password !== undefined && (await keyFromPassword(meta, password))
    if (!confirmed) throw new WrongPasswordError()
    if (meta.kdf === 'pbkdf2-sha256') meta = await passwordMeta(current.key, password, meta.check)
  }

  const { record, prfKey } = await registerPasskey(current.key)
  meta = pruneBridge(meta, record)
  await writeAll(
    [
      { store: SETTINGS_STORE, key: PASSKEY_KEY, value: record },
      { store: SETTINGS_STORE, key: VAULT_KEY, value: meta },
    ],
    current.meta
  )
  session = { ...current, meta, prfKey }
}

/** The writes that seal every card readable under `oldKey` again under `newKey`. */
async function resealCards(oldKey: Key, newKey: Key): Promise<Write[]> {
  const db = await initDB()
  const writes: Write[] = []
  for (const id of await db.getAllKeys(CARDS_STORE)) {
    const value = await db.get(CARDS_STORE, id)
    if (!value) continue
    let card: LoyaltyCard | null = null
    if (isSealed(value)) {
      try {
        card = JSON.parse(await unseal(oldKey, value, cardContext(String(id)))) as LoyaltyCard
      } catch {
        // Unreadable under the current key already: left as is
      }
    } else if (isPlainCard(value)) {
      card = value
    }
    if (card) writes.push({ store: CARDS_STORE, key: String(id), value: await sealCard(newKey, card) })
  }
  return writes
}

/**
 * Unlocks the vault with its passkey (the system prompt shows). A 1.12 vault is moved to the
 * current format first, and a 1.12 passkey record is sealed again under the data key.
 * @throws PasskeyMismatchError, PasskeyUnsupportedError, PasskeyCancelledError, or the failure of
 * the move (nothing changes then)
 */
export async function unlockWithPasskey(): Promise<void> {
  const stored = await readMeta()
  const record = await getPasskeyRecord()
  if (!stored || !record) throw new Error('No passkey to unlock with')
  if (stored.format === 'unknown') throw new UnsupportedVaultError()

  const opening = await promptPasskey(record)
  if (stored.format === 1) {
    if (opening.version !== 1 || record.version !== 1 || !(await opensLegacyVault(opening.legacyKey, stored.meta))) {
      throw new PasskeyMismatchError()
    }
    session = await migrateLegacyVault(stored.meta, opening.legacyKey, {
      by: 'passkey',
      record,
      prfOutput: opening.prfOutput,
    })
    return
  }

  const meta = stored.meta
  if (opening.version === 2) {
    if (!(await opensVault(opening.key, meta))) throw new PasskeyMismatchError()
    session = await withoutStaleBridge({ key: opening.key, meta, prfKey: opening.prfKey })
    return
  }

  // A 1.12 passkey record on a migrated vault: the bridge leads to the data key
  const key = await keyFromBridge(opening.legacyKey, meta)
  if (!key) throw new PasskeyMismatchError()
  const prfKey = await keyFromPrf(opening.prfOutput)
  session = { key, meta, prfKey }
  try {
    const upgraded = await passkeyRecord(record.credentialId, record.prfSalt, prfKey, key)
    const pruned = pruneBridge(meta, upgraded)
    await writeAll(
      [
        { store: SETTINGS_STORE, key: PASSKEY_KEY, value: upgraded },
        { store: SETTINGS_STORE, key: VAULT_KEY, value: pruned },
      ],
      meta
    )
    session = { key, meta: pruned, prfKey }
  } catch (error) {
    // The 1.12 record keeps opening the vault: the move is tried again next time.
    console.error('Failed to move the passkey record:', error)
  }
}

/**
 * Stops unlocking with the passkey. The passkey itself stays in the device's password manager.
 * @throws Error when the passkey is the only way in (no password, no device key)
 */
export async function disablePasskeyUnlock(): Promise<void> {
  const meta = await getVaultMeta()
  // A vault in another format is moved at its next unlock first: its passkey record stays until then
  if (!meta) throw new Error('No vault to change')
  if (!hasPasswordMeta(meta) && !(await hasDeviceKey())) {
    throw new Error('Set a password before turning off the passkey')
  }
  const pruned = pruneBridge(meta, undefined)
  await writeAll(
    [
      { store: SETTINGS_STORE, key: PASSKEY_KEY, value: undefined },
      { store: SETTINGS_STORE, key: VAULT_KEY, value: pruned },
    ],
    meta
  )
  if (session) session = { ...session, meta: pruned }
}

/**
 * Sets the master password (a vault without one) or changes it, a forgotten one included: the
 * vault gets a new data key, and every card is sealed again under it, with the passkey record and
 * the device key, in one transaction (all or nothing), so that nothing the old password opened
 * (an old copy of the vault, an old backup) opens the vault any more. Who asks is confirmed first:
 * with the passkey when there is one (no prompt if it just unlocked the vault), otherwise with the
 * current password.
 * @throws VaultLockedError, WrongPasswordError, PasskeyCancelledError, PasskeyMismatchError
 */
export async function setVaultPassword(newPassword: string, currentPassword?: string): Promise<void> {
  const current = unlocked()
  const record = await getPasskeyRecord()
  let prfKey = current.prfKey
  if (record) {
    // The passkey opens this vault: what it unseals passes the vault's check (no secret is compared)
    let confirmed = false
    if (prfKey && record.version === 2) {
      try {
        confirmed = await opensVault(await unwrapKey(prfKey, record.wrapped, PASSKEY_CONTEXT), current.meta)
      } catch {
        confirmed = false
      }
    }
    if (!confirmed) {
      const opening = await promptPasskey(record)
      const opened = opening.version === 2 ? opening.key : await keyFromBridge(opening.legacyKey, current.meta)
      if (!opened || !(await opensVault(opened, current.meta))) throw new PasskeyMismatchError()
      prfKey = opening.version === 2 ? opening.prfKey : await keyFromPrf(opening.prfOutput)
    }
  } else if (hasPasswordMeta(current.meta)) {
    const confirmed = currentPassword !== undefined && (await keyFromPassword(current.meta, currentPassword))
    if (!confirmed) throw new WrongPasswordError()
  }

  const key = await randomKey()
  const meta = await passwordMeta(key, newPassword, await checkFor(key))
  const writes = await resealCards(current.key, key)
  writes.push({ store: SETTINGS_STORE, key: VAULT_KEY, value: meta })
  if (record && prfKey) {
    writes.push({
      store: SETTINGS_STORE,
      key: PASSKEY_KEY,
      value: await passkeyRecord(record.credentialId, record.prfSalt, prfKey, key),
    })
  }
  if (await hasDeviceKey()) {
    writes.push({ store: SETTINGS_STORE, key: DEVICE_KEY, value: key })
    writes.push({ store: SETTINGS_STORE, key: LEGACY_DEVICE_KEY, value: undefined })
  }
  await writeAll(writes, current.meta)
  session = { key, meta, prfKey }
}

/** Whether the vault key is kept on this device ("don't ask on this device"). */
export async function isDeviceRemembered(): Promise<boolean> {
  return hasDeviceKey()
}

/**
 * "Don't ask on this device": keeps the data key in IndexedDB, so that the app opens unlocked.
 * Off forgets it.
 * @throws VaultLockedError (to turn it on), Error to turn it off when it is the only way in
 */
export async function setRememberDevice(remember: boolean): Promise<void> {
  if (remember) {
    const { key } = unlocked()
    await writeAll([
      { store: SETTINGS_STORE, key: DEVICE_KEY, value: key },
      { store: SETTINGS_STORE, key: LEGACY_DEVICE_KEY, value: undefined },
    ])
  } else {
    if (await deviceKeyIsOnlyWayIn()) throw new Error('Add a password or a passkey before locking the app')
    await writeAll(forgetDeviceKeyWrites())
  }
}

/**
 * What a backup of this vault is sealed with, so that the master password opens it anywhere: the
 * data key, the salt of the password's key and the data key wrapped under it (absent for a 1.13
 * vault, whose password key is the data key). Null for a vault without a password, or whose
 * password is still in the 1.12 format: a backup then needs a password of its own.
 */
export function vaultKdf(): { key: Key; salt: string; wrapped?: string } | null {
  const { key, meta } = unlocked()
  if (meta.kdf !== 'argon2id') return null
  return { key, salt: meta.salt, ...(meta.wrapped ? { wrapped: meta.wrapped.data } : {}) }
}

/**
 * Check if encryption is enabled (a vault exists)
 */
export async function isEncryptionEnabled(): Promise<boolean> {
  return (await readRawMeta()) !== undefined
}

/**
 * Save app settings
 */
export async function saveSettings(settings: AppSettings): Promise<void> {
  const db = await initDB()
  await db.put(SETTINGS_STORE, settings.useEncryption, 'useEncryption')
  await db.put(SETTINGS_STORE, settings.theme, 'theme')
  await db.put(SETTINGS_STORE, settings.defaultBarcodeFormat, 'defaultBarcodeFormat')
  if (settings.lastBackupAt) {
    await db.put(SETTINGS_STORE, settings.lastBackupAt, 'lastBackupAt')
  }
}

/**
 * Get app settings
 * @throws Error if settings don't exist (database is empty)
 */
export async function getSettings(): Promise<AppSettings> {
  const db = await initDB()

  // Check if settings exist by trying to get the useEncryption setting
  const useEncryption = await db.get(SETTINGS_STORE, 'useEncryption')

  // If useEncryption is undefined, settings don't exist - throw error
  if (useEncryption === undefined) {
    throw new Error('Settings not found - database is empty')
  }

  const theme = (await db.get(SETTINGS_STORE, 'theme')) ?? 'auto'
  const defaultBarcodeFormat = (await db.get(SETTINGS_STORE, 'defaultBarcodeFormat')) ?? 'QR_CODE'
  const lastBackupAt = (await db.get(SETTINGS_STORE, 'lastBackupAt')) ?? undefined

  return {
    useEncryption: useEncryption as boolean,
    theme: theme as 'light' | 'dark' | 'auto',
    defaultBarcodeFormat: defaultBarcodeFormat as AppSettings['defaultBarcodeFormat'],
    lastBackupAt: lastBackupAt as number | undefined,
  }
}

/**
 * Save a loyalty card, sealed under the vault key
 * @throws VaultLockedError
 */
export async function saveCard(card: LoyaltyCard): Promise<void> {
  const { key } = unlocked()
  const db = await initDB()
  await db.put(CARDS_STORE, await sealCard(key, card), card.id)
}

/**
 * Get all loyalty cards (most recently used first)
 * @throws VaultLockedError
 */
export async function getAllCards(): Promise<LoyaltyCard[]> {
  const { key } = unlocked()
  try {
    const db = await initDB()
    const ids = await db.getAllKeys(CARDS_STORE)
    const cards: LoyaltyCard[] = []
    const strays: LoyaltyCard[] = []

    for (const id of ids) {
      const value = await db.get(CARDS_STORE, id)
      if (!value) continue
      if (isSealed(value)) {
        try {
          cards.push(JSON.parse(await unseal(key, value, cardContext(String(id)))) as LoyaltyCard)
        } catch {
          // Tampered with, or moved from another id: never shown, left for a backup to recover.
          console.error(`Card ${id} could not be decrypted`)
        }
      } else if (isPlainCard(value)) {
        // Written in clear by an older version still open in another tab: seal it now.
        cards.push(value)
        strays.push(value)
      }
      // A payload sealed under another password by an early version cannot be opened: left as is.
    }

    for (const card of strays) await saveCard(card)

    return sortByRecentUse(cards)
  } catch (error) {
    throw new Error(`Failed to retrieve cards: ${error instanceof Error ? error.message : 'Unknown error'}`)
  }
}

/**
 * Delete a loyalty card
 */
export async function deleteCard(id: string): Promise<void> {
  const db = await initDB()
  await db.delete(CARDS_STORE, id)
}

/**
 * Store cards (restore, Catima or shared import), sealed under the vault key
 * @returns the number of cards stored
 */
export async function importCardsRaw(cards: LoyaltyCard[]): Promise<number> {
  let importedCount = 0
  for (const card of cards) {
    try {
      await saveCard(card)
      importedCount++
    } catch (error) {
      if (error instanceof VaultLockedError) throw error
      console.error('Failed to import card:', error)
    }
  }
  return importedCount
}

/**
 * Update theme setting
 */
export async function updateTheme(theme: 'light' | 'dark' | 'auto'): Promise<void> {
  const db = await initDB()
  await db.put(SETTINGS_STORE, theme, 'theme')
}

const LAST_OPEN_CARD_KEY = 'lastOpenCardId'

/**
 * Remember which card is open (null: the list is), to reopen it on the next launch.
 * Only the id is kept, in clear like the theme: it says nothing about the card.
 */
export async function saveLastOpenCard(id: string | null): Promise<void> {
  const db = await initDB()
  if (id) {
    await db.put(SETTINGS_STORE, id, LAST_OPEN_CARD_KEY)
  } else {
    await db.delete(SETTINGS_STORE, LAST_OPEN_CARD_KEY)
  }
}

/** The card that was open when the app was last closed, if any. */
export async function getLastOpenCard(): Promise<string | null> {
  const db = await initDB()
  const id = await db.get(SETTINGS_STORE, LAST_OPEN_CARD_KEY)
  return typeof id === 'string' ? id : null
}

/**
 * Clear all data (cards, settings and the vault itself), then lock
 * Use with caution - this will delete everything!
 */
export async function clearAllData(): Promise<void> {
  const db = await initDB()
  const tx = db.transaction([CARDS_STORE, SETTINGS_STORE], 'readwrite')
  await Promise.all([tx.objectStore(CARDS_STORE).clear(), tx.objectStore(SETTINGS_STORE).clear(), tx.done])
  session = null
}
