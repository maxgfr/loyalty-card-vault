/**
 * Vaults, backups and share links written by earlier versions open, and the vaults move to the
 * current format without losing anything. The fixtures were written by that code itself
 * (src/test/fixtures, see src/test/legacy-1.12/generate-fixtures.test.ts and
 * scripts/fixtures/generate-1.13.fixture.ts); vaults with a 1.12 device key (a non-extractable
 * CryptoKey, which no file can hold) are made here with the frozen 1.12 code of src/test/legacy-1.12.
 */
import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { IDBFactory, IDBObjectStore as FakeObjectStore } from 'fake-indexeddb'
import { openDB } from 'idb'
import type { LoyaltyCard } from '../types'

type Storage = typeof import('./storage')
type LegacyStorage = typeof import('../test/legacy-1.12/storage')

/** The PRF output the mocked authenticator gives back. */
const passkey = vi.hoisted(() => ({ prf: new Uint8Array(32).buffer as ArrayBuffer }))
vi.mock('./passkey', async importOriginal => ({
  ...(await importOriginal<typeof import('./passkey')>()),
  createPasskey: async () => ({ credentialId: 'bmV3LXBhc3NrZXk=', prfOutput: passkey.prf.slice(0) }),
  getPrfOutput: async () => passkey.prf.slice(0),
}))
vi.mock('../test/legacy-1.12/passkey', async importOriginal => ({
  ...(await importOriginal<typeof import('../test/legacy-1.12/passkey')>()),
  createPasskey: async () => ({ credentialId: 'bGVnYWN5LXBhc3NrZXk=', prfOutput: passkey.prf.slice(0) }),
  getPrfOutput: async () => passkey.prf.slice(0),
}))

interface VaultFixture {
  password?: string
  prf?: string
  cards: LoyaltyCard[]
  db: { cards: Record<string, unknown>; settings: Record<string, unknown> }
}
interface FileFixture {
  password?: string
  cards: LoyaltyCard[]
  file: string
}
interface LinkFixture {
  password: string
  cards: LoyaltyCard[]
  encoded: string
}

function fixture<T>(path: string): T {
  return JSON.parse(readFileSync(resolve('src/test/fixtures', path), 'utf8')) as T
}

const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), c => c.charCodeAt(0))

/** Writes a fixture's database as the browser held it ({ $bytes } back to bytes). */
async function seed(dump: VaultFixture['db']): Promise<void> {
  const db = await openDB('loyalty-card-vault', 1, {
    upgrade(d) {
      d.createObjectStore('cards')
      d.createObjectStore('settings')
    },
  })
  const revive = (value: unknown) =>
    typeof value === 'object' && value !== null && '$bytes' in value
      ? fromBase64((value as { $bytes: string }).$bytes)
      : value
  for (const [key, value] of Object.entries(dump.cards)) await db.put('cards', revive(value), key)
  for (const [key, value] of Object.entries(dump.settings)) await db.put('settings', revive(value), key)
  db.close()
}

/** Everything IndexedDB holds; a CryptoKey shows as its algorithm, bytes as base64. */
async function rawDump(): Promise<{ cards: Record<string, unknown>; settings: Record<string, unknown> }> {
  const db = await openDB('loyalty-card-vault', 1)
  const dump = { cards: {} as Record<string, unknown>, settings: {} as Record<string, unknown> }
  for (const store of ['cards', 'settings'] as const) {
    for (const key of await db.getAllKeys(store)) {
      const value = await db.get(store, key)
      dump[store][String(key)] = ArrayBuffer.isView(value)
        ? { $bytes: btoa(String.fromCharCode(...new Uint8Array(value.buffer, value.byteOffset, value.byteLength))) }
        : value && typeof value === 'object' && 'algorithm' in value && 'usages' in value
          ? { $cryptoKey: (value as CryptoKey).algorithm.name }
          : value
    }
  }
  db.close()
  return dump
}

const byId = (cards: LoyaltyCard[]) => [...cards].sort((a, b) => a.id.localeCompare(b.id))

/** Nothing of a 1.12 vault is left: cards, vault record, passkey record and device key. */
function expectNoLegacyRecord(dump: Awaited<ReturnType<typeof rawDump>>): void {
  for (const value of Object.values(dump.cards)) expect(value).toMatchObject({ v: 2 })
  expect(dump.settings.vault).toMatchObject({ version: 2 })
  if (dump.settings.passkey) expect(dump.settings.passkey).toMatchObject({ version: 2 })
  expect(dump.settings.deviceKey).toBeUndefined()
}

function expectNoSecretInClear(dump: unknown, cards: LoyaltyCard[], password?: string): void {
  const text = JSON.stringify(dump)
  for (const card of cards) {
    expect(text).not.toContain(card.barcodeData)
    expect(text).not.toContain(card.name)
  }
  if (password) expect(text).not.toContain(password)
}

/** The next card write is refused, as a full disk does: the transaction is aborted. */
function failOnCardWrite(): void {
  const put = FakeObjectStore.prototype.put
  vi.spyOn(FakeObjectStore.prototype, 'put').mockImplementation(function (
    this: InstanceType<typeof FakeObjectStore>,
    value: unknown,
    key?: IDBValidKey
  ) {
    if (this.name === 'cards' && typeof value === 'object' && value !== null && (value as { v?: number }).v === 2) {
      this.transaction.abort()
      throw new DOMException('quota', 'QuotaExceededError')
    }
    return put.call(this, value, key)
  })
}

let storage: Storage

/** A new page load: the modules (and the key in memory) start over, IndexedDB stays. */
async function relaunch(): Promise<Storage> {
  vi.resetModules()
  storage = await import('./storage')
  return storage
}

/** The 1.12 code, on the same database. */
async function legacy(): Promise<LegacyStorage> {
  vi.resetModules()
  return import('../test/legacy-1.12/storage')
}

const readText = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(blob)
  })
const fileOf = (text: string) => ({ text: async () => text }) as unknown as File

beforeEach(async () => {
  passkey.prf = new Uint8Array(32).fill(9).buffer
  globalThis.indexedDB = new IDBFactory()
  await relaunch()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('a 1.12 password vault', () => {
  const vault = fixture<VaultFixture>('v1.12/password-vault.json')

  it('opens with its usual password, moves to the new format in one go, then opens in it', async () => {
    await seed(vault.db)
    expect(await storage.getVaultState()).toBe('locked')
    expect(await storage.hasPassword()).toBe(true)
    expect(await storage.hasPasskeyUnlock()).toBe(false)

    await storage.unlockVault(vault.password!)
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))

    const migrated = await rawDump()
    expectNoLegacyRecord(migrated)
    expectNoSecretInClear(migrated, vault.cards, vault.password)
    expect(Object.keys(migrated.cards).sort()).toEqual(Object.keys(vault.db.cards).sort())
    expect(migrated.settings.vault).toMatchObject({ version: 2, kdf: 'argon2id' })
    expect(Object.keys(migrated.settings.vault as object).sort()).toEqual(['check', 'kdf', 'salt', 'version', 'wrapped'])
    // Preferences and the last opened card are kept
    expect(migrated.settings.theme).toBe('dark')
    expect(migrated.settings.lastOpenCardId).toBe(vault.cards[1].id)

    // The second unlock reads the new format and changes nothing
    await relaunch()
    expect(await storage.getVaultState()).toBe('locked')
    await expect(storage.unlockVault('Wrong-Horse-12')).rejects.toBeInstanceOf(storage.WrongPasswordError)
    await storage.unlockVault(vault.password!)
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))
    expect(await rawDump()).toEqual(migrated)
  })

  it('a wrong password changes nothing', async () => {
    await seed(vault.db)
    const before = await rawDump()
    await expect(storage.unlockVault('Wrong-Horse-12')).rejects.toBeInstanceOf(storage.WrongPasswordError)
    expect(await storage.getVaultState()).toBe('locked')
    expect(await rawDump()).toEqual(before)
  })

  it('a failure while writing the new format leaves the 1.12 vault as it was, and it opens next time', async () => {
    await seed(vault.db)
    const before = await rawDump()
    failOnCardWrite()
    await expect(storage.unlockVault(vault.password!)).rejects.toThrow()
    vi.restoreAllMocks()
    expect(await storage.getVaultState()).toBe('locked')
    expect(await rawDump()).toEqual(before)

    await relaunch()
    await storage.unlockVault(vault.password!)
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))
    expectNoLegacyRecord(await rawDump())
  })

  it('keeps every record it cannot decrypt, as it was', async () => {
    // A card sealed by another 1.12 vault, and a payload an early version sealed per card
    const stranger = fixture<VaultFixture>('v1.12/passkey-vault.json')
    const foreign = Object.values(stranger.db.cards)[0]
    const early = { iv: 'aXZpdml2aXZpdml2', data: 'ZGF0YQ==', salt: 'c2FsdHNhbHRzYWx0c2FsdA==' }
    // A record this vault's key opens, but that is no card (no id to seal it under)
    const crypto112 = await import('../test/legacy-1.12/crypto')
    const meta = vault.db.settings.vault as { salt: string; iterations: number }
    const key112 = await crypto112.deriveVaultKey(vault.password!, meta.salt, meta.iterations)
    const noId = { v: 1, ...(await crypto112.seal(key112, JSON.stringify({ name: 'No id' }), 'card:noid')) }
    await seed({ ...vault.db, cards: { ...vault.db.cards, foreign, early, noid: noId } })
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await storage.unlockVault(vault.password!)
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))
    const dump = await rawDump()
    expect(dump.cards.foreign).toEqual(foreign)
    expect(dump.cards.early).toEqual(early)
    expect(dump.cards.noid).toEqual(noId)
  })

  it('setting up is never offered over it: it is a vault, not "none"', async () => {
    await seed(vault.db)
    const before = await rawDump()
    expect(await storage.getVaultState()).toBe('locked')
    await expect(storage.createVault('Another-Pass-1')).rejects.toThrow('A vault already exists')
    await expect(storage.createVaultWithoutLock()).rejects.toThrow('A vault already exists')
    expect(await rawDump()).toEqual(before)
  })
})

describe('a 1.12 password vault that also opens with a passkey', () => {
  const vault = fixture<VaultFixture>('v1.12/password-passkey-vault.json')

  beforeEach(async () => {
    passkey.prf = fromBase64(vault.prf!).buffer
    await seed(vault.db)
  })

  it('moved by the passkey: the password keeps working, through PBKDF2 until it is typed once', async () => {
    expect(await storage.hasPasskeyUnlock()).toBe(true)
    await storage.unlockWithPasskey()
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))
    let dump = await rawDump()
    expectNoLegacyRecord(dump)
    expectNoSecretInClear(dump, vault.cards, vault.password)
    // The password cannot be derived with Argon2id without being typed: the 1.12 key opens a bridge
    expect(dump.settings.vault).toMatchObject({ version: 2, kdf: 'pbkdf2-sha256', iterations: 600000 })
    expect(dump.settings.vault).toHaveProperty('bridge')
    expect(dump.settings.passkey).toMatchObject({ version: 2 })

    // The passkey opens the new format
    await relaunch()
    await storage.unlockWithPasskey()
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))

    // A wrong password changes nothing
    await relaunch()
    const before = await rawDump()
    await expect(storage.unlockVault('Both-Ways-0000')).rejects.toBeInstanceOf(storage.WrongPasswordError)
    expect(await rawDump()).toEqual(before)

    // The password still opens it, and moves to Argon2id: the bridge goes
    await storage.unlockVault(vault.password!)
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))
    dump = await rawDump()
    expect(dump.settings.vault).toMatchObject({ version: 2, kdf: 'argon2id' })
    expect(dump.settings.vault).not.toHaveProperty('bridge')
    expect(JSON.stringify(dump)).not.toContain('pbkdf2')

    // Both ways in, in the new format
    await relaunch()
    await storage.unlockVault(vault.password!)
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))
    await relaunch()
    await storage.unlockWithPasskey()
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))
    expect(await rawDump()).toEqual(dump)
  })

  it('moved by the password: the 1.12 passkey record keeps working until it is used once', async () => {
    await storage.unlockVault(vault.password!)
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))
    let dump = await rawDump()
    expect(dump.settings.vault).toMatchObject({ version: 2, kdf: 'argon2id' })
    expect(dump.settings.vault).toHaveProperty('bridge')
    // Not used: still the 1.12 record
    expect(dump.settings.passkey).toEqual(vault.db.settings.passkey)

    await relaunch()
    await storage.unlockWithPasskey()
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))
    dump = await rawDump()
    expectNoLegacyRecord(dump)
    expect(dump.settings.vault).not.toHaveProperty('bridge')

    await relaunch()
    await storage.unlockWithPasskey()
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))
    await relaunch()
    await storage.unlockVault(vault.password!)
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))
    expect(await rawDump()).toEqual(dump)
  })

  it('another passkey changes nothing', async () => {
    const before = await rawDump()
    passkey.prf = new Uint8Array(32).fill(1).buffer
    await expect(storage.unlockWithPasskey()).rejects.toBeInstanceOf(storage.PasskeyMismatchError)
    expect(await rawDump()).toEqual(before)
  })

  it('a forgotten password is reset with the passkey, and nothing of 1.12 is left', async () => {
    await storage.unlockWithPasskey()
    await storage.setVaultPassword('Brand-New-Pass-1')
    const dump = await rawDump()
    expectNoLegacyRecord(dump)
    expect(dump.settings.vault).toMatchObject({ kdf: 'argon2id' })
    expect(dump.settings.vault).not.toHaveProperty('bridge')

    await relaunch()
    await expect(storage.unlockVault(vault.password!)).rejects.toBeInstanceOf(storage.WrongPasswordError)
    await storage.unlockVault('Brand-New-Pass-1')
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))
    await relaunch()
    await storage.unlockWithPasskey()
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))
  })

  it('a backup of the bridged vault needs a password of its own, until the password is typed', async () => {
    const backup = await import('./backup')
    await storage.unlockWithPasskey()
    await expect(backup.exportBackup()).rejects.toBeInstanceOf(backup.BackupPasswordRequiredError)
    const text = await readText(await backup.exportBackup('Backup-Pass-42'))

    await relaunch()
    await storage.unlockVault(vault.password!)
    const own = await import('./backup')
    // Now the master password opens backups
    const withMaster = await readText(await own.exportBackup())
    await storage.clearAllData()
    await storage.createVault('Elsewhere-123')
    expect(await own.importBackup(fileOf(text), 'Backup-Pass-42')).toMatchObject({ success: true, cardCount: 3 })
    expect(await own.importBackup(fileOf(withMaster), vault.password!)).toMatchObject({ success: true, cardCount: 3 })
  })
})

describe('a 1.12 vault with a passkey and no password', () => {
  const vault = fixture<VaultFixture>('v1.12/passkey-vault.json')

  beforeEach(async () => {
    passkey.prf = fromBase64(vault.prf!).buffer
    await seed(vault.db)
  })

  it('opens with its passkey, moves to the new format, then opens in it', async () => {
    expect(await storage.getVaultState()).toBe('locked')
    expect(await storage.hasPassword()).toBe(false)
    await storage.unlockWithPasskey()
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))
    const dump = await rawDump()
    expectNoLegacyRecord(dump)
    expectNoSecretInClear(dump, vault.cards)
    expect(dump.settings.vault).toEqual({ version: 2, kdf: 'none', check: expect.anything() })

    await relaunch()
    await storage.unlockWithPasskey()
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))
    expect(await rawDump()).toEqual(dump)
  })

  it('another passkey, or a failed write, changes nothing', async () => {
    const before = await rawDump()
    passkey.prf = new Uint8Array(32).fill(1).buffer
    await expect(storage.unlockWithPasskey()).rejects.toBeInstanceOf(storage.PasskeyMismatchError)
    expect(await rawDump()).toEqual(before)

    passkey.prf = fromBase64(vault.prf!).buffer
    failOnCardWrite()
    await expect(storage.unlockWithPasskey()).rejects.toThrow()
    vi.restoreAllMocks()
    expect(await rawDump()).toEqual(before)
    expect(await storage.getVaultState()).toBe('locked')
  })
})

describe('1.12 vaults with a device key (made by the 1.12 code: a CryptoKey cannot be a file)', () => {
  const cards = fixture<VaultFixture>('v1.12/password-vault.json').cards

  async function make(setup: (old: LegacyStorage) => Promise<void>): Promise<void> {
    const old = await legacy()
    await setup(old)
    for (const card of cards) await old.saveCard(card)
    await relaunch()
  }

  it('a vault without a lock opens straight away, moved to the new format', async () => {
    await make(old => old.createVaultWithoutLock())
    expect((await rawDump()).settings.deviceKey).toEqual({ $cryptoKey: 'AES-GCM' })

    expect(await storage.getVaultState()).toBe('unlocked')
    expect(byId(await storage.getAllCards())).toEqual(byId(cards))
    const dump = await rawDump()
    expectNoLegacyRecord(dump)
    expectNoSecretInClear(dump, cards)
    expect(dump.settings.vaultDeviceKey).toHaveProperty('$bytes')
    expect(dump.settings.vault).not.toHaveProperty('bridge')

    await relaunch()
    expect(await storage.getVaultState()).toBe('unlocked')
    expect(byId(await storage.getAllCards())).toEqual(byId(cards))
    expect(await rawDump()).toEqual(dump)
  })

  it('a failure while moving it leaves the 1.12 vault as it was, and it opens next time', async () => {
    await make(old => old.createVaultWithoutLock())
    const before = await rawDump()
    failOnCardWrite()
    await expect(storage.getVaultState()).rejects.toThrow()
    vi.restoreAllMocks()
    expect(await rawDump()).toEqual(before)

    await relaunch()
    expect(await storage.getVaultState()).toBe('unlocked')
    expect(byId(await storage.getAllCards())).toEqual(byId(cards))
  })

  it('a password vault with "don\'t ask on this device": the password keeps working after Lock Now', async () => {
    await make(async old => {
      await old.createVault('Remembered-12')
      await old.setRememberDevice(true)
    })
    expect(await storage.getVaultState()).toBe('unlocked')
    expect(byId(await storage.getAllCards())).toEqual(byId(cards))
    expect((await rawDump()).settings.vault).toMatchObject({ kdf: 'pbkdf2-sha256' })

    await relaunch()
    expect(await storage.getVaultState()).toBe('unlocked')
    await storage.lockVault()
    await relaunch()
    expect(await storage.getVaultState()).toBe('locked')
    await expect(storage.unlockVault('Remembered-13')).rejects.toBeInstanceOf(storage.WrongPasswordError)
    await storage.unlockVault('Remembered-12')
    expect(byId(await storage.getAllCards())).toEqual(byId(cards))
    const dump = await rawDump()
    expectNoLegacyRecord(dump)
    expect(dump.settings.vault).toMatchObject({ kdf: 'argon2id' })
    expect(dump.settings.vault).not.toHaveProperty('bridge')
  })

  it('a password vault with a passkey and the device key: every way in still works', async () => {
    passkey.prf = new Uint8Array(32).fill(4).buffer
    await make(async old => {
      await old.createVault('Three-Ways-123')
      await old.enablePasskeyUnlock('Three-Ways-123')
      await old.setRememberDevice(true)
    })
    expect(await storage.getVaultState()).toBe('unlocked')
    expect(byId(await storage.getAllCards())).toEqual(byId(cards))
    await storage.lockVault()

    await relaunch()
    await storage.unlockWithPasskey()
    expect(byId(await storage.getAllCards())).toEqual(byId(cards))
    await relaunch()
    await storage.unlockVault('Three-Ways-123')
    expect(byId(await storage.getAllCards())).toEqual(byId(cards))
    const dump = await rawDump()
    expectNoLegacyRecord(dump)
    expect(dump.settings.vault).not.toHaveProperty('bridge')
  })

  it('a vault without a lock that got a passkey: the passkey works once the device key is off', async () => {
    passkey.prf = new Uint8Array(32).fill(5).buffer
    await make(async old => {
      await old.createVaultWithoutLock()
      await old.enablePasskeyUnlock()
    })
    expect(await storage.getVaultState()).toBe('unlocked')
    expect((await rawDump()).settings.passkey).toMatchObject({ version: 1 })
    await storage.setRememberDevice(false)

    await relaunch()
    expect(await storage.getVaultState()).toBe('locked')
    await storage.unlockWithPasskey()
    expect(byId(await storage.getAllCards())).toEqual(byId(cards))
    expectNoLegacyRecord(await rawDump())
  })

  it('going back to 1.12 after the move never removes the new device key', async () => {
    await make(old => old.createVaultWithoutLock())
    expect(await storage.getVaultState()).toBe('unlocked')
    const moved = await rawDump()

    // 1.12 cannot open it (it deletes only a `deviceKey` it cannot use, and there is none now)...
    const old = await legacy()
    expect(await old.getVaultState()).toBe('locked')
    expect(await rawDump()).toEqual(moved)
    // ...and this version opens it again
    await relaunch()
    expect(await storage.getVaultState()).toBe('unlocked')
    expect(byId(await storage.getAllCards())).toEqual(byId(cards))
  })
})

describe('1.13 vaults (pqbox, before the migration existed)', () => {
  it('a password vault with a passkey opens both ways, and its password can change', async () => {
    const vault = fixture<VaultFixture>('v1.13/password-passkey-vault.json')
    passkey.prf = fromBase64(vault.prf!).buffer
    await seed(vault.db)
    const before = await rawDump()

    await expect(storage.unlockVault('Argon-Vault-78')).rejects.toBeInstanceOf(storage.WrongPasswordError)
    await storage.unlockVault(vault.password!)
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))
    expect(await rawDump()).toEqual(before)
    await relaunch()
    await storage.unlockWithPasskey()
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))

    await storage.setVaultPassword('Changed-Pass-9')
    await relaunch()
    await storage.unlockVault('Changed-Pass-9')
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))
  })

  it('a vault without a lock opens straight away; its device key moves to its new name', async () => {
    const vault = fixture<VaultFixture>('v1.13/no-lock-vault.json')
    await seed(vault.db)
    expect(await storage.getVaultState()).toBe('unlocked')
    expect(byId(await storage.getAllCards())).toEqual(byId(vault.cards))
    const dump = await rawDump()
    expect(dump.settings.deviceKey).toBeUndefined()
    expect(dump.settings.vaultDeviceKey).toEqual(vault.db.settings.deviceKey)
    await relaunch()
    expect(await storage.getVaultState()).toBe('unlocked')
  })
})

describe('backups and share links of earlier versions', () => {
  async function importInto(file: FileFixture, password?: string) {
    await storage.createVault('Current-Vault-1')
    const backup = await import('./backup')
    return { backup, result: await backup.importBackup(fileOf(file.file), password) }
  }

  it('a 1.12 backup under the master password: asks for it, then imports every card', async () => {
    const file = fixture<FileFixture>('v1.12/backup-master-password.json')
    const { backup } = await importInto(file)
    const asFile = fileOf(file.file)
    expect(await backup.importBackup(asFile)).toMatchObject({ success: false, needsPassword: true })
    expect(await backup.importBackup(asFile, 'Wrong-Horse-12')).toMatchObject({ success: false, needsPassword: true })
    expect(await backup.importBackup(asFile, file.password)).toMatchObject({ success: true, cardCount: 3 })
    expect(byId(await storage.getAllCards())).toEqual(byId(file.cards))
  })

  it('a 1.12 backup under a password of its own', async () => {
    const file = fixture<FileFixture>('v1.12/backup-own-password.json')
    const { result } = await importInto(file, file.password)
    expect(result).toMatchObject({ success: true, cardCount: 3 })
    expect(byId(await storage.getAllCards())).toEqual(byId(file.cards))
  })

  it('a backup from before the round count was stored (100,000)', async () => {
    const file = fixture<FileFixture>('v1.12/backup-100k-iterations.json')
    const { result } = await importInto(file, file.password)
    expect(result).toMatchObject({ success: true, cardCount: 3 })
  })

  it('an unencrypted backup', async () => {
    const file = fixture<FileFixture>('v1.12/backup-plain.json')
    const { result } = await importInto(file)
    expect(result).toMatchObject({ success: true, cardCount: 3 })
    expect(byId(await storage.getAllCards())).toEqual(byId(file.cards))
  })

  it('a 1.13 backup under the master password', async () => {
    const file = fixture<FileFixture>('v1.13/backup-master-password.json')
    const { result } = await importInto(file, file.password)
    expect(result).toMatchObject({ success: true, cardCount: 2 })
    expect(byId(await storage.getAllCards())).toEqual(byId(file.cards))
  })

  it('a 1.12 backup asking for more PBKDF2 rounds than 1.12 ever wrote is refused before any work', async () => {
    const file = fixture<FileFixture>('v1.12/backup-master-password.json')
    const crafted = JSON.parse(file.file)
    crafted.cards.iterations = 1_000_000_000
    const { result } = await importInto({ ...file, file: JSON.stringify(crafted) })
    expect(result).toMatchObject({ success: false })
    const start = Date.now()
    const backup = await import('./backup')
    expect(await backup.importBackup(fileOf(JSON.stringify(crafted)), file.password)).toMatchObject({ success: false })
    expect(Date.now() - start).toBeLessThan(200)
  })

  it('a 1.12 share link opens with its 6-character password, typed in any case', async () => {
    const link = fixture<LinkFixture>('v1.12/share-link.json')
    const { decodeShareURL } = await import('./share-url')
    expect(await decodeShareURL(link.encoded, link.password)).toEqual(link.cards)
    expect(await decodeShareURL(link.encoded, link.password.toLowerCase())).toEqual(link.cards)
    await expect(decodeShareURL(link.encoded, 'ZZZZZZ')).rejects.toThrow('Invalid share URL or incorrect password')
  })

  it('a 1.13 share link opens with its 16-character password, with or without hyphens', async () => {
    const link = fixture<LinkFixture>('v1.13/share-link.json')
    const { decodeShareURL } = await import('./share-url')
    expect(await decodeShareURL(link.encoded, link.password)).toEqual(link.cards)
    expect(await decodeShareURL(link.encoded, link.password.replace(/-/g, '').toLowerCase())).toEqual(link.cards)
  })
})
