/**
 * What must never happen to a vault that has real cards in it: a key deleted because pqbox did not
 * load, cards sealed by a tab under a key the vault no longer uses, a restore overwriting newer
 * cards, cards written by another tab lost by a re-seal or a migration.
 */
import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { openDB } from 'idb'
import type { LoyaltyCard } from '../types'
import { bytesToBase64 } from './crypto'
import { LABELS } from './crypto-format'
import { isCryptoKey, legacyImportKey, legacySeal } from './legacy-crypto'

type Storage = typeof import('./storage')

const passkey = vi.hoisted(() => ({ prf: new Uint8Array(32).fill(5).buffer as ArrayBuffer }))
vi.mock('./passkey', async importOriginal => ({
  ...(await importOriginal<typeof import('./passkey')>()),
  createPasskey: async () => ({ credentialId: 'c2FmZXR5', prfOutput: passkey.prf.slice(0) }),
  getPrfOutput: async () => passkey.prf.slice(0),
}))

/** Lets a test step in before an encryption or a decryption, as another tab or a failure would. */
const hooks = vi.hoisted(() => ({
  beforeSeal: null as null | ((context: string) => Promise<void> | void),
  beforeUnseal: null as null | ((context: string) => void),
}))
vi.mock('./crypto', async importOriginal => {
  const actual = await importOriginal<typeof import('./crypto')>()
  return {
    ...actual,
    seal: async (key: Uint8Array, text: string, context: string) => {
      await hooks.beforeSeal?.(context)
      return actual.seal(key, text, context)
    },
    unseal: async (key: Uint8Array, sealed: { data: string }, context: string) => {
      hooks.beforeUnseal?.(context)
      return actual.unseal(key, sealed, context)
    },
    wrapKey: async (wrappingKey: Uint8Array, key: Uint8Array, context: string) => {
      await hooks.beforeSeal?.(context)
      return actual.wrapKey(wrappingKey, key, context)
    },
  }
})

const CHECK_LABEL = 'loyalty-card-vault/v2/vault-check'
const VAULT_KEY_LABEL = 'loyalty-card-vault/v2/vault-key'
const PASSKEY_LABEL = 'loyalty-card-vault/v2/passkey'
const CARD_LABEL = 'loyalty-card-vault/v2/card:'

const card = (id: string, barcodeData: string, extra: Partial<LoyaltyCard> = {}): LoyaltyCard => ({
  id,
  name: `Card ${id}`,
  barcodeData,
  barcodeFormat: 'EAN_13',
  color: '#123456',
  createdAt: 1,
  updatedAt: 1,
  ...extra,
})

interface VaultFixture {
  password?: string
  cards: LoyaltyCard[]
  db: { cards: Record<string, unknown>; settings: Record<string, unknown> }
}

function fixture<T>(path: string): T {
  return JSON.parse(readFileSync(resolve('src/test/fixtures', path), 'utf8')) as T
}

const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), c => c.charCodeAt(0))

async function openRaw() {
  return openDB('loyalty-card-vault', 1, {
    upgrade(d) {
      d.createObjectStore('cards')
      d.createObjectStore('settings')
    },
  })
}

async function seed(dump: VaultFixture['db']): Promise<void> {
  const db = await openRaw()
  const revive = (value: unknown) =>
    typeof value === 'object' && value !== null && '$bytes' in value
      ? fromBase64((value as { $bytes: string }).$bytes)
      : value
  for (const [key, value] of Object.entries(dump.cards)) await db.put('cards', revive(value), key)
  for (const [key, value] of Object.entries(dump.settings)) await db.put('settings', revive(value), key)
  db.close()
}

async function rawSetting(key: string): Promise<unknown> {
  const db = await openRaw()
  const value = await db.get('settings', key)
  db.close()
  return value
}

async function rawCard(id: string): Promise<unknown> {
  const db = await openRaw()
  const value = await db.get('cards', id)
  db.close()
  return value
}

async function rawDump(): Promise<string> {
  const db = await openRaw()
  const dump = JSON.stringify({ cards: await db.getAll('cards'), settings: await db.getAll('settings') })
  db.close()
  return dump
}

/** A page of the app: a fresh copy of the module (its own key in memory) on the same database. */
async function tab(): Promise<Storage> {
  vi.resetModules()
  return import('./storage')
}

const readText = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(blob)
  })
const bytesOf = (value: unknown) => Array.from(value as Uint8Array)

const byId = (cards: LoyaltyCard[]) => [...cards].sort((a, b) => a.id.localeCompare(b.id))
const loadFailure = () => new TypeError('Failed to fetch dynamically imported module')
const RealBroadcastChannel = globalThis.BroadcastChannel

let storage: Storage

beforeEach(async () => {
  passkey.prf = new Uint8Array(32).fill(5).buffer
  hooks.beforeSeal = null
  hooks.beforeUnseal = null
  globalThis.indexedDB = new IDBFactory()
  globalThis.BroadcastChannel = RealBroadcastChannel
  storage = await tab()
})

afterEach(() => {
  vi.restoreAllMocks()
  globalThis.BroadcastChannel = RealBroadcastChannel
})

describe('the key kept on this device is never deleted on a failure', () => {
  it('pqbox failing to load while opening a vault without a lock: nothing is deleted, the next launch opens it', async () => {
    await storage.createVaultWithoutLock()
    await storage.saveCard(card('a', '4006381333931'))
    const deviceKey = await rawSetting('vaultDeviceKey')
    const before = await rawDump()

    hooks.beforeUnseal = context => {
      if (context === CHECK_LABEL) throw loadFailure()
    }
    const next = await tab()
    await expect(next.getVaultState()).rejects.toThrow('Failed to fetch')
    expect(await rawSetting('vaultDeviceKey')).toEqual(deviceKey)
    expect(await rawDump()).toBe(before)

    hooks.beforeUnseal = null
    const again = await tab()
    expect(await again.getVaultState()).toBe('unlocked')
    expect((await again.getAllCards()).map(c => c.id)).toEqual(['a'])
  })

  it('the same for a 1.13 vault without a lock (its key under its earlier name)', async () => {
    const vault = fixture<VaultFixture>('v1.13/no-lock-vault.json')
    await seed(vault.db)
    const before = await rawDump()

    hooks.beforeUnseal = context => {
      if (context === CHECK_LABEL) throw loadFailure()
    }
    await expect((await tab()).getVaultState()).rejects.toThrow('Failed to fetch')
    expect(await rawDump()).toBe(before)

    hooks.beforeUnseal = null
    const next = await tab()
    expect(await next.getVaultState()).toBe('unlocked')
    expect(byId(await next.getAllCards())).toEqual(byId(vault.cards))
  })

  it('a password typed while pqbox fails to load is not a wrong password, and nothing changes', async () => {
    await storage.createVault('Secret123')
    await storage.lockVault()
    const before = await rawDump()
    hooks.beforeUnseal = () => {
      throw loadFailure()
    }
    const next = await tab()
    const error = await next.unlockVault('Secret123').catch((e: unknown) => e)
    expect(error).not.toBeInstanceOf(next.WrongPasswordError)
    expect(await rawDump()).toBe(before)
  })

  it('keeps a key that does not open the vault (both names), without counting it as remembered', async () => {
    await storage.createVault('Secret123')
    const stranger = crypto.getRandomValues(new Uint8Array(32))
    const db = await openRaw()
    await db.put('settings', stranger, 'vaultDeviceKey')
    await db.put('settings', stranger, 'deviceKey')
    db.close()

    const next = await tab()
    expect(await next.getVaultState()).toBe('locked')
    expect(bytesOf(await rawSetting('vaultDeviceKey'))).toEqual(bytesOf(stranger))
    expect(bytesOf(await rawSetting('deviceKey'))).toEqual(bytesOf(stranger))
    await next.unlockVault('Secret123')
    expect(await next.isDeviceRemembered()).toBe(false)
  })

  it('a key that does not open the vault is no way in: the passkey stays the only one', async () => {
    await storage.createVaultWithPasskey()
    const db = await openRaw()
    await db.put('settings', crypto.getRandomValues(new Uint8Array(32)), 'vaultDeviceKey')
    db.close()
    await expect(storage.disablePasskeyUnlock()).rejects.toThrow()
    expect(await storage.hasPasskeyUnlock()).toBe(true)
  })
})

describe('a vault that has no way in left (a 1.13 vault without a lock whose key 1.13.2 deleted)', () => {
  it('stays a locked vault, nothing of it is deleted, and an encrypted copy keeps its records', async () => {
    const vault = fixture<VaultFixture>('v1.13/no-lock-vault.json')
    const settings = { ...vault.db.settings }
    delete settings.deviceKey
    await seed({ cards: vault.db.cards, settings })
    const before = await rawDump()

    expect(await storage.getVaultState()).toBe('locked')
    expect(await storage.isVaultFormatSupported()).toBe(true)
    expect(await storage.hasPassword()).toBe(false)
    expect(await storage.hasPasskeyUnlock()).toBe(false)
    await expect(storage.createVault('Secret123')).rejects.toThrow('A vault already exists')
    expect(await rawDump()).toBe(before)

    const copy = JSON.parse(await readText((await storage.exportEncryptedCopy()).blob))
    expect(copy.cards.map(([id]: [string]) => id).sort()).toEqual(Object.keys(vault.db.cards).sort())
  })
})

describe('a tab still holding a key the vault no longer uses', () => {
  it('cannot seal a card under it after the password changed in another tab, and locks', async () => {
    // Without the message between tabs: the write transaction itself refuses
    globalThis.BroadcastChannel = undefined as unknown as typeof BroadcastChannel
    const a = await tab()
    await a.createVault('Secret123')
    await a.saveCard(card('a', '111'))
    const b = await tab()
    await b.unlockVault('Secret123')
    await b.setVaultPassword('Newpass456', 'Secret123')

    await expect(a.saveCard(card('stale', '222'))).rejects.toBeInstanceOf(a.VaultKeyChangedError)
    await expect(a.deleteCard('a')).rejects.toBeInstanceOf(a.VaultLockedError)
    expect(await a.getVaultState()).toBe('locked')
    expect(await rawCard('stale')).toBeUndefined()

    const next = await tab()
    await next.unlockVault('Newpass456')
    expect((await next.getAllCards()).map(c => c.id)).toEqual(['a'])
  })

  it('is told by the other tab, and locks at once', async () => {
    const a = await tab()
    await a.createVault('Secret123')
    const changed = vi.fn()
    a.onVaultChange(changed)
    const b = await tab()
    await b.unlockVault('Secret123')
    await b.setVaultPassword('Newpass456', 'Secret123')

    await vi.waitFor(() => expect(changed).toHaveBeenCalled())
    expect(await a.getVaultState()).toBe('locked')
    await a.unlockVault('Newpass456')
    await a.saveCard(card('after', '333'))
    expect((await a.getAllCards()).map(c => c.id)).toEqual(['after'])
  })

  it('a vault without a lock re-keyed in another tab opens again here with the new device key', async () => {
    const a = await tab()
    await a.createVaultWithoutLock()
    await a.saveCard(card('a', '111'))
    const changed = vi.fn()
    a.onVaultChange(changed)
    const b = await tab()
    expect(await b.getVaultState()).toBe('unlocked')
    await b.setVaultPassword('Secret123')

    await vi.waitFor(() => expect(changed).toHaveBeenCalled())
    expect(await a.getVaultState()).toBe('unlocked')
    await a.saveCard(card('b', '222'))
    const next = await tab()
    await next.unlockVault('Secret123')
    expect((await next.getAllCards()).map(c => c.id).sort()).toEqual(['a', 'b'])
  })

  it('never writes its old key over the device key of a vault set up again in another tab', async () => {
    globalThis.BroadcastChannel = undefined as unknown as typeof BroadcastChannel
    const a = await tab()
    await a.createVault('Secret123')
    const b = await tab()
    await b.clearAllData()
    await b.createVaultWithoutLock()
    await b.saveCard(card('new', '444'))
    const deviceKey = await rawSetting('vaultDeviceKey')

    await expect(a.setRememberDevice(true)).rejects.toBeInstanceOf(a.VaultKeyChangedError)
    expect(await rawSetting('vaultDeviceKey')).toEqual(deviceKey)
    const next = await tab()
    expect(await next.getVaultState()).toBe('unlocked')
    expect((await next.getAllCards()).map(c => c.id)).toEqual(['new'])
  })

  it('a change that keeps the key (a passkey added in another tab) does not lock this tab', async () => {
    const a = await tab()
    await a.createVault('Secret123')
    const b = await tab()
    await b.unlockVault('Secret123')
    await b.enablePasskeyUnlock('Secret123')
    await a.saveCard(card('a', '111'))
    expect(await a.getVaultState()).toBe('unlocked')
    expect((await a.getAllCards()).map(c => c.id)).toEqual(['a'])
  })

  it('two tabs setting up a vault at once: one vault only, the other is refused', async () => {
    const a = await tab()
    const b = await tab()
    const results = await Promise.allSettled([a.createVault('Secret123'), b.createVault('Other4567')])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    const winner = results[0].status === 'fulfilled' ? 'Secret123' : 'Other4567'
    const next = await tab()
    await next.unlockVault(winner)
    expect(await next.getVaultState()).toBe('unlocked')
  })
})

describe('cards changed by another tab while the vault is sealed again', () => {
  it('a password change seals a card added meanwhile, and keeps an edit made meanwhile', async () => {
    const a = await tab()
    await a.createVault('Secret123')
    await a.saveCard(card('a', '111'))
    const b = await tab()
    await b.unlockVault('Secret123')

    hooks.beforeSeal = async context => {
      if (!context.startsWith(CARD_LABEL)) return
      hooks.beforeSeal = null
      await b.saveCard(card('late', '222'))
      await b.saveCard(card('a', '111', { name: 'Edited', updatedAt: 2 }))
    }
    await a.setVaultPassword('Newpass456', 'Secret123')

    const next = await tab()
    await next.unlockVault('Newpass456')
    expect(byId(await next.getAllCards())).toEqual(
      byId([card('a', '111', { name: 'Edited', updatedAt: 2 }), card('late', '222')])
    )
  })

  it('the 1.12 migration seals a card written meanwhile by an older version', async () => {
    const vault = fixture<VaultFixture>('v1.12/password-vault.json')
    await seed(vault.db)
    const late = card('late', '5012345678900', { name: 'Written meanwhile' })
    hooks.beforeSeal = async context => {
      if (!context.startsWith(CARD_LABEL)) return
      hooks.beforeSeal = null
      const db = await openRaw()
      await db.put('cards', late, late.id)
      db.close()
    }
    await storage.unlockVault(vault.password!)
    expect(byId(await storage.getAllCards())).toEqual(byId([...vault.cards, late]))
    expect(await rawDump()).not.toContain(late.barcodeData)
  })
})

describe('restoring cards', () => {
  it('keeps a stored copy edited more recently, and counts it as skipped', async () => {
    await storage.createVault('Secret123')
    await storage.saveCard(card('newer', '111', { name: 'Edited since', updatedAt: 20 }))
    await storage.saveCard(card('older', '222', { name: 'Before', updatedAt: 5 }))

    const result = await storage.importCardsRaw([
      card('newer', '111', { name: 'From the backup', updatedAt: 10 }),
      card('older', '222', { name: 'From the backup', updatedAt: 10 }),
      card('fresh', '333', { updatedAt: 10 }),
    ])
    expect(result).toEqual({ imported: 2, skipped: 1 })
    const cards = new Map((await storage.getAllCards()).map(c => [c.id, c.name]))
    expect(cards.get('newer')).toBe('Edited since')
    expect(cards.get('older')).toBe('From the backup')
    expect(cards.get('fresh')).toBe('Card fresh')
  })

  it('never overwrites a record it cannot read', async () => {
    await storage.createVault('Secret123')
    const db = await openRaw()
    await db.put('cards', { v: 3, data: 'ZnV0dXJl' }, 'future')
    db.close()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await storage.importCardsRaw([card('future', '111', { updatedAt: 99 })])).toEqual({ imported: 0, skipped: 1 })
    expect(await rawCard('future')).toEqual({ v: 3, data: 'ZnV0dXJl' })
  })

  it('of the same card twice in a list, the more recent wins', async () => {
    await storage.createVault('Secret123')
    const result = await storage.importCardsRaw([
      card('a', '111', { name: 'Recent', updatedAt: 9 }),
      card('a', '111', { name: 'Old', updatedAt: 3 }),
    ])
    expect(result).toEqual({ imported: 1, skipped: 1 })
    expect((await storage.getAllCards()).map(c => c.name)).toEqual(['Recent'])
  })

  it('keeps the stored copy when another one has its date, and counts it as skipped', async () => {
    await storage.createVault('Secret123')
    await storage.saveCard(card('merged', '111', { name: 'Renamed', notes: 'PIN 1234' }))
    await storage.saveCard(card('same', '222', { notes: '' }))
    const result = await storage.importCardsRaw([
      card('merged', '111', { notes: 'PIN 1234' }),
      card('same', '222', { lastUsedAt: 5 }),
    ])
    expect(result).toEqual({ imported: 1, skipped: 1 })
    expect((await storage.getAllCards()).find(c => c.id === 'merged')?.name).toBe('Renamed')
  })

  it('a backup of this vault reports the cards it skipped', async () => {
    const { exportBackup, importBackup } = await import('./backup')
    await storage.createVault('Secret123')
    await storage.saveCard(card('a', '111', { updatedAt: 1 }))
    const backup = await exportBackup()
    await storage.saveCard(card('a', '111', { name: 'Edited after the backup', updatedAt: 2 }))
    const file = { text: () => readText(backup) } as unknown as File
    expect(await importBackup(file)).toEqual({ success: true, cardCount: 0, skippedCount: 1 })
    expect((await storage.getAllCards()).map(c => c.name)).toEqual(['Edited after the backup'])
  })
})

describe('persistent storage', () => {
  it('is asked for once a vault is created or opened, unless already granted', async () => {
    const persist = vi.fn(async () => true)
    const persisted = vi.fn(async () => false)
    vi.stubGlobal('navigator', { ...navigator, storage: { persist, persisted } })
    try {
      await storage.createVault('Secret123')
      await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(1))
      const next = await tab()
      await next.unlockVault('Secret123')
      await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(2))

      persisted.mockResolvedValue(true)
      const third = await tab()
      await third.unlockVault('Secret123')
      await vi.waitFor(() => expect(persisted).toHaveBeenCalledTimes(3))
      expect(persist).toHaveBeenCalledTimes(2)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('a browser without it, or refusing it, changes nothing', async () => {
    vi.stubGlobal('navigator', {
      ...navigator,
      storage: { persist: async () => Promise.reject(new Error('no')), persisted: async () => false },
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await storage.createVault('Secret123')
      expect(await storage.getVaultState()).toBe('unlocked')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('an encrypted copy of the vault', () => {
  it('puts a locked vault back after an erase: it opens with its password', async () => {
    await storage.createVault('Secret123')
    await storage.saveCard(card('a', '4006381333931'))
    await storage.setRememberDevice(true)
    const text = await readText((await storage.exportEncryptedCopy()).blob)
    expect(text).not.toContain('4006381333931')
    expect(text).not.toContain('vaultDeviceKey')

    await storage.clearAllData()
    await storage.restoreEncryptedCopy(text)
    const next = await tab()
    expect(await next.getVaultState()).toBe('locked')
    await next.unlockVault('Secret123')
    expect((await next.getAllCards()).map(c => c.id)).toEqual(['a'])
  })

  it('never holds the key kept on this device, and is refused over an existing vault', async () => {
    await storage.createVaultWithoutLock()
    const text = await readText((await storage.exportEncryptedCopy()).blob)
    expect(JSON.parse(text).settings.map(([key]: [string]) => key)).not.toContain('vaultDeviceKey')
    const before = await rawDump()
    await expect(storage.restoreEncryptedCopy(text)).rejects.toThrow('A vault already exists')
    await expect(storage.restoreEncryptedCopy('{"cards": []}')).rejects.toThrow('not an encrypted copy')
    expect(await rawDump()).toBe(before)
  })
})

describe('vault formats', () => {
  it('a record written by a newer version is reported, and kept', async () => {
    const db = await openRaw()
    await db.put('settings', { version: 3, kdf: 'future', check: { data: 'ZGF0YQ==' } }, 'vault')
    db.close()
    expect(await storage.isVaultFormatSupported()).toBe(false)
    expect(await storage.getVaultState()).toBe('locked')
  })

  it('the current, 1.13 and 1.12 formats are read', async () => {
    expect(await storage.isVaultFormatSupported()).toBe(true)
    await seed(fixture<VaultFixture>('v1.12/password-vault.json').db)
    expect(await (await tab()).isVaultFormatSupported()).toBe(true)
    globalThis.indexedDB = new IDBFactory()
    await seed(fixture<VaultFixture>('v1.13/no-lock-vault.json').db)
    expect(await (await tab()).isVaultFormatSupported()).toBe(true)
  })
})

describe('keys in memory', () => {
  it('the key handed out for a backup is a copy: clearing it leaves the vault working', async () => {
    await storage.createVault('Secret123')
    await storage.saveCard(card('a', '111'))
    const kdf = storage.vaultKdf()!
    kdf.key.fill(0)
    await storage.saveCard(card('b', '222'))
    const next = await tab()
    await next.unlockVault('Secret123')
    expect((await next.getAllCards()).map(c => c.id).sort()).toEqual(['a', 'b'])
  })
})

describe('an unlock finishing while another way in is being upgraded', () => {
  const vault = fixture<VaultFixture & { prf: string }>('v1.12/password-passkey-vault.json')

  beforeEach(async () => {
    passkey.prf = fromBase64(vault.prf).buffer
    await seed(vault.db)
  })

  it('a passkey unlock during the password move to Argon2id never wraps a cleared key', async () => {
    // Moved by the passkey: the password still goes through PBKDF2 and the bridge
    await storage.unlockWithPasskey()
    let next = await tab()
    hooks.beforeSeal = async context => {
      if (context !== VAULT_KEY_LABEL) return
      hooks.beforeSeal = null
      await next.unlockWithPasskey()
    }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await next.unlockVault(vault.password!)
    expect(byId(await next.getAllCards())).toEqual(byId(vault.cards))

    next = await tab()
    await next.unlockVault(vault.password!)
    expect(byId(await next.getAllCards())).toEqual(byId(vault.cards))
    next = await tab()
    await next.unlockWithPasskey()
    expect(byId(await next.getAllCards())).toEqual(byId(vault.cards))
  })

  it('a password unlock during the 1.12 passkey record move never seals a cleared key', async () => {
    // Moved by the password: the 1.12 passkey record still works through the bridge
    await storage.unlockVault(vault.password!)
    let next = await tab()
    hooks.beforeSeal = async context => {
      if (context !== PASSKEY_LABEL) return
      hooks.beforeSeal = null
      await next.unlockVault(vault.password!)
    }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await next.unlockWithPasskey()
    expect(byId(await next.getAllCards())).toEqual(byId(vault.cards))

    next = await tab()
    await next.unlockWithPasskey()
    expect(byId(await next.getAllCards())).toEqual(byId(vault.cards))
    next = await tab()
    await next.unlockVault(vault.password!)
    expect(byId(await next.getAllCards())).toEqual(byId(vault.cards))
  })

  it('Lock Now during the password move to Argon2id leaves the password working', async () => {
    await storage.unlockWithPasskey()
    const next = await tab()
    hooks.beforeSeal = async context => {
      if (context !== VAULT_KEY_LABEL) return
      hooks.beforeSeal = null
      await next.lockVault()
    }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await next.unlockVault(vault.password!)
    expect(await next.getVaultState()).toBe('locked')

    const later = await tab()
    await later.unlockVault(vault.password!)
    expect(byId(await later.getAllCards())).toEqual(byId(vault.cards))
  })

  it('Lock Now during the 1.12 passkey record move leaves the passkey working', async () => {
    await storage.unlockVault(vault.password!)
    const next = await tab()
    hooks.beforeSeal = async context => {
      if (context !== PASSKEY_LABEL) return
      hooks.beforeSeal = null
      await next.lockVault()
    }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await next.unlockWithPasskey()
    expect(await next.getVaultState()).toBe('locked')

    const later = await tab()
    await later.unlockWithPasskey()
    expect(byId(await later.getAllCards())).toEqual(byId(vault.cards))
  })

  it('a key cleared on lock is never used to seal anything', async () => {
    await storage.unlockVault(vault.password!)
    hooks.beforeSeal = async context => {
      if (!context.startsWith(CARD_LABEL)) return
      hooks.beforeSeal = null
      await storage.lockVault()
    }
    await expect(storage.saveCard(card('late', '111'))).rejects.toThrow()
    expect(await rawCard('late')).toBeUndefined()
  })
})

describe('the last way in, with two tabs', () => {
  it('two tabs cannot remove the passkey and the device key at once', async () => {
    const a = await tab()
    await a.createVaultWithoutLock()
    await a.saveCard(card('a', '111'))
    await a.enablePasskeyUnlock()
    const b = await tab()
    expect(await b.getVaultState()).toBe('unlocked')

    // Each tab sees the other way in still there when it decides
    const results = await Promise.allSettled([a.disablePasskeyUnlock(), b.setRememberDevice(false)])
    expect(results.filter(r => r.status === 'fulfilled').length).toBeLessThanOrEqual(1)
    const ways = Boolean(await rawSetting('passkey')) || Boolean(await rawSetting('vaultDeviceKey'))
    expect(ways).toBe(true)
  })

  it('Lock Now in one tab and turning the passkey off in another leave a way in', async () => {
    const a = await tab()
    await a.createVaultWithoutLock()
    await a.enablePasskeyUnlock()
    const b = await tab()
    expect(await b.getVaultState()).toBe('unlocked')

    await Promise.allSettled([a.lockVault(), b.disablePasskeyUnlock()])
    const ways = Boolean(await rawSetting('passkey')) || Boolean(await rawSetting('vaultDeviceKey'))
    expect(ways).toBe(true)
    const next = await tab()
    if ((await next.getVaultState()) !== 'unlocked') await next.unlockWithPasskey()
    expect(await next.getVaultState()).toBe('unlocked')
  })
})

describe('the last way in, once the bridge to 1.12 is gone', () => {
  it('a 1.12 device key that opens the vault through the bridge only does not let the passkey go', async () => {
    // A migrated vault without a password: its passkey, and a 1.12 device key through the bridge
    await storage.createVaultWithoutLock()
    await storage.saveCard(card('a', '111'))
    await storage.enablePasskeyUnlock()
    const key = (await rawSetting('vaultDeviceKey')) as Uint8Array
    const legacyKey = await legacyImportKey(crypto.getRandomValues(new Uint8Array(32)))
    const bridge = await legacySeal(legacyKey, bytesToBase64(key), LABELS.legacyBridge)
    const meta = (await rawSetting('vault')) as Record<string, unknown>
    const db = await openRaw()
    await db.put('settings', { ...meta, bridge }, 'vault')
    await db.delete('settings', 'vaultDeviceKey')
    await db.put('settings', legacyKey, 'deviceKey')
    db.close()
    const before = await rawDump()

    const next = await tab()
    await expect(next.disablePasskeyUnlock()).rejects.toThrow('Set a password')
    expect(await rawDump()).toBe(before)
    expect((await rawSetting('vault')) as Record<string, unknown>).toHaveProperty('bridge')
    expect(isCryptoKey(await rawSetting('deviceKey'))).toBe(true)
    expect(await next.hasPasskeyUnlock()).toBe(true)

    // Both ways in still open it
    const withPasskey = await tab()
    await withPasskey.unlockWithPasskey()
    expect((await withPasskey.getAllCards()).map(c => c.id)).toEqual(['a'])
  })
})

describe('a password change while another tab changes the ways in', () => {
  it('seals again a passkey set up in another tab meanwhile: the passkey still opens the vault', async () => {
    const a = await tab()
    await a.createVault('Secret123')
    await a.saveCard(card('a', '111'))
    const b = await tab()
    await b.unlockVault('Secret123')
    hooks.beforeSeal = async context => {
      if (!context.startsWith(CARD_LABEL)) return
      hooks.beforeSeal = null
      await b.enablePasskeyUnlock('Secret123')
    }
    await a.setVaultPassword('Newpass456', 'Secret123')
    expect(hooks.beforeSeal).toBeNull()

    let next = await tab()
    await next.unlockWithPasskey()
    expect((await next.getAllCards()).map(c => c.id)).toEqual(['a'])
    next = await tab()
    await next.unlockVault('Newpass456')
    expect((await next.getAllCards()).map(c => c.id)).toEqual(['a'])
  })

  it('never brings back a device key forgotten in another tab meanwhile', async () => {
    const a = await tab()
    await a.createVault('Secret123')
    await a.saveCard(card('a', '111'))
    await a.setRememberDevice(true)
    const b = await tab()
    expect(await b.getVaultState()).toBe('unlocked')
    hooks.beforeSeal = async context => {
      if (!context.startsWith(CARD_LABEL)) return
      hooks.beforeSeal = null
      await b.setRememberDevice(false)
    }
    await a.setVaultPassword('Newpass456', 'Secret123')
    expect(hooks.beforeSeal).toBeNull()

    expect(await rawSetting('vaultDeviceKey')).toBeUndefined()
    expect(await rawSetting('deviceKey')).toBeUndefined()
    const next = await tab()
    expect(await next.getVaultState()).toBe('locked')
    await next.unlockVault('Newpass456')
    expect((await next.getAllCards()).map(c => c.id)).toEqual(['a'])
  })
})

describe('a card deleted in another tab', () => {
  it('does not come back when a tab that still shows it opens it', async () => {
    const a = await tab()
    await a.createVaultWithoutLock()
    await a.saveCard(card('gone', '111'))
    await a.saveCard(card('used', '222'))
    const b = await tab()
    expect(await b.getVaultState()).toBe('unlocked')
    await b.deleteCard('gone')

    await a.saveCard({ ...card('gone', '111'), lastUsedAt: Date.now() })
    expect(await rawCard('gone')).toBeUndefined()
    await a.saveCard({ ...card('used', '222'), lastUsedAt: 5000 })
    expect((await b.getAllCards()).map(c => [c.id, c.lastUsedAt])).toEqual([['used', 5000]])
  })
})

describe('locking a vault whose other way in was removed in another tab', () => {
  it('says that it was not locked: the key kept on this device is the only way in', async () => {
    const a = await tab()
    await a.createVaultWithPasskey()
    expect(await a.lockVault()).toBe(true)
    await a.unlockWithPasskey()
    await a.setRememberDevice(true)
    const b = await tab()
    expect(await b.getVaultState()).toBe('unlocked')
    await b.disablePasskeyUnlock()

    expect(await a.lockVault()).toBe(false)
    expect(await a.getVaultState()).toBe('unlocked')
  })
})

describe('an encrypted copy of a vault with records of earlier versions', () => {
  it('holds a card with a property left undefined, and counts a record it cannot hold', async () => {
    await storage.createVault('Secret123')
    await storage.saveCard(card('sealed', '111'))
    const db = await openRaw()
    await db.put('cards', card('legacy', '4006381333931', { notes: undefined }), 'legacy')
    await db.put('cards', { id: 'bytes', data: new Uint8Array(4) }, 'bytes')
    db.close()

    const { blob, skipped } = await storage.exportEncryptedCopy()
    const copy = JSON.parse(await readText(blob))
    const ids = copy.cards.map(([id]: [string]) => id).sort()
    expect(ids).toEqual(['legacy', 'sealed'])
    expect(skipped).toBe(1)

    const db2 = await openRaw()
    await db2.delete('cards', 'bytes')
    db2.close()
    expect((await storage.exportEncryptedCopy()).skipped).toBe(0)
  })
})

describe('records a backup cannot hold', () => {
  it('are counted: a card sealed under another key, moved to another id, or of an unknown form', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await storage.createVault('Secret123')
    await storage.saveCard(card('kept', '111'))
    expect(await storage.countUnreadableCards()).toBe(0)

    const moved = await rawCard('kept')
    const db = await openRaw()
    await db.put('cards', moved, 'moved')
    await db.put('cards', { iv: 'aXY=', data: 'ZGF0YQ==', salt: 'c2FsdA==' }, 'early')
    db.close()
    expect(await storage.countUnreadableCards()).toBe(2)
    // Still none of them in what a backup holds, and none is touched
    expect((await storage.getAllCards()).map(c => c.id)).toEqual(['kept'])
    expect(await rawCard('early')).toEqual({ iv: 'aXY=', data: 'ZGF0YQ==', salt: 'c2FsdA==' })

    await storage.lockVault()
    await expect(storage.countUnreadableCards()).rejects.toBeInstanceOf(storage.VaultLockedError)
  })
})

describe('two tabs and the same card', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
    vi.resetModules()
  })

  it('a card deleted in one tab is announced to the other, which no longer has it', async () => {
    const a = await tab()
    await a.createVaultWithoutLock()
    await a.saveCard(card('gone', '111'))
    await a.saveCard(card('kept', '222'))
    const b = await tab()
    expect(await b.getVaultState()).toBe('unlocked')
    const changed = vi.fn()
    const stop = b.onCardsChange(changed)

    await a.deleteCard('gone')
    await vi.waitFor(() => expect(changed).toHaveBeenCalled())
    expect((await b.getAllCards()).map(c => c.id)).toEqual(['kept'])
    stop()
  })

  it('a tab that only opened a card does not undo what the other one edited', async () => {
    const storage = await import('./storage')
    await storage.createVault('Secret123')
    const before = card('a', '4006381333931')
    await storage.saveCard(before)
    // The other tab edits it; this one still holds the copy from before, and records it was opened
    await storage.saveCard({ ...before, name: 'Renamed', notes: 'PIN 1234', updatedAt: 2000 })
    await storage.saveCard({ ...before, lastUsedAt: 3000 })
    expect(await storage.getAllCards()).toEqual([
      { ...before, name: 'Renamed', notes: 'PIN 1234', updatedAt: 2000, lastUsedAt: 3000 },
    ])
  })
})
