import { openDB, type IDBPDatabase } from 'idb'
import type { LoyaltyCard, AppSettings, CardEdit } from '../types'
import {
  arrayBufferToBase64,
  base64ToArrayBuffer,
  base64ToBytes,
  bytesToBase64,
  DecryptionError,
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
  wipe,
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
import {
  createPasskey,
  FORMER_HOST,
  getPrfOutput,
  PasskeyElsewhereError,
  placeOfPasskey,
  type AskPasskey,
  type PasskeyPlace,
} from './passkey'
import { sortByRecentUse } from './card-order'
import { sync } from './sync-switch'
import { repairCard } from './validation'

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
 * IndexedDB belongs to the origin, which other sites share when the app is served from a folder:
 * without a way in, what they can read is ciphertext. The last way in can never be removed.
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
/**
 * When each card was last opened (id → time), sealed. Not in the card itself, which earlier versions wrote again each
 * time (`lastUsedAt` is still read there): opening a card is no change of it, for another tab nor another device.
 */
const LAST_USED = 'lastUsed'
/** The key that seals what localkeep stores on this device (`sync.ts`), sealed: made when its panel first opens */
const SYNC_KEY = 'syncKey'
/** Sealed under the data key, and again when it changes, with their contexts */
const SEALED_SETTINGS = [
  [LAST_USED, LABELS.lastUsed],
  [SYNC_KEY, LABELS.syncKey],
] as const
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

/** Which passkey to ask for. */
interface PasskeyRef {
  /** Base64 of the credential's raw id */
  credentialId: string
  /** Base64 of the salt the PRF is evaluated with */
  prfSalt: string
  /** The host the passkey was made at, the only one it answers. Absent from the records of 1.17 and earlier */
  rpId?: string
}

/** A passkey that opens the vault: the data key, sealed under HKDF of its PRF output. */
export interface PasskeyRecord extends PasskeyRef {
  version: 2
  wrapped: SealedData
}

/** The 1.12 passkey record: the 1.12 key's raw bytes, sealed with AES-GCM under HKDF of the PRF output. */
interface LegacyPasskeyRecord extends PasskeyRef {
  version: 1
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
    value: AppSettings | string | boolean | number | VaultMeta | LegacyVaultMeta | AnyPasskeyRecord | SealedData | Key | CryptoKey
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

/**
 * The vault got a new data key in another tab (its password was changed, or it was erased and set
 * up again) while this tab still held the old one: nothing was written, and this tab is locked, so
 * that nothing is ever sealed under a key the vault no longer opens.
 */
export class VaultKeyChangedError extends VaultLockedError {
  constructor() {
    super()
    this.message = 'The vault was changed in another tab: unlock it again'
    this.name = 'VaultKeyChangedError'
  }
}

/** The same field of a card was changed here and in another tab: nothing was written. */
export class CardConflictError extends Error {
  /** The fields that differ from the card the edit started from, with their value in the vault now */
  readonly current: CardEdit

  constructor(current: CardEdit) {
    super('The card was changed in another tab')
    this.name = 'CardConflictError'
    this.current = current
  }
}

/** What was read before a write (cards, ways in) changed in another tab meanwhile: the work is done again. */
class ChangedMeanwhileError extends VaultChangedError {}

/** A write that would leave the vault with no way in (no password, no passkey, no device key). */
export class LastWayInError extends Error {
  constructor() {
    super('This would leave no way into the vault')
    this.name = 'LastWayInError'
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

/**
 * Starts a session: the vault is open in this tab. Its storage is then asked to be persistent, so
 * that the browser does not evict the vault when space runs low, and the tab listens for the
 * other tabs' changes.
 */
function openSession(opened: Session): void {
  const previous = session
  session = opened
  // A session replaced: its keys are cleared, unless the new session holds the same bytes (the
  // same data key, opened another way). Those stay in memory anyway, and an operation still running
  // on the previous session must not find them turned to zeros under it.
  if (previous && previous !== opened) {
    if (!sameBytes(previous.key, opened.key)) wipe(previous.key)
    if (previous.prfKey && !(opened.prfKey && sameBytes(previous.prfKey, opened.prfKey))) wipe(previous.prfKey)
  }
  listenToOtherTabs()
  requestPersistentStorage()
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a === b || (a.length === b.length && a.every((byte, i) => byte === b[i]))
}

/** Ends `ended` (if it is still this tab's session) and clears its keys from memory. */
function endSession(ended: Session | null = session): void {
  if (!ended) return
  if (session === ended) session = null
  // A key still used by the session that follows (same data key, another record) is kept
  if (session?.key !== ended.key) wipe(ended.key)
  if (session?.prfKey !== ended.prfKey) wipe(ended.prfKey)
}

/** Asks the browser to keep this origin's storage under pressure. Best effort: never waits, never fails. */
function requestPersistentStorage(): void {
  const storage = typeof navigator === 'undefined' ? undefined : navigator.storage
  if (!storage || typeof storage.persist !== 'function') return
  void (async () => {
    try {
      if (typeof storage.persisted === 'function' && (await storage.persisted())) return
      await storage.persist()
    } catch (error) {
      console.warn('Persistent storage was not granted:', error)
    }
  })()
}

/** Tabs of this app tell each other when the vault record changes. */
const CHANNEL_NAME = 'loyalty-card-vault:vault'
/** Says that cards were written or deleted: earlier versions read it as a change of the vault, which is harmless */
const CARDS_CHANGED = 'cards-changed'
let channel: BroadcastChannel | null | undefined
const changeListeners = new Set<() => void>()
const cardListeners = new Set<() => void>()

function vaultChannel(): BroadcastChannel | null {
  if (channel === undefined) {
    try {
      channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL_NAME)
    } catch {
      channel = null
    }
    channel?.addEventListener('message', event => {
      if (event.data === CARDS_CHANGED) {
        notifyAll(cardListeners)
        return
      }
      checkSession().catch(error => console.error('Failed to check the vault after a change in another tab:', error))
    })
  }
  return channel
}

function listenToOtherTabs(): void {
  vaultChannel()
}

/** Tells the other tabs that the vault record changed (a new key, a new way in, an erase). */
function announceVaultChange(): void {
  announce('vault-changed')
}

function announce(message: string): void {
  tellOtherTabs(message)
  sync.changed()
}

function tellOtherTabs(message: string): void {
  try {
    vaultChannel()?.postMessage(message)
  } catch (error) {
    console.error('Failed to tell the other tabs about the change:', error)
  }
}

function notifyChange(): void {
  notifyAll(changeListeners)
}

function notifyAll(listeners: Set<() => void>): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch (error) {
      console.error(error)
    }
  }
}

/**
 * Called when another tab, or a sync, wrote or deleted cards: read them again, so that this tab never shows,
 * nor writes back, a copy from before.
 * @returns a function that stops listening
 */
export function onCardsChange(listener: () => void): () => void {
  vaultChannel()
  cardListeners.add(listener)
  return () => {
    cardListeners.delete(listener)
  }
}

/**
 * Called when another tab changed the vault in a way that matters here: this tab's session was
 * ended (the vault has another key, or was erased), or a locked tab may find a vault to open, or
 * none. Read `getVaultState()` again then.
 * @returns a function that stops listening
 */
export function onVaultChange(listener: () => void): () => void {
  vaultChannel()
  changeListeners.add(listener)
  return () => {
    changeListeners.delete(listener)
  }
}

/**
 * Another tab changed the vault record: a session whose key the vault still uses takes the new
 * record; one whose key it no longer uses ends at once (nothing is written under it any more).
 */
async function checkSession(): Promise<void> {
  const current = session
  if (!current) {
    notifyChange()
    return
  }
  const stored = await readMeta()
  if (session !== current) return
  if (stored?.format === 2 && usesKeyOf(stored.meta, current.meta)) {
    current.meta = stored.meta
    return
  }
  endSession(current)
  notifyChange()
}

/**
 * Whether the vault record `stored` uses the same data key as `meta`. The check is sealed once per
 * data key (a new one comes with every new key, never otherwise): it names the key.
 */
function usesKeyOf(stored: unknown, meta: VaultMeta): boolean {
  return isObject(stored) && stored.version === 2 && isObject(stored.check) && stored.check.data === meta.check.data
}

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
    // The browser closed it (iOS after a while in the background, storage cleared): reopen next time.
    terminated() {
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
  try {
    return {
      version: 2,
      kdf: 'argon2id',
      salt,
      wrapped: await wrapKey(passwordKey, key, WRAPPED_KEY_CONTEXT),
      check,
    }
  } finally {
    wipe(passwordKey)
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
    await writeAll([{ store: SETTINGS_STORE, key: VAULT_KEY, value: pruned }], { meta: opened.meta })
    announceVaultChange()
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

/** Cards as read before sealing them: the whole store, or some ids (absent ones as undefined). */
interface CardsSnapshot {
  scope: 'all' | 'some'
  values: Map<string, unknown>
}

/** What `writeAll` checks, in its own transaction, before writing anything. */
interface Guard {
  /** The vault record as read: another tab changing it aborts (VaultChangedError) */
  meta?: unknown
  /** No vault record may exist (setting one up) */
  noVault?: true
  /**
   * The session the writes were sealed for: it must still be this tab's, and the vault must still
   * use its key (VaultLockedError, VaultKeyChangedError: nothing is ever sealed under a lost key)
   */
  session?: { key: Key; meta: VaultMeta }
  /** The cards the writes were made from: any of them changed meanwhile aborts (ChangedMeanwhileError) */
  cards?: CardsSnapshot
  /** Settings records the writes were decided on: any of them changed meanwhile aborts (ChangedMeanwhileError) */
  settings?: Map<string, unknown>
  /** Refuse (LastWayInError) if, once written, no way into the vault would be left */
  keepWayIn?: true
}

/** The records that hold the ways into the vault. */
const WAYS_IN = [VAULT_KEY, PASSKEY_KEY, DEVICE_KEY, LEGACY_DEVICE_KEY]

/** Some settings records as they are now, read in one transaction. */
async function readSettings(keys: string[]): Promise<Map<string, unknown>> {
  const db = await initDB()
  const tx = db.transaction(SETTINGS_STORE)
  const values = await Promise.all(keys.map(key => tx.store.get(key)))
  await tx.done
  return new Map(keys.map((key, i) => [key, values[i]]))
}

/**
 * Whether the records of `ways` (WAYS_IN, as stored or about to be) leave a way into the vault: a
 * password, a passkey record or a key kept on the device. Read without any decryption, so that it
 * can run inside a transaction. A record of an unknown format counts as a way in.
 */
function leavesWayIn(ways: Map<string, unknown>): boolean {
  const raw = ways.get(VAULT_KEY)
  if (raw === undefined) return true
  const stored = parseMeta(raw)
  if (stored.format === 2 && hasPasswordMeta(stored.meta)) return true
  if (stored.format === 1 && stored.meta.kdf === 'PBKDF2-SHA256') return true
  const passkey = ways.get(PASSKEY_KEY)
  if (stored.format === 'unknown' ? passkey !== undefined : parsePasskeyRecord(passkey)) return true
  if (ways.get(DEVICE_KEY) !== undefined) return true
  const legacy = ways.get(LEGACY_DEVICE_KEY)
  if (legacy === undefined) return false
  // A 1.12 device key opens a migrated vault through the bridge only; 1.13 kept the key's bytes
  return stored.format !== 2 || stored.meta.bridge !== undefined || isKey(legacy)
}

/** The cards store as it is now, read in one transaction. */
async function readCards(ids?: string[]): Promise<CardsSnapshot> {
  const db = await initDB()
  const tx = db.transaction(CARDS_STORE)
  const values = new Map<string, unknown>()
  if (ids) {
    const read = await Promise.all(ids.map(id => tx.store.get(id)))
    ids.forEach((id, i) => values.set(id, read[i]))
  } else {
    const [keys, all] = await Promise.all([tx.store.getAllKeys(), tx.store.getAll()])
    keys.forEach((key, i) => values.set(String(key), all[i]))
  }
  await tx.done
  return { scope: ids ? 'some' : 'all', values }
}

/**
 * Applies every write in one transaction, in order: all or nothing. Encrypt before calling: a
 * transaction cannot wait on anything else (loading pqbox, deriving a key) without committing early.
 * What `guard` names is read first in the same transaction: if it changed, nothing is written.
 * @throws the first refused write or the failed guard (nothing is changed then)
 */
async function writeAll(writes: Write[], guard: Guard = {}): Promise<void> {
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
  if (guard.meta !== undefined || guard.noVault || guard.session) {
    const stored = await settings.get(VAULT_KEY)
    if (guard.noVault && stored !== undefined) abort(new Error('A vault already exists'))
    if (guard.meta !== undefined && !sameRecord(stored, guard.meta)) abort(new VaultChangedError())
    if (guard.session) {
      if (session?.key !== guard.session.key) abort(new VaultLockedError())
      if (!usesKeyOf(stored, guard.session.meta)) abort(new VaultKeyChangedError())
    }
  }
  if (guard.cards) {
    let same: boolean
    if (guard.cards.scope === 'all') {
      const [keys, values] = await Promise.all([cards.getAllKeys(), cards.getAll()])
      same =
        keys.length === guard.cards.values.size &&
        keys.every((key, i) => {
          const id = String(key)
          return guard.cards!.values.has(id) && sameRecord(values[i], guard.cards!.values.get(id))
        })
    } else {
      const ids = [...guard.cards.values.keys()]
      const values = await Promise.all(ids.map(id => cards.get(id)))
      same = ids.every((id, i) => sameRecord(values[i], guard.cards!.values.get(id)))
    }
    if (!same) abort(new ChangedMeanwhileError())
  }
  if (guard.settings || guard.keepWayIn) {
    const keys = [...new Set([...(guard.settings?.keys() ?? []), ...(guard.keepWayIn ? WAYS_IN : [])])]
    const stored = await Promise.all(keys.map(key => settings.get(key)))
    const now = new Map(keys.map((key, i) => [key, stored[i]]))
    // A CryptoKey (1.12) shows as {}: one changed for another is not seen, which only 1.12 does
    if (guard.settings && [...guard.settings].some(([key, value]) => !sameRecord(now.get(key), value))) {
      abort(new ChangedMeanwhileError())
    }
    if (guard.keepWayIn) {
      const after = new Map(WAYS_IN.map(key => [key, now.get(key)]))
      for (const write of writes) {
        if (write.store === SETTINGS_STORE && after.has(write.key)) after.set(write.key, write.value)
      }
      if (!leavesWayIn(after)) abort(new LastWayInError())
    }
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
 * Writes sealed under `current`'s key, refused unless the vault still uses it. A vault that got
 * another key in another tab ends this tab's session (VaultKeyChangedError).
 */
async function writeForSession(current: Session, writes: Write[], guard: Omit<Guard, 'session'> = {}): Promise<void> {
  try {
    await writeAll(writes, { ...guard, session: { key: current.key, meta: current.meta } })
  } catch (error) {
    if (error instanceof VaultKeyChangedError) {
      endSession(current)
      notifyChange()
    }
    throw error
  }
}

const ATTEMPTS = 3

/**
 * Runs `work` (read, decide or seal, write in one guarded transaction) again when another tab
 * changed what it read in between: no card is overwritten with an older copy or left under an old
 * key, and no way in is removed on a decision made on records that changed.
 * @throws VaultChangedError when they kept changing
 */
async function retryOnChange<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work()
    } catch (error) {
      if (!(error instanceof ChangedMeanwhileError) || attempt >= ATTEMPTS) throw error
    }
  }
}

/**
 * The writes that seal the cards an earlier version left in clear text, among `snapshot`. Nothing
 * else is touched: a record this version cannot read stays as it is.
 */
async function sealPlainCards(key: Key, snapshot: CardsSnapshot): Promise<Write[]> {
  const plain = [...snapshot.values.values()].filter(
    (value): value is LoyaltyCard => isObject(value) && isPlainCard(value)
  )
  return Promise.all(
    plain.map(async card => ({ store: CARDS_STORE, key: card.id, value: await sealCard(key, card) }) as const)
  )
}

/**
 * Records a new vault: `writes` with the plain cards sealed under `key`, in one transaction that
 * is refused if a vault appeared meanwhile (another tab) or a plain card changed.
 */
async function recordNewVault(key: Key, writes: Write[]): Promise<void> {
  await retryOnChange(async () => {
    const snapshot = await readCards()
    await writeAll([...(await sealPlainCards(key, snapshot)), ...writes], { noVault: true, cards: snapshot })
  })
}

/** A new passkey, and the record that seals the data key under its PRF output. */
async function registerPasskey(key: Key): Promise<{ record: PasskeyRecord; prfKey: Key }> {
  const prfSalt = crypto.getRandomValues(new Uint8Array(32)).buffer
  const { credentialId, prfOutput } = await createPasskey(prfSalt)
  const prfKey = await keyFromPrf(prfOutput)
  wipe(prfOutput)
  const passkey = { credentialId, prfSalt: arrayBufferToBase64(prfSalt), rpId: location.hostname }
  return { record: await passkeyRecord(passkey, prfKey, key), prfKey }
}

async function passkeyRecord({ credentialId, prfSalt, rpId }: PasskeyRef, prfKey: Key, key: Key): Promise<PasskeyRecord> {
  const wrapped = await wrapKey(prfKey, key, PASSKEY_CONTEXT)
  return { version: 2, credentialId, prfSalt, ...(rpId === undefined ? {} : { rpId }), wrapped }
}

/** What the passkey's PRF output opens: the data key (version 2), or the 1.12 key (version 1). */
type PasskeyOpening =
  | { version: 2; prfKey: Key; key: Key }
  | { version: 1; prfOutput: ArrayBuffer; legacyKey: CryptoKey }

/**
 * Asks for the passkey (with `askFormer`, at the former address) and opens `record` with its PRF output.
 * @throws PasskeyMismatchError, PasskeyElsewhereError (nothing is asked then)
 */
async function promptPasskey(record: AnyPasskeyRecord, askFormer?: AskPasskey): Promise<PasskeyOpening> {
  if (!askFormer && placeOfPasskey(record.rpId) === 'former') throw new PasskeyElsewhereError()
  const prfOutput = await (askFormer ?? getPrfOutput)(record.credentialId, base64ToArrayBuffer(record.prfSalt))
  if (record.version === 1) {
    let raw: Uint8Array<ArrayBuffer> | undefined
    try {
      raw = base64ToBytes(await legacyUnseal(await legacyKeyFromPrf(prfOutput), record.wrapped, LEGACY_PASSKEY_CONTEXT))
      return { version: 1, prfOutput, legacyKey: await legacyImportKey(raw) }
    } catch {
      wipe(prfOutput)
      throw new PasskeyMismatchError()
    } finally {
      wipe(raw)
    }
  }
  const prfKey = await keyFromPrf(prfOutput)
  wipe(prfOutput)
  try {
    return { version: 2, prfKey, key: await unwrapKey(prfKey, record.wrapped, PASSKEY_CONTEXT) }
  } catch (error) {
    wipe(prfKey)
    if (error instanceof DecryptionError) throw new PasskeyMismatchError()
    throw error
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

/**
 * Whether `key` is the vault's data key: false only when the vault's check does not authenticate
 * under it. Any other failure (pqbox failing to load) is thrown: nothing may be decided on it.
 */
async function opensVault(key: Key, meta: VaultMeta): Promise<boolean> {
  try {
    return (await unseal(key, meta.check, CHECK_CONTEXT)) === CHECK_TEXT
  } catch (error) {
    if (error instanceof DecryptionError) return false
    throw error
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
  let key: Uint8Array
  try {
    key = base64ToBytes(await legacyUnseal(legacyKey, meta.bridge, BRIDGE_CONTEXT))
  } catch {
    return null
  }
  if (isKey(key) && (await opensVault(key, meta))) return key
  wipe(key)
  return null
}

async function getPasskeyRecord(): Promise<AnyPasskeyRecord | undefined> {
  const db = await initDB()
  return parsePasskeyRecord(await db.get(SETTINGS_STORE, PASSKEY_KEY))
}

function parsePasskeyRecord(record: unknown): AnyPasskeyRecord | undefined {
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
    const upgraded = await passkeyRecord(way.record, prfKey, key)
    writes.push({ store: SETTINGS_STORE, key: PASSKEY_KEY, value: upgraded })
  }

  const deviceKey = await db.get(SETTINGS_STORE, LEGACY_DEVICE_KEY)
  if (way.by === 'device' || (isCryptoKey(deviceKey) && (await opensLegacyVault(deviceKey, old)))) {
    writes.push({ store: SETTINGS_STORE, key: DEVICE_KEY, value: key })
    writes.push({ store: SETTINGS_STORE, key: LEGACY_DEVICE_KEY, value: undefined })
  }

  // The cards are read, decrypted and sealed again before the transaction, which checks that none
  // changed meanwhile (an older version still open in another tab): if one did, all over again.
  await retryOnChange(async () => {
    const snapshot = await readCards()
    const cardWrites = await sealLegacyCards(snapshot, legacyKey, key)
    await writeAll([...cardWrites, ...writes], { meta: old, cards: snapshot })
  })
  if (way.by === 'passkey') wipe(way.prfOutput)
  return { key, meta, prfKey }
}

/** The writes that seal under `key` every card of `snapshot` the 1.12 key opens, or left in clear. */
async function sealLegacyCards(snapshot: CardsSnapshot, legacyKey: CryptoKey, key: Key): Promise<Write[]> {
  const writes: Write[] = []
  for (const [id, value] of snapshot.values) {
    if (!isObject(value)) continue
    const stored = value as StoredCard
    let card: LoyaltyCard | null = null
    if (isLegacySealedCard(stored)) {
      try {
        card = JSON.parse(await legacyUnseal(legacyKey, stored, `card:${id}`)) as LoyaltyCard
      } catch {
        // Not readable with this key (tampered, moved, or sealed by another vault): kept as is.
        console.error(`Card ${id} could not be decrypted: left as it is`)
      }
    } else if (isPlainCard(stored)) {
      card = stored
    }
    // A card is sealed under its own id: one without an id cannot be written, and stays as it was
    if (card && typeof card.id === 'string' && card.id) {
      writes.push({ store: CARDS_STORE, key: card.id, value: await sealCard(key, card) })
    }
  }
  return writes
}

/**
 * The data key kept on this device, when it opens this vault: the data key's bytes
 * (`vaultDeviceKey`), or a 1.12 device key (through the bridge) or 1.13 bytes (`deviceKey`).
 * Nothing is ever deleted here: a key that does not open the vault stays as it is (only a
 * replacement that is written removes one), and a failure that is not a failed check (pqbox not
 * loading) is thrown, never taken for a wrong key. `ways`: the device key records as already read
 * (to decide on the same records a guarded write then checks), else read here.
 */
async function deviceKeyFor(
  meta: VaultMeta,
  ways?: Map<string, unknown>
): Promise<{ key: Key; legacy: boolean } | null> {
  const records = ways ?? (await readSettings([DEVICE_KEY, LEGACY_DEVICE_KEY]))
  const stored = asKey(records.get(DEVICE_KEY))
  if (stored) {
    if (await opensVault(stored, meta)) return { key: stored, legacy: false }
    wipe(stored)
  }

  const legacy = records.get(LEGACY_DEVICE_KEY)
  if (legacy === undefined) return null
  if (isCryptoKey(legacy)) {
    const key = await keyFromBridge(legacy, meta)
    return key ? { key, legacy: true } : null
  }
  // 1.13 kept the key's bytes under this name
  const key = asKey(legacy)
  if (!key) return null
  if (await opensVault(key, meta)) return { key, legacy: true }
  wipe(key)
  return null
}

/**
 * Opens the vault with the key kept on this device, if any. A key found under its earlier name
 * (1.12, 1.13) is then written under `vaultDeviceKey`, and the earlier one removed in the same
 * transaction: only once its replacement is stored.
 */
async function openWithDeviceKey(meta: VaultMeta): Promise<Session | null> {
  const found = await deviceKeyFor(meta)
  if (!found) return null
  if (found.legacy) {
    try {
      await writeAll(
        [
          { store: SETTINGS_STORE, key: DEVICE_KEY, value: found.key },
          { store: SETTINGS_STORE, key: LEGACY_DEVICE_KEY, value: undefined },
        ],
        { meta }
      )
    } catch (error) {
      // The earlier key still opens the vault next time
      console.error('Failed to move the device key:', error)
    }
  }
  return { key: found.key, meta }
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
      openSession(await migrateLegacyVault(stored.meta, deviceKey, { by: 'device' }))
      announceVaultChange()
      return 'unlocked'
    }
    return 'locked'
  }

  if (stored.format === 2) {
    const opened = await openWithDeviceKey(stored.meta)
    if (opened) {
      // Another call may have opened it meanwhile: one session only
      if (session) {
        wipe(opened.key)
        return 'unlocked'
      }
      openSession(opened)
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

/** Whether this version reads the vault record: false for one written by a newer version. */
export async function isVaultFormatSupported(): Promise<boolean> {
  const stored = await readMeta()
  if (!stored) return true
  if (stored.format === 'unknown') return false
  if (stored.format === 1) return stored.meta.kdf !== 'PBKDF2-SHA256' || isAcceptedIterations(stored.meta.iterations)
  return stored.meta.kdf !== 'pbkdf2-sha256' || isAcceptedIterations(stored.meta.iterations)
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
  await recordNewVault(key, [
    { store: SETTINGS_STORE, key: VAULT_KEY, value: meta },
    { store: SETTINGS_STORE, key: 'useEncryption', value: true },
  ])
  openSession({ key, meta })
  announceVaultChange()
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
  await recordNewVault(key, [
    { store: SETTINGS_STORE, key: VAULT_KEY, value: meta },
    { store: SETTINGS_STORE, key: PASSKEY_KEY, value: record },
    { store: SETTINGS_STORE, key: 'useEncryption', value: true },
  ])
  openSession({ key, meta, prfKey })
  announceVaultChange()
}

/**
 * Creates the vault with no lock: a random key, kept on this device as with "don't ask on this
 * device", so that the app opens straight away. A password or a passkey can be added later.
 */
export async function createVaultWithoutLock(): Promise<void> {
  await refuseExistingVault()
  const key = await randomKey()
  const meta: PasskeyVaultMeta = { version: 2, kdf: 'none', check: await checkFor(key) }
  await recordNewVault(key, [
    { store: SETTINGS_STORE, key: VAULT_KEY, value: meta },
    { store: SETTINGS_STORE, key: DEVICE_KEY, value: key },
    { store: SETTINGS_STORE, key: 'useEncryption', value: true },
  ])
  openSession({ key, meta })
  announceVaultChange()
}

async function hasDeviceKey(): Promise<boolean> {
  const db = await initDB()
  return (
    (await db.get(SETTINGS_STORE, DEVICE_KEY)) !== undefined ||
    (await db.get(SETTINGS_STORE, LEGACY_DEVICE_KEY)) !== undefined
  )
}

/** Whether a key kept on this device opens the vault (one that does not is no way in). */
async function deviceKeyOpens(meta: VaultMeta, ways?: Map<string, unknown>): Promise<boolean> {
  const found = await deviceKeyFor(meta, ways)
  if (!found) return false
  // The session's own bytes are never handed out: this is a copy read from storage
  wipe(found.key)
  return true
}

function forgetDeviceKeyWrites(): Write[] {
  return [
    { store: SETTINGS_STORE, key: DEVICE_KEY, value: undefined },
    { store: SETTINGS_STORE, key: LEGACY_DEVICE_KEY, value: undefined },
  ]
}

/**
 * Whether the key kept on this device is the only way in (no password, no passkey), from the
 * records of `ways` (WAYS_IN, read in one transaction).
 */
function deviceKeyIsOnlyWayIn(ways: Map<string, unknown>): boolean {
  const raw = ways.get(VAULT_KEY)
  if (raw === undefined) return false
  const stored = parseMeta(raw)
  if (stored.format === 2 && hasPasswordMeta(stored.meta)) return false
  if (stored.format === 1 && stored.meta.kdf === 'PBKDF2-SHA256') return false
  // An unknown format: keep everything
  return stored.format === 'unknown' || parsePasskeyRecord(ways.get(PASSKEY_KEY)) === undefined
}

/**
 * Forgets the key kept on this device unless it is the only way in. Decided and written on the
 * same records, re-checked in the write's transaction: another tab removing the passkey meanwhile
 * makes it decide again, so that the two never leave the vault without a way in.
 * @returns false when the device key was kept (the only way in)
 */
async function forgetDeviceKeyUnlessOnlyWayIn(): Promise<boolean> {
  return retryOnChange(async () => {
    const ways = await readSettings(WAYS_IN)
    if (deviceKeyIsOnlyWayIn(ways)) return false
    await writeAll(forgetDeviceKeyWrites(), { settings: ways, keepWayIn: true })
    return true
  })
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
 * @throws anything but a failed check (pqbox not loading): never taken for a wrong password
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
      } catch (error) {
        if (error instanceof DecryptionError) return null
        throw error
      } finally {
        wipe(passwordKey)
      }
    }
  } else if (meta.kdf === 'pbkdf2-sha256') {
    if (!isAcceptedIterations(meta.iterations)) throw new UnsupportedVaultError()
    key = await keyFromBridge(await legacyDeriveKey(password, meta.salt, meta.iterations), meta)
  }
  if (!key) return null
  let opens = false
  try {
    opens = await opensVault(key, meta)
  } finally {
    if (!opens) wipe(key)
  }
  return opens ? key : null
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
    openSession(await migrateLegacyVault(old, legacyKey, { by: 'password', password }))
    announceVaultChange()
    return
  }

  const meta = stored.meta
  if (!hasPasswordMeta(meta)) throw new Error('This vault has no password')
  const key = await keyFromPassword(meta, password)
  if (!key) throw new WrongPasswordError()
  if (meta.kdf === 'argon2id') {
    openSession(await withoutStaleBridge({ key, meta }))
    return
  }
  const opened: Session = { key, meta }
  openSession(opened)

  // A password still in the 1.12 format, typed at last: wrap the data key under Argon2id, and drop
  // the bridge if nothing needs it any more. The move works on its own copy of the key (the
  // session's is wiped when it ends meanwhile: locked, or replaced by another unlock), and writes
  // only while this session is still the tab's.
  const working = new Uint8Array(key)
  try {
    const upgraded = pruneBridge(
      { ...(await passwordMeta(working, password, meta.check)), bridge: meta.bridge },
      await getPasskeyRecord()
    )
    await writeForSession(opened, [{ store: SETTINGS_STORE, key: VAULT_KEY, value: upgraded }], { meta })
    if (session === opened) openSession({ ...opened, meta: upgraded })
    announceVaultChange()
  } catch (error) {
    // The 1.12 password keeps opening the vault: the move is tried again next time.
    console.error('Failed to move the password to Argon2id:', error)
  } finally {
    wipe(working)
  }
}

/**
 * Forgets the key, here and on this device ("don't ask on this device" is turned off): the cards
 * stay sealed until the vault is unlocked again. A vault without a lock keeps its device key, its
 * only way in: it opens again on the next launch.
 * @returns false for such a vault: it is not locked
 */
export async function lockVault(): Promise<boolean> {
  endSession()
  return forgetDeviceKeyUnlessOnlyWayIn()
}

/** Whether a passkey can unlock the vault. */
export async function hasPasskeyUnlock(): Promise<boolean> {
  return (await getPasskeyRecord()) !== undefined
}

/** Where the vault's passkey was made: one of the former address is asked for there. */
export async function getPasskeyPlace(): Promise<PasskeyPlace> {
  return placeOfPasskey((await getPasskeyRecord())?.rpId)
}

/**
 * Registers a passkey that unlocks the vault, in place of one made at the former address if there is
 * one: its record is only replaced by the write that stores the new one. With a password, it is
 * asked again to confirm who asks, unless the passkey just unlocked the vault (a password still in
 * the 1.12 format moves to Argon2id on the way).
 * @throws VaultLockedError, WrongPasswordError, PasskeyUnsupportedError, PasskeyCancelledError
 */
export async function enablePasskeyUnlock(password?: string): Promise<void> {
  const current = unlocked()
  const before = current.meta
  let meta = before
  const stored = await readSettings([PASSKEY_KEY])
  const replaced = parsePasskeyRecord(stored.get(PASSKEY_KEY))
  const moves = replaced !== undefined && placeOfPasskey(replaced.rpId) !== 'here'
  if (!hasPasswordMeta(meta)) {
    if (replaced && !moves) throw new Error('This vault already opens with its passkey')
  } else if (!moves || !current.prfKey) {
    const confirmed = password !== undefined ? await keyFromPassword(meta, password) : null
    if (!confirmed) throw new WrongPasswordError()
    wipe(confirmed)
    if (meta.kdf === 'pbkdf2-sha256') meta = await passwordMeta(current.key, password!, meta.check)
  }

  const { record, prfKey } = await registerPasskey(current.key)
  meta = pruneBridge(meta, record)
  try {
    await writeForSession(
      current,
      [
        { store: SETTINGS_STORE, key: PASSKEY_KEY, value: record },
        { store: SETTINGS_STORE, key: VAULT_KEY, value: meta },
      ],
      { meta: before, settings: stored }
    )
  } catch (error) {
    wipe(prfKey)
    throw error
  }
  if (session?.key === current.key) openSession({ ...session, meta, prfKey })
  else wipe(prfKey)
  announceVaultChange()
}

/**
 * The writes that seal every card of `snapshot` readable under `oldKey` again under `newKey`. A
 * card that does not open under `oldKey` is left as it is; any other failure stops everything.
 */
async function resealCards(oldKey: Key, newKey: Key, snapshot: CardsSnapshot): Promise<Write[]> {
  const writes: Write[] = []
  for (const [id, value] of snapshot.values) {
    if (!isObject(value)) continue
    const stored = value as StoredCard
    let card: LoyaltyCard | null = null
    if (isSealed(stored)) {
      try {
        card = JSON.parse(await unseal(oldKey, stored, cardContext(id))) as LoyaltyCard
      } catch (error) {
        // Unreadable under the current key already: left as is
        if (!(error instanceof DecryptionError)) throw error
      }
    } else if (isPlainCard(stored)) {
      card = stored
    }
    if (card) writes.push({ store: CARDS_STORE, key: id, value: await sealCard(newKey, card) })
  }
  return writes
}

/** The writes that seal the SEALED_SETTINGS among `settings` again under `newKey`. */
async function resealSettings(oldKey: Key, newKey: Key, settings: Map<string, unknown>): Promise<Write[]> {
  const writes: Write[] = []
  for (const [key, context] of SEALED_SETTINGS) {
    const text = await openSetting(oldKey, settings.get(key), context)
    if (text !== undefined) writes.push({ store: SETTINGS_STORE, key, value: await seal(newKey, text, context) })
  }
  return writes
}

/** What a sealed setting holds; undefined when there is none, or when it does not open (it is then made again). */
async function openSetting(key: Key, sealed: unknown, context: string): Promise<string | undefined> {
  if (!isSealedData(sealed)) return undefined
  try {
    return await unseal(key, sealed, context)
  } catch (error) {
    if (error instanceof DecryptionError) return undefined
    throw error
  }
}

/**
 * Unlocks the vault with its passkey (the system prompt shows). A 1.12 vault is moved to the
 * current format first, and a 1.12 passkey record is sealed again under the data key.
 * `askFormer` (from `openFormerAddress()`) asks for a passkey made at the former address. The place
 * that opened the vault is noted when it was not known.
 * @throws PasskeyMismatchError, PasskeyUnsupportedError, PasskeyCancelledError, PasskeyElsewhereError,
 * or the failure of the move (nothing changes then)
 */
export async function unlockWithPasskey(askFormer?: AskPasskey): Promise<void> {
  const stored = await readMeta()
  const found = await getPasskeyRecord()
  if (!stored || !found) throw new Error('No passkey to unlock with')
  if (stored.format === 'unknown') throw new UnsupportedVaultError()

  const opening = await promptPasskey(found, askFormer)
  const record = { ...found, rpId: found.rpId ?? (askFormer ? FORMER_HOST : location.hostname) }
  if (stored.format === 1) {
    if (opening.version !== 1 || record.version !== 1 || !(await opensLegacyVault(opening.legacyKey, stored.meta))) {
      if (opening.version === 2) wipe(opening.key, opening.prfKey)
      else wipe(opening.prfOutput)
      throw new PasskeyMismatchError()
    }
    openSession(
      await migrateLegacyVault(stored.meta, opening.legacyKey, {
        by: 'passkey',
        record,
        prfOutput: opening.prfOutput,
      })
    )
    announceVaultChange()
    return
  }

  const meta = stored.meta
  if (opening.version === 2) {
    let opens = false
    try {
      opens = await opensVault(opening.key, meta)
    } finally {
      if (!opens) wipe(opening.key, opening.prfKey)
    }
    if (!opens) throw new PasskeyMismatchError()
    const opened = await withoutStaleBridge({ key: opening.key, meta, prfKey: opening.prfKey })
    openSession(opened)
    if (placeOfPasskey(found.rpId) === 'unknown') {
      try {
        const note = [{ store: SETTINGS_STORE, key: PASSKEY_KEY, value: record }] satisfies Write[]
        await writeForSession(opened, note, { settings: new Map([[PASSKEY_KEY, found]]) })
      } catch (error) {
        // The vault is open all the same: noted next time
        console.error('Failed to note where the passkey was made:', error)
      }
    }
    return
  }

  // A 1.12 passkey record on a migrated vault: the bridge leads to the data key
  const key = await keyFromBridge(opening.legacyKey, meta)
  if (!key) {
    wipe(opening.prfOutput)
    throw new PasskeyMismatchError()
  }
  const prfKey = await keyFromPrf(opening.prfOutput)
  wipe(opening.prfOutput)
  const opened: Session = { key, meta, prfKey }
  openSession(opened)
  // The move works on its own copies of the keys (the session's are wiped when it ends meanwhile:
  // locked, or replaced by another unlock), and writes only while this session is still the tab's.
  const workingKey = new Uint8Array(key)
  const workingPrfKey = new Uint8Array(prfKey)
  try {
    const upgraded = await passkeyRecord(record, workingPrfKey, workingKey)
    const pruned = pruneBridge(meta, upgraded)
    await writeForSession(
      opened,
      [
        { store: SETTINGS_STORE, key: PASSKEY_KEY, value: upgraded },
        { store: SETTINGS_STORE, key: VAULT_KEY, value: pruned },
      ],
      { meta }
    )
    if (session === opened) openSession({ ...opened, meta: pruned })
    announceVaultChange()
  } catch (error) {
    // The 1.12 record keeps opening the vault: the move is tried again next time.
    console.error('Failed to move the passkey record:', error)
  } finally {
    wipe(workingKey, workingPrfKey)
  }
}

/**
 * Stops unlocking with the passkey. The passkey itself stays in the device's password manager.
 * @throws Error when the passkey is the only way in (no password, no device key that opens it)
 */
export async function disablePasskeyUnlock(): Promise<void> {
  // Decided and written on the same records, re-checked in the write's transaction: another tab
  // forgetting the device key meanwhile makes it decide again (never no way in left)
  const pruned = await retryOnChange(async () => {
    const ways = await readSettings(WAYS_IN)
    const raw = ways.get(VAULT_KEY)
    const stored = raw === undefined ? undefined : parseMeta(raw)
    // A vault in another format is moved at its next unlock first: its passkey record stays until then
    if (stored?.format !== 2) throw new Error('No vault to change')
    const meta = stored.meta
    // Checked against the record written: a 1.12 device key opens nothing once the bridge is gone
    const pruned = pruneBridge(meta, undefined)
    if (!hasPasswordMeta(pruned) && !(await deviceKeyOpens(pruned, ways))) {
      throw new Error('Set a password before turning off the passkey')
    }
    await writeAll(
      [
        { store: SETTINGS_STORE, key: PASSKEY_KEY, value: undefined },
        { store: SETTINGS_STORE, key: VAULT_KEY, value: pruned },
      ],
      { settings: ways, keepWayIn: true }
    )
    return pruned
  })
  if (session && usesKeyOf(pruned, session.meta)) openSession({ ...session, meta: pruned })
  announceVaultChange()
}

/**
 * The PRF key that opens `record` to the key of the vault `meta`: `prfKey` when it does (no
 * prompt), otherwise the passkey's, asked for. What the passkey unseals passes the vault's check
 * (no secret is compared): this also confirms who asks.
 * @throws PasskeyCancelledError, PasskeyMismatchError
 */
async function prfKeyOpening(record: AnyPasskeyRecord, meta: VaultMeta, prfKey: Key | undefined): Promise<Key> {
  if (prfKey && record.version === 2) {
    let unwrapped: Key | undefined
    let confirmed = false
    try {
      unwrapped = await unwrapKey(prfKey, record.wrapped, PASSKEY_CONTEXT)
      confirmed = await opensVault(unwrapped, meta)
    } catch (error) {
      // confirmed is still false: it is only set once opensVault resolves
      if (!(error instanceof DecryptionError)) throw error
    } finally {
      wipe(unwrapped)
    }
    if (confirmed) return prfKey
  }
  const opening = await promptPasskey(record)
  const opened = opening.version === 2 ? opening.key : await keyFromBridge(opening.legacyKey, meta)
  let opens = false
  try {
    opens = opened !== null && (await opensVault(opened, meta))
  } finally {
    wipe(opened)
    if (!opens && opening.version === 2) wipe(opening.prfKey)
    if (!opens && opening.version === 1) wipe(opening.prfOutput)
  }
  if (!opens) throw new PasskeyMismatchError()
  if (opening.version === 2) return opening.prfKey
  const fromPrf = await keyFromPrf(opening.prfOutput)
  wipe(opening.prfOutput)
  return fromPrf
}

/**
 * Sets the master password (a vault without one) or changes it, a forgotten one included: the
 * vault gets a new data key, and every card is sealed again under it, with the passkey record and
 * the device key, in one transaction (all or nothing), so that nothing the old password opened
 * (an old copy of the vault, an old backup) opens the vault any more. The cards are read again in
 * that transaction: one changed by another tab meanwhile starts the sealing over. Who asks is
 * confirmed first: with the passkey when there is one (no prompt if it just unlocked the vault),
 * otherwise with the current password. The other tabs are told: they lock, or open again with the
 * new device key.
 * @throws VaultLockedError, WrongPasswordError, PasskeyCancelledError, PasskeyMismatchError
 */
export async function setVaultPassword(newPassword: string, currentPassword?: string): Promise<void> {
  const current = unlocked()
  const before = current.meta
  const record = await getPasskeyRecord()
  let prfKey = current.prfKey
  // The passkey record `prfKey` opens (confirmed against the vault's check)
  let prfKeyRecord: AnyPasskeyRecord | undefined
  if (record) {
    prfKey = await prfKeyOpening(record, before, prfKey)
    prfKeyRecord = record
  } else if (hasPasswordMeta(before)) {
    const confirmed = currentPassword !== undefined ? await keyFromPassword(before, currentPassword) : null
    if (!confirmed) throw new WrongPasswordError()
    wipe(confirmed)
  }

  const key = await randomKey()
  const meta = await passwordMeta(key, newPassword, await checkFor(key))
  try {
    // The passkey record and the device keys are read with the cards and checked again in the
    // write's transaction: a passkey set up, or a device key forgotten, in another tab meanwhile
    // makes it decide again (never a passkey record left under the old key, or a key brought back).
    await retryOnChange(async () => {
      const ways = await readSettings([PASSKEY_KEY, DEVICE_KEY, LEGACY_DEVICE_KEY, LAST_USED, SYNC_KEY])
      const snapshot = await readCards()
      const settingsWrites: Write[] = [{ store: SETTINGS_STORE, key: VAULT_KEY, value: meta }]
      const found = parsePasskeyRecord(ways.get(PASSKEY_KEY))
      if (found) {
        if (!prfKey || !sameRecord(found, prfKeyRecord)) {
          // Another passkey record than the one confirmed (set up in another tab): its PRF key
          const opening = await prfKeyOpening(found, before, prfKey)
          if (opening !== prfKey && prfKey !== current.prfKey) wipe(prfKey)
          prfKey = opening
          prfKeyRecord = found
        }
        settingsWrites.push({
          store: SETTINGS_STORE,
          key: PASSKEY_KEY,
          value: await passkeyRecord(found, prfKey, key),
        })
      }
      // The device key follows the new key, when it opened the vault ("don't ask", no lock)
      if (await deviceKeyOpens(before, ways)) {
        settingsWrites.push({ store: SETTINGS_STORE, key: DEVICE_KEY, value: key })
        settingsWrites.push({ store: SETTINGS_STORE, key: LEGACY_DEVICE_KEY, value: undefined })
      }
      settingsWrites.push(...(await resealSettings(current.key, key, ways)))
      const cardWrites = await resealCards(current.key, key, snapshot)
      await writeForSession(current, [...cardWrites, ...settingsWrites], {
        meta: before,
        cards: snapshot,
        settings: ways,
      })
    })
  } catch (error) {
    wipe(key)
    if (prfKey !== current.prfKey) wipe(prfKey)
    throw error
  }
  if (session?.key === current.key) {
    openSession({ key, meta, prfKey })
  } else {
    wipe(key)
    if (prfKey !== current.prfKey) wipe(prfKey)
  }
  announceVaultChange()
}

/** Whether a key kept on this device opens the vault ("don't ask on this device", no lock). */
export async function isDeviceRemembered(): Promise<boolean> {
  const meta = session?.meta ?? (await getVaultMeta())
  return meta ? deviceKeyOpens(meta) : hasDeviceKey()
}

/**
 * "Don't ask on this device": keeps the data key in IndexedDB, so that the app opens unlocked.
 * Off forgets it.
 * @throws VaultLockedError (to turn it on; VaultKeyChangedError when another tab gave the vault a
 * new key: the key kept on the device is then left as it is), Error to turn it off when it is the
 * only way in
 */
export async function setRememberDevice(remember: boolean): Promise<void> {
  if (remember) {
    const current = unlocked()
    await writeForSession(current, [
      { store: SETTINGS_STORE, key: DEVICE_KEY, value: current.key },
      { store: SETTINGS_STORE, key: LEGACY_DEVICE_KEY, value: undefined },
    ])
  } else {
    if (!(await forgetDeviceKeyUnlessOnlyWayIn())) {
      throw new Error('Add a password or a passkey before locking the app')
    }
  }
}

/**
 * What a backup of this vault is sealed with, so that the master password opens it anywhere: a
 * copy of the data key (to wipe once used), the salt of the password's key and the data key
 * wrapped under it (absent for a 1.13 vault, whose password key is the data key). Null for a vault
 * without a password, or whose password is still in the 1.12 format: a backup then needs a
 * password of its own.
 */
export function vaultKdf(): { key: Key; salt: string; wrapped?: string } | null {
  const { key, meta } = unlocked()
  if (meta.kdf !== 'argon2id') return null
  return { key: new Uint8Array(key), salt: meta.salt, ...(meta.wrapped ? { wrapped: meta.wrapped.data } : {}) }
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
 * Save a loyalty card, sealed under the vault key. Refused (nothing written) when the vault got
 * another key in another tab meanwhile: this tab is locked then. A copy edited later than `card`
 * (in another tab) is never overwritten: it only takes when the card was last opened. A card that
 * was opened (`lastUsedAt`) and is no longer in the vault was deleted in another tab: it stays so.
 * @throws VaultLockedError, VaultKeyChangedError
 */
export async function saveCard(card: LoyaltyCard): Promise<void> {
  const current = unlocked()
  await retryOnChange(async () => {
    const snapshot = await readCards([card.id])
    if (card.lastUsedAt !== undefined && snapshot.values.get(card.id) === undefined) return
    const stored = await readStoredCard(current.key, card.id, snapshot.values.get(card.id))
    const kept =
      stored && editedAt(stored) > editedAt(card)
        ? { ...stored, lastUsedAt: Math.max(stored.lastUsedAt ?? 0, card.lastUsedAt ?? 0) }
        : card
    const sealed = await sealCard(current.key, kept)
    await writeForSession(current, [{ store: CARDS_STORE, key: card.id, value: sealed }], { cards: snapshot })
  })
  announce(CARDS_CHANGED)
}

async function openLastUsed(key: Key, sealed: unknown): Promise<Map<string, number>> {
  const text = await openSetting(key, sealed, LABELS.lastUsed)
  return new Map(text === undefined ? [] : (JSON.parse(text) as Array<[string, number]>))
}

/**
 * Records that a card was opened. The card is not written, so that whatever another tab or a sync writes in it at the
 * same time stays; one deleted meanwhile stays so.
 * @returns when, or undefined for a card that is no longer there
 * @throws VaultLockedError, VaultKeyChangedError
 */
export async function markCardUsed(id: string): Promise<number | undefined> {
  const current = unlocked()
  const at = await retryOnChange(async () => {
    const settings = await readSettings([LAST_USED])
    const db = await initDB()
    const ids = new Set((await db.getAllKeys(CARDS_STORE)).map(String))
    if (!ids.has(id)) return undefined
    const used = await openLastUsed(current.key, settings.get(LAST_USED))
    const at = Math.max(Date.now(), used.get(id) ?? 0)
    used.set(id, at)
    const text = JSON.stringify([...used].filter(([other]) => ids.has(other)))
    const value = await seal(current.key, text, LABELS.lastUsed)
    await writeForSession(current, [{ store: SETTINGS_STORE, key: LAST_USED, value }], { settings })
    return at
  })
  if (at !== undefined) tellOtherTabs(CARDS_CHANGED)
  return at
}

/** Fields that only make sense together: a number with its barcode format */
export const EDITED_TOGETHER: Array<Array<keyof CardEdit>> = [
  ['name', 'storeName'],
  ['barcodeData', 'barcodeFormat'],
  ['color'],
  ['notes'],
  ['tags'],
]

/** Whether two values of a card's field are the same; a missing one is an empty one. */
export function sameField(a: unknown, b: unknown): boolean {
  const text = (value: unknown) => (value === undefined || value === '' ? '[]' : JSON.stringify(value))
  return text(a) === text(b)
}

/** Whether two copies of a card say the same, whenever each was edited or last opened. */
export function sameContents(a: LoyaltyCard, b: LoyaltyCard): boolean {
  const fields = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof LoyaltyCard>
  return [...fields].every(field => field === 'updatedAt' || field === 'lastUsedAt' || sameField(a[field], b[field]))
}

/**
 * Changes a card: only the fields of `updates` that differ from `opened`, the card as it was when
 * the edit started, on top of the card as it is in the vault now. An edit made meanwhile in another
 * tab is kept, unless it is of the same field: which one wins is not decided here. Without a change nothing is
 * written; otherwise the new `updatedAt` is always later than the stored one, even one of the future (a backup from a device
 * whose clock was ahead).
 * @returns the card as it is in the vault now
 * @throws CardConflictError (nothing is written), VaultLockedError, VaultKeyChangedError
 */
export async function editCard(id: string, updates: CardEdit, opened: CardEdit): Promise<LoyaltyCard> {
  const current = unlocked()
  const written = await retryOnChange(async () => {
    const snapshot = await readCards([id])
    const read = await readStoredCard(current.key, id, snapshot.values.get(id))
    if (!read) throw new Error('Card not found')
    const stored = repairCard({ ...read })

    const changes: CardEdit = {}
    const conflicts: CardEdit = {}
    for (const fields of EDITED_TOGETHER) {
      const given = fields.filter(field => field in updates)
      if (given.every(field => sameField(updates[field], opened[field]))) continue
      const changedMeanwhile = fields.filter(field => !sameField(stored[field], opened[field]))
      const alike = given.every(field => sameField(updates[field], stored[field]))
      const target = changedMeanwhile.length > 0 && !alike ? conflicts : changes
      const source = target === conflicts ? stored : updates
      const taken = target === conflicts ? changedMeanwhile : given
      Object.assign(target, Object.fromEntries(taken.map(field => [field, source[field]])))
    }
    if (Object.keys(conflicts).length > 0) throw new CardConflictError(conflicts)

    // Saved as it was: a later date would pass for an edit, and undo a deletion made on another device
    if (sameContents({ ...stored, ...changes }, stored)) return stored
    const card: LoyaltyCard = { ...stored, ...changes, updatedAt: Math.max(Date.now(), editedAt(stored) + 1) }
    const sealed = await sealCard(current.key, card)
    await writeForSession(current, [{ store: CARDS_STORE, key: id, value: sealed }], { cards: snapshot })
    return card
  })
  announce(CARDS_CHANGED)
  return written
}

/**
 * The card stored as `value` under `id`, as this vault reads it: null when it does not open under
 * `key` (tampered, moved, sealed under another key) or is of a format this version does not know.
 * @throws anything but a failed decryption (pqbox not loading)
 */
async function readStoredCard(key: Key, id: string, value: unknown): Promise<LoyaltyCard | null> {
  if (!isObject(value)) return null
  const stored = value as StoredCard
  if (isSealed(stored)) {
    try {
      return JSON.parse(await unseal(key, stored, cardContext(id))) as LoyaltyCard
    } catch (error) {
      if (error instanceof DecryptionError) return null
      throw error
    }
  }
  return isPlainCard(stored) ? stored : null
}

/** The cards store as this vault reads it. */
interface CardsRead {
  cards: LoyaltyCard[]
  /** Among `cards`, those still stored in clear */
  strays: LoyaltyCard[]
  /** Records that are kept but cannot be read: no list and no backup has them */
  unreadable: number
}

async function readAllCards(key: Key): Promise<CardsRead> {
  // Read at once, then opened: a sync may write meanwhile, and one card would go before the other comes
  const { values } = await readCards()
  const cards: LoyaltyCard[] = []
  const strays: LoyaltyCard[] = []
  let unreadable = 0

  for (const [id, stored] of values) {
    if (!stored) continue
    const value = stored as StoredCard
    if (isSealed(value)) {
      const card = await readStoredCard(key, id, value)
      if (card) {
        cards.push(repairCard({ ...card }))
      } else {
        // Tampered with, or moved from another id: never shown, left for a backup to recover.
        console.error(`Card ${id} could not be decrypted`)
        unreadable++
      }
    } else if (isPlainCard(value)) {
      // Written in clear by an older version still open in another tab: `getAllCards` seals it.
      cards.push(repairCard({ ...value }))
      strays.push(value)
    } else {
      // A payload sealed under another password by an early version cannot be opened: left as is.
      unreadable++
    }
  }
  return { cards, strays, unreadable }
}

/**
 * How many records of the cards store this version cannot read. They are kept, but nothing shows
 * them and a backup leaves them out: to be said before anything is erased.
 * @throws VaultLockedError
 */
export async function countUnreadableCards(): Promise<number> {
  return (await readAllCards(unlocked().key)).unreadable
}

/**
 * Get all loyalty cards (most recently used first)
 * @throws VaultLockedError
 */
export async function getAllCards(): Promise<LoyaltyCard[]> {
  const { key } = unlocked()
  try {
    const { cards, strays } = await readAllCards(key)
    for (const card of strays) await saveCard(card)
    const used = await openLastUsed(key, (await readSettings([LAST_USED])).get(LAST_USED))
    for (const card of cards) {
      const at = used.get(card.id)
      if (at !== undefined) card.lastUsedAt = Math.max(at, card.lastUsedAt ?? 0)
    }

    return sortByRecentUse(cards)
  } catch (error) {
    throw new Error(`Failed to retrieve cards: ${error instanceof Error ? error.message : 'Unknown error'}`, { cause: error })
  }
}

/**
 * Delete a loyalty card
 * @throws VaultLockedError, VaultKeyChangedError
 */
export async function deleteCard(id: string): Promise<void> {
  const current = unlocked()
  await writeForSession(current, [{ store: CARDS_STORE, key: id, value: undefined }])
  announce(CARDS_CHANGED)
}

/** What `importCardsRaw` did. */
export interface ImportResult {
  /** Cards written */
  imported: number
  /**
   * Cards left out: a more recently edited copy was kept (the one in the vault, or a later one in
   * the list), the vault's says something else with the same date, or the vault holds a record
   * under that id that this version cannot read (kept as it is)
   */
  skipped: number
}

/** When a card was last edited (0 when unknown). */
export function editedAt(card: LoyaltyCard): number {
  const value = Number(card.updatedAt)
  return Number.isFinite(value) ? value : 0
}

/** Whether an imported card takes the place of the vault's (null: a record this version cannot read). */
function replaces(card: LoyaltyCard, stored: LoyaltyCard | null): boolean {
  if (!stored) return false
  if (editedAt(card) !== editedAt(stored)) return editedAt(card) > editedAt(stored)
  return sameContents(repairCard({ ...card }), repairCard({ ...stored }))
}

/**
 * Store cards (restore, Catima or shared import), sealed under the vault key, in one transaction.
 * A card whose stored copy was edited more recently (`updatedAt`) is skipped, and so is one whose
 * id holds a record this version cannot read: nothing newer, nothing unreadable, is overwritten.
 * With the same date and other contents, nothing tells which is the later: the stored one stays.
 * @throws VaultLockedError, VaultKeyChangedError (nothing is written then)
 */
export async function importCardsRaw(cards: LoyaltyCard[]): Promise<ImportResult> {
  const current = unlocked()
  const valid = cards.filter(card => typeof card.id === 'string' && card.id)
  if (valid.length < cards.length) console.error(`${cards.length - valid.length} card(s) without an id were not imported`)
  const ids = [...new Set(valid.map(card => card.id))]

  return retryOnChange(async () => {
    const snapshot = await readCards(ids)
    /** The copy that wins for each id so far; `incoming` when it comes from `cards` */
    const winners = new Map<string, { card: LoyaltyCard | null; incoming: boolean }>()
    for (const [id, value] of snapshot.values) {
      if (value === undefined) continue
      // null: a record this version cannot read, never replaced
      winners.set(id, { card: await readStoredCard(current.key, id, value), incoming: false })
    }

    let skipped = 0
    for (const card of valid) {
      const winner = winners.get(card.id)
      const older = winner?.incoming && winner.card && editedAt(winner.card) > editedAt(card)
      if (older || (winner && !winner.incoming && !replaces(card, winner.card))) {
        skipped++
        continue
      }
      if (winner?.incoming) skipped++
      winners.set(card.id, { card, incoming: true })
    }

    const writes: Write[] = []
    for (const [id, { card, incoming }] of winners) {
      if (incoming && card) writes.push({ store: CARDS_STORE, key: id, value: await sealCard(current.key, card) })
    }
    await writeForSession(current, writes, { cards: snapshot })
    announce(CARDS_CHANGED)
    return { imported: writes.length, skipped }
  })
}

/** What makes two cards the same one for the till: their barcode. */
function barcodeOf(card: LoyaltyCard): string {
  return `${card.barcodeFormat}|${card.barcodeData}`
}

/**
 * Stores the cards whose barcode the vault does not hold yet, sealed under the vault key, in one
 * transaction. Decided on every card of the vault: one added meanwhile by another tab (the same
 * link opened twice) makes it decide again.
 * @throws VaultLockedError, VaultKeyChangedError (nothing is written then)
 */
export async function importNewBarcodes(cards: LoyaltyCard[]): Promise<ImportResult> {
  const current = unlocked()
  const result = await retryOnChange(async () => {
    const snapshot = await readCards()
    const seen = new Set<string>()
    for (const [id, value] of snapshot.values) {
      const stored = await readStoredCard(current.key, id, value)
      if (stored) seen.add(barcodeOf(repairCard({ ...stored })))
    }
    const writes: Write[] = []
    for (const card of cards) {
      if (seen.has(barcodeOf(card))) continue
      seen.add(barcodeOf(card))
      writes.push({ store: CARDS_STORE, key: card.id, value: await sealCard(current.key, card) })
    }
    await writeForSession(current, writes, { cards: snapshot })
    return { imported: writes.length, skipped: cards.length - writes.length }
  })
  announce(CARDS_CHANGED)
  return result
}

/**
 * Update theme setting
 */
export async function updateTheme(theme: 'light' | 'dark' | 'auto'): Promise<void> {
  const db = await initDB()
  await db.put(SETTINGS_STORE, theme, 'theme')
}

/** Remember when the cards were last exported to a file, to say so in Settings. */
export async function saveLastBackup(at: number): Promise<void> {
  const db = await initDB()
  await db.put(SETTINGS_STORE, at, 'lastBackupAt')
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
 * An encrypted copy of the vault: its records exactly as stored (cards sealed, the vault and
 * passkey records), for a vault that cannot be opened here and is about to be erased. It opens
 * again, once restored, with what opened the vault (its password, its passkey). The keys kept on
 * this device are never in it: whoever holds the file holds only ciphertext.
 */
export interface EncryptedVaultCopy {
  app: 'loyalty-card-vault'
  kind: 'encrypted-vault-copy'
  version: 1
  exportedAt: number
  cards: Array<[string, unknown]>
  settings: Array<[string, unknown]>
}

/** Never copied: the keys kept on this device open the vault by themselves, and SYNC_KEY opens nothing elsewhere. */
const NOT_COPIED = new Set([DEVICE_KEY, LEGACY_DEVICE_KEY, SYNC_KEY])

/**
 * What JSON holds as it is: records, strings, numbers, booleans (never keys or bytes). A property
 * set to `undefined` (e.g. `notes: undefined` on a card of an earlier version) is one JSON leaves
 * out, as reading the record back would: it does not make the record unfit.
 */
function isPlainData(value: unknown): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(isPlainData)
  if (!isObject(value) || Object.getPrototypeOf(value) !== Object.prototype) return false
  return Object.values(value).every(item => item === undefined || isPlainData(item))
}

/** An encrypted copy of the vault, and how many of its records could not be put in it. */
export interface EncryptedCopyExport {
  blob: Blob
  /** Records left out (not plain data): an erase deletes them for good */
  skipped: number
}

/** The vault's records, as an encrypted copy (see `EncryptedVaultCopy`). Works locked. */
export async function exportEncryptedCopy(): Promise<EncryptedCopyExport> {
  const db = await initDB()
  const tx = db.transaction([CARDS_STORE, SETTINGS_STORE])
  const [cardKeys, cardValues, settingKeys, settingValues] = await Promise.all([
    tx.objectStore(CARDS_STORE).getAllKeys(),
    tx.objectStore(CARDS_STORE).getAll(),
    tx.objectStore(SETTINGS_STORE).getAllKeys(),
    tx.objectStore(SETTINGS_STORE).getAll(),
  ])
  await tx.done
  const cards = cardKeys.map((key, i): [string, unknown] => [String(key), cardValues[i]])
  const settings = settingKeys
    .map((key, i): [string, unknown] => [String(key), settingValues[i]])
    .filter(([key]) => !NOT_COPIED.has(key))
  const copy: EncryptedVaultCopy = {
    app: 'loyalty-card-vault',
    kind: 'encrypted-vault-copy',
    version: 1,
    exportedAt: Date.now(),
    cards: cards.filter(([, value]) => isPlainData(value)),
    settings: settings.filter(([, value]) => isPlainData(value)),
  }
  const skipped = cards.length + settings.length - copy.cards.length - copy.settings.length
  return { blob: new Blob([JSON.stringify(copy)], { type: 'application/json' }), skipped }
}

function entriesOf(list: unknown): Array<[string, unknown]> {
  if (!Array.isArray(list)) return []
  return list.filter(
    (entry): entry is [string, unknown] =>
      Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string' && isPlainData(entry[1])
  )
}

/**
 * Puts a vault back from an encrypted copy, on a device that has no vault: every record as it was
 * (a card already on this device under the same id is kept, never replaced). The vault then opens
 * as it did, with its password or its passkey.
 * @throws Error for a file that is not an encrypted copy, or when a vault exists (nothing is written)
 */
export async function restoreEncryptedCopy(text: string): Promise<void> {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = null
  }
  if (
    !isObject(parsed) ||
    parsed.app !== 'loyalty-card-vault' ||
    parsed.kind !== 'encrypted-vault-copy' ||
    parsed.version !== 1
  ) {
    throw new Error('This file is not an encrypted copy of a vault')
  }
  const settings = entriesOf(parsed.settings).filter(([key]) => !NOT_COPIED.has(key))
  if (!settings.some(([key]) => key === VAULT_KEY)) throw new Error('This copy holds no vault')
  const cards = entriesOf(parsed.cards)

  await retryOnChange(async () => {
    const snapshot = await readCards()
    await writeAll(
      [
        ...cards
          .filter(([id]) => !snapshot.values.has(id))
          .map(([id, value]): Write => ({ store: CARDS_STORE, key: id, value: value as StoredCard })),
        ...settings.map(
          ([key, value]): Write => ({ store: SETTINGS_STORE, key, value: value as CardVaultDB['settings']['value'] })
        ),
      ],
      { noVault: true, cards: snapshot }
    )
  })
  announceVaultChange()
}

/**
 * A card without when it was last opened: each device has its own. As it comes out of a sealed record, where nothing is
 * `undefined`, also when it is still in clear.
 */
function toSync(card: LoyaltyCard): LoyaltyCard {
  return JSON.parse(JSON.stringify({ ...card, lastUsedAt: undefined })) as LoyaltyCard
}

/**
 * Every card, opened, by id, for `sync.ts`. One that does not open (damaged, or of a format this version does not know)
 * is only named: it must neither replace a copy that can be read elsewhere, nor pass for deleted.
 * @throws VaultLockedError, VaultKeyChangedError
 */
export async function readCardsToSync(): Promise<{ cards: Map<string, LoyaltyCard>; unreadable: Set<string> }> {
  const current = unlocked()
  const { values } = await readCards()
  const cards = new Map<string, LoyaltyCard>()
  const unreadable = new Set<string>()
  for (const [id, value] of values) {
    const card = await readStoredCard(current.key, id, value)
    if (card) cards.set(id, toSync(card))
    else unreadable.add(id)
  }
  // Under another key since, every card would look damaged
  if (session?.key !== current.key) throw new VaultLockedError()
  if (!usesKeyOf(await readRawMeta(), current.meta)) throw new VaultKeyChangedError()
  return { cards, unreadable }
}

/**
 * Writes and deletes the cards that a sync brings, sealed under this vault's key, in one transaction. The cards here are
 * told apart from `expected` once opened, and the records they were in are compared again where it writes.
 * One that an import would not take, being older than the card here, is a version the user puts back: it is dated after
 * that card, or an older backup would undo the choice. For the same reason, a deleted card that is put back is dated now.
 * @param expected these cards as `readCardsToSync` gave them, absent when there was none
 * @param wrote called when all is written, but one was given another date: read them again
 * @param putBack whether the user puts these cards back, rather than a sync
 * @returns false then, and when one of them is not as `expected` any more: nothing is written
 * @throws VaultLockedError, VaultKeyChangedError
 */
export async function writeSyncedCards(
  put: Map<string, LoyaltyCard>,
  remove: string[],
  expected: Map<string, LoyaltyCard>,
  wrote: () => void = () => {},
  putBack = false
): Promise<boolean> {
  const current = unlocked()
  const snapshot = await readCards([...put.keys(), ...remove])
  const writes: Write[] = []
  let asGiven = true
  for (const [id, value] of snapshot.values) {
    const here = value === undefined ? undefined : await readStoredCard(current.key, id, value)
    if (here === null || !sameRecord(here && toSync(here), expected.get(id))) return false
    let card = put.get(id)
    if (card && (here ? !replaces(card, here) : putBack)) {
      card = { ...card, updatedAt: here ? editedAt(here) + 1 : Math.max(Date.now(), editedAt(card) + 1) }
      asGiven = false
    }
    writes.push({
      store: CARDS_STORE,
      key: id,
      value: card && (await sealCard(current.key, { ...card, id, lastUsedAt: here?.lastUsedAt })),
    })
  }
  try {
    await writeForSession(current, writes, { cards: snapshot })
  } catch (error) {
    if (error instanceof ChangedMeanwhileError) return false
    throw error
  }
  notifyAll(cardListeners)
  tellOtherTabs(CARDS_CHANGED)
  if (!asGiven) wrote()
  return asGiven
}

/**
 * The key that seals what localkeep stores on this device: its settings, the token of the storage and its safety copies
 * then open with the vault, and follow it from one password to the next.
 * @param beforeNew called when there is none, or when it is lost (a tab of an earlier version changed the password):
 * what was sealed under it opens no more
 * @throws VaultLockedError, VaultKeyChangedError
 */
export async function getSyncKey(beforeNew: () => Promise<void> = async () => {}): Promise<CryptoKey> {
  const current = unlocked()
  const raw = await retryOnChange(async () => {
    const settings = await readSettings([SYNC_KEY, VAULT_KEY])
    const text = await openSetting(current.key, settings.get(SYNC_KEY), LABELS.syncKey)
    if (text !== undefined) return base64ToBytes(text)
    // Not lost, but of another session's key: another tab changed the password, and this one is about to hear of it
    if (!usesKeyOf(settings.get(VAULT_KEY), current.meta)) throw new VaultKeyChangedError()
    await beforeNew()
    const made = await randomKey()
    const value = await seal(current.key, bytesToBase64(made), LABELS.syncKey)
    await writeForSession(current, [{ store: SETTINGS_STORE, key: SYNC_KEY, value }], { settings })
    return made as Uint8Array<ArrayBuffer>
  })
  try {
    return await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
  } finally {
    wipe(raw)
  }
}

/**
 * Clear all data (cards, settings and the vault itself), then lock. The other tabs are told. What localkeep keeps here
 * goes first, and nothing else is erased when that fails; what is on the user's own storage stays.
 * Use with caution - this will delete everything!
 */
export async function clearAllData(): Promise<void> {
  await sync.forget()
  const db = await initDB()
  const tx = db.transaction([CARDS_STORE, SETTINGS_STORE], 'readwrite')
  await Promise.all([tx.objectStore(CARDS_STORE).clear(), tx.objectStore(SETTINGS_STORE).clear(), tx.done])
  endSession()
  announceVaultChange()
}
