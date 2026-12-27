/**
 * What the sync reads and writes in the vault, the ways to lose a card that its reviews found, and what an update
 * changes in the database of someone who never set it up: nothing.
 */
import 'fake-indexeddb/auto'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { openDB, type IDBPDatabase } from 'idb'
import before from '../test/fixtures/v1.17/vault.json'
import type { LoyaltyCard } from '../types'

type Storage = typeof import('./storage')

/** The passkey's PRF output, as the authenticator would return it (no WebAuthn in jsdom). */
const prf = vi.hoisted(() => new Uint8Array(32).fill(7).buffer as ArrayBuffer)
vi.mock('./passkey', async importOriginal => ({
  ...(await importOriginal<typeof import('./passkey')>()),
  getPrfOutput: async () => prf.slice(0),
}))

const card = (id: string, name: string, more: Partial<LoyaltyCard> = {}): LoyaltyCard => ({
  id,
  name,
  barcodeData: '4006381333931',
  barcodeFormat: 'EAN_13',
  color: '#123456',
  createdAt: 1,
  updatedAt: 1,
  ...more,
})

const open = () => openDB('loyalty-card-vault')

async function everything(): Promise<string> {
  const db = await open()
  const all = []
  for (const store of ['cards', 'settings']) all.push(store, await db.getAllKeys(store), await db.getAll(store))
  const { version } = db
  db.close()
  return JSON.stringify([version, all], null, 1)
}

async function damage(id: string, value: unknown): Promise<void> {
  const db = await open()
  await db.put('cards', value, id)
  db.close()
}

let storage: Storage
/** The app started over, on the same device. */
async function start(): Promise<Storage> {
  vi.resetModules()
  return (storage = await import('./storage'))
}
beforeEach(async () => {
  localStorage.clear()
  globalThis.indexedDB = new IDBFactory()
  await start()
})

const read = async () => (await storage.readCardsToSync()).cards

describe('the database of the version before, with sync never set up', () => {
  beforeEach(async () => {
    const db = await openDB('loyalty-card-vault', before.version, {
      upgrade(d) {
        d.createObjectStore('cards')
        d.createObjectStore('settings')
      },
    })
    for (const [id, value] of before.cards) await db.put('cards', value, id as string)
    for (const [key, value] of before.settings) await db.put('settings', value, key as string)
    db.close()
  })

  it('opens with its password and its passkey, and nothing in it is written', async () => {
    const stored = await everything()
    expect(await storage.getVaultState()).toBe('locked')
    await storage.unlockVault('Secret123')
    const cards = await storage.getAllCards()
    expect(cards.map(c => c.name)).toEqual(['Library', 'Bakery', 'Florist'])
    expect(cards.find(c => c.name === 'Bakery')).toMatchObject({ notes: 'PIN 1234', tags: ['food'] })
    expect(cards.find(c => c.name === 'Library')?.lastUsedAt).toBe(1767100000000)
    expect((await storage.getSettings()).theme).toBe('dark')
    expect(await storage.getLastOpenCard()).toBe('1767000000001-bbb')
    expect(await storage.countUnreadableCards()).toBe(0)
    await storage.lockVault()
    await storage.unlockWithPasskey()
    expect(await storage.getAllCards()).toEqual(cards)
    await storage.lockVault()
    expect(await everything()).toBe(stored)
    expect((await indexedDB.databases()).map(({ name }) => name)).toEqual(['loyalty-card-vault'])
    expect(localStorage).toHaveLength(0)
  })

  it('opening a card moves it to the top, and leaves every card as it is stored', async () => {
    await storage.unlockVault('Secret123')
    const db = await open()
    const stored = await db.getAll('cards')
    const { useCards } = await import('../hooks/useCards')
    const { result } = renderHook(() => useCards())
    await waitFor(() => expect(result.current.cards).toHaveLength(3))
    await act(() => result.current.markCardUsed('1767000000000-aaa'))
    expect(result.current.cards[0].name).toBe('Bakery')
    expect(await db.getAll('cards')).toEqual(stored)
    db.close()
    expect((await storage.getAllCards()).map(c => c.name)).toEqual(['Bakery', 'Library', 'Florist'])
    await storage.setVaultPassword('Changed789', 'Secret123')
    expect((await storage.getAllCards()).map(c => c.name)).toEqual(['Bakery', 'Library', 'Florist'])
    // Nobody can tell which card, nor when, without the key
    expect(await everything()).not.toMatch(/"lastUsed",[^]*1767000000000-aaa":/)
  })
})

describe('the cards a sync reads', () => {
  it('are opened, and not told apart by when they were last opened', async () => {
    await storage.createVault('Secret123')
    // As earlier versions wrote it, in the card
    await storage.importCardsRaw([card('a', 'Bakery', { lastUsedAt: 5 })])
    expect((await storage.getAllCards())[0].lastUsedAt).toBe(5)
    const stored = await read()
    expect([...stored]).toEqual([['a', card('a', 'Bakery')]])
    await storage.markCardUsed('a')
    expect(await read()).toEqual(stored)
  })

  it('are refused by a locked vault, never missing', async () => {
    await storage.createVault('Secret123')
    await storage.saveCard(card('a', 'Bakery'))
    await storage.lockVault()
    await expect(storage.readCardsToSync()).rejects.toBeInstanceOf(storage.VaultLockedError)
    await expect(storage.writeSyncedCards(new Map(), ['a'], new Map())).rejects.toBeInstanceOf(storage.VaultLockedError)
    await expect(storage.getSyncKey()).rejects.toBeInstanceOf(storage.VaultLockedError)
  })

  it('are refused once another tab gave the vault another key, never all damaged', async () => {
    await storage.createVault('Secret123')
    await storage.saveCard(card('a', 'Bakery'))
    const here = storage
    const there = await start()
    await there.unlockVault('Secret123')
    await there.setVaultPassword('Changed789', 'Secret123')
    await expect(here.readCardsToSync()).rejects.toThrow()
  })

  it('leave a damaged one out, named: it is not deleted', async () => {
    await storage.createVault('Secret123')
    for (const id of ['a', 'b', 'c']) await storage.saveCard(card(id, id))
    await damage('a', { v: 2, data: 'UFFC' })
    await damage('b', { v: 3 })
    const { adapter } = await import('./sync')
    expect([...((await adapter.read()) as Map<string, unknown>).keys()]).toEqual(['cards/c'])
    expect(['a', 'b', 'c'].map(id => adapter.skip?.(`cards/${id}`))).toEqual([true, true, false])
  })

  it('have no property left undefined, that a sealed record cannot hold', async () => {
    await storage.createVault('Secret123')
    // In clear, as a tab of an early version writes it
    await damage('a', card('a', 'Bakery', { notes: undefined }))
    expect(Object.keys((await read()).get('a')!)).not.toContain('notes')
  })

  it('are the same after a change of password: there is nothing to send', async () => {
    await storage.createVault('Secret123')
    await storage.saveCard(card('a', 'Bakery'))
    const stored = await read()
    await storage.setVaultPassword('Changed789', 'Secret123')
    expect(await read()).toEqual(stored)
  })
})

describe('the cards a sync writes', () => {
  beforeEach(async () => {
    await storage.createVault('Secret123')
    await storage.importCardsRaw([card('a', 'Bakery', { lastUsedAt: 5 }), card('b', 'Florist')])
  })

  it('are sealed under this vault’s key, and keep when they were last opened here', async () => {
    const put = new Map([['a', card('a', 'Renamed', { updatedAt: 2 })], ['c', card('c', 'Library')]])
    const told = vi.fn()
    storage.onCardsChange(told)
    expect(await storage.writeSyncedCards(put, ['b'], await read())).toBe(true)
    expect(told).toHaveBeenCalled()
    expect(await everything()).not.toMatch(/Renamed|Library|4006381333931/)
    await storage.lockVault()
    await storage.unlockVault('Secret123')
    expect((await storage.getAllCards()).map(c => [c.name, c.lastUsedAt])).toEqual([['Renamed', 5], ['Library', undefined]])
  })

  it('are all refused when one changed since it was read', async () => {
    const expected = await read()
    await storage.editCard('a', { name: 'Edited' }, { name: 'Bakery' })
    const stored = await everything()
    expect(await storage.writeSyncedCards(new Map([['b', card('b', 'Theirs')]]), ['a'], expected)).toBe(false)
    // A new one here, that the sync did not see
    expect(await storage.writeSyncedCards(new Map([['a', card('a', 'Theirs')]]), [], new Map())).toBe(false)
    await damage('b', { v: 2, data: 'UFFC' })
    expect(await storage.writeSyncedCards(new Map(), ['b'], await read())).toBe(false)
    await damage('b', JSON.parse(stored)[1][2][1])
    expect(await everything()).toBe(stored)
  })

  it('are dated now when one put back is older than the card it replaces: no backup undoes that', async () => {
    const backup = [card('a', 'Theirs', { updatedAt: 20 })]
    await storage.importCardsRaw(backup)
    const { adapter } = await import('./sync')
    const put = async (value: LoyaltyCard) => {
      const wrote = vi.fn()
      const records = new Map(Object.entries({ 'cards/a': value }))
      const expected = (await adapter.read()) as Map<string, unknown>
      return [await adapter.apply({ put: records, remove: [], expected, wrote }), wrote.mock.calls.length]
    }
    // Written, and not as given: it is to be read again, and sent
    expect(await put(card('a', 'Mine', { updatedAt: 10 }))).toEqual([false, 1])
    expect((await read()).get('a')).toEqual(card('a', 'Mine', { updatedAt: 21 }))
    expect(await storage.importCardsRaw(backup)).toEqual({ imported: 0, skipped: 1 })
    // An ordinary one is written as it comes, and so is one that says the same
    const later = card('a', 'Later', { updatedAt: 30 })
    expect(await put(later)).toEqual([true, 0])
    const same = { ...later, tags: [] }
    expect(await put(same)).toEqual([true, 0])
    expect((await read()).get('a')).toEqual(same)
  })

  it('are refused when one changes while they are being sealed', async () => {
    const expected = await read()
    const db = await open()
    const other = await db.get('cards', 'b')
    const writing = storage.writeSyncedCards(new Map([['a', card('a', 'Theirs', { updatedAt: 2 })]]), [], expected)
    await db.put('cards', other, 'a')
    db.close()
    expect(await writing).toBe(false)
  })

  it('stay when the card is opened at the same time', async () => {
    const { useCards } = await import('../hooks/useCards')
    const { result } = renderHook(() => useCards())
    await waitFor(() => expect(result.current.cards).toHaveLength(2))
    const { markCardUsed } = result.current
    await act(async () => {
      await storage.writeSyncedCards(new Map([['a', card('a', 'Renamed', { notes: 'PIN 1234', updatedAt: 2 })]]), [], await read())
      await markCardUsed('a')
    })
    expect((await storage.getAllCards()).find(c => c.id === 'a')).toMatchObject({ name: 'Renamed', notes: 'PIN 1234' })
  })
})

describe('the cards read while a sync writes', () => {
  it('are those of one moment: a backup holds every card there was', async () => {
    await storage.createVault('Secret123')
    const ids = [...Array(12).keys()].map(String)
    await storage.importCardsRaw(ids.map(id => card(id, `Card ${id}`)))
    const expected = await read()
    const reading = storage.getAllCards()
    // The last one goes, and another comes, while the first ones are being opened
    await storage.writeSyncedCards(new Map([['new', card('new', 'New')]]), ['9'], expected)
    expect(await reading).toHaveLength(12)
    expect(await storage.getAllCards()).toHaveLength(12)
  })
})

describe('saving a card without a change', () => {
  it('is no edit: a deletion made on another device still holds', async () => {
    await storage.createVault('Secret123')
    await storage.saveCard(card('a', 'Bakery'))
    const stored = await everything()
    const opened = (await storage.getAllCards())[0]
    expect(await storage.editCard('a', { name: 'Bakery', notes: '', tags: [] }, opened)).toEqual(card('a', 'Bakery'))
    expect(await everything()).toBe(stored)
    expect((await storage.editCard('a', { name: 'My bakery' }, opened)).updatedAt).toBeGreaterThan(1)
  })
})

describe('the key of what localkeep stores here', () => {
  const iv = new Uint8Array(12)
  const seal = async (key: CryptoKey) => {
    const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode('the token'))
    return [...new Uint8Array(sealed)]
  }

  it('is made once, never kept in clear, and follows the vault from one password to the next', async () => {
    await storage.createVault('Secret123')
    const sealed = await seal(await storage.getSyncKey())
    expect(await seal(await storage.getSyncKey())).toEqual(sealed)
    await storage.setVaultPassword('Changed789', 'Secret123')
    await start()
    await storage.unlockVault('Changed789')
    const key = await storage.getSyncKey()
    expect(await seal(key)).toEqual(sealed)
    expect(key.extractable).toBe(false)
    const db = await open()
    expect(Object.keys(await db.get('settings', 'syncKey'))).toEqual(['data'])
    db.close()
  })

  it('is one for two tabs that ask at once', async () => {
    await storage.createVault('Secret123')
    const here = storage
    const there = await start()
    await there.unlockVault('Secret123')
    const [a, b] = await Promise.all([here.getSyncKey(), there.getSyncKey()])
    expect(await seal(a)).toEqual(await seal(b))
  })

  it('is made again when it is lost, and only then: what it sealed is to be erased first', async () => {
    await storage.createVault('Secret123')
    const sealed = await seal(await storage.getSyncKey())
    const here = storage
    const erase = vi.fn(async () => {})
    await here.getSyncKey(erase)
    // Another tab changes the password: this one's session is over, the key is not lost
    const there = await start()
    await there.unlockVault('Secret123')
    await there.setVaultPassword('Changed789', 'Secret123')
    await expect(here.getSyncKey(erase)).rejects.toThrow()
    expect(erase).not.toHaveBeenCalled()
    expect(await seal(await there.getSyncKey(erase))).toEqual(sealed)
    // As a tab of an earlier version leaves it, which changes the password without it
    const db = await open()
    await db.put('settings', { data: 'UFFC' }, 'syncKey')
    db.close()
    expect(await seal(await there.getSyncKey(erase))).not.toEqual(sealed)
    expect(erase).toHaveBeenCalledOnce()
  })

  it('is not in an encrypted copy of the vault', async () => {
    await storage.createVault('Secret123')
    await storage.getSyncKey()
    const { blob, skipped } = await storage.exportEncryptedCopy()
    const text = await new Promise(resolve => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.readAsText(blob)
    })
    expect(skipped).toBe(0)
    expect(text).not.toContain('syncKey')
  })
})

describe('erasing everything', () => {
  it('leaves nothing of the sync, even when something still holds its database', async () => {
    await storage.createVault('Secret123')
    const name = 'localkeep:loyalty-card-vault'
    localStorage.setItem(name, '1')
    const held: IDBPDatabase = await openDB(name, 1, {
      upgrade(d) {
        d.createObjectStore('kv')
        d.createObjectStore('copies')
      },
    })
    await held.put('kv', 'the token', 'settings')
    await held.put('copies', 'cards', '1')
    // Forgotten password: nothing is unlocked
    await storage.lockVault()
    await storage.clearAllData()
    expect([await held.getAll('kv'), await held.getAll('copies')]).toEqual([[], []])
    expect(localStorage.getItem(name)).toBeNull()
    held.close()
  })
})

describe('a card changed on two devices', () => {
  const base = card('a', 'Bakery', { notes: 'old' })
  const merge = async (...cards: [LoyaltyCard | undefined, LoyaltyCard, LoyaltyCard]) =>
    (await import('./sync')).mergeCards(...cards)

  it('takes what each one changed, dated after both, the same on each', async () => {
    const mine = { ...base, name: 'My bakery', updatedAt: 10 }
    const theirs = { ...base, notes: 'PIN 1234', updatedAt: 20 }
    const merged = { ...base, name: 'My bakery', notes: 'PIN 1234', updatedAt: 21 }
    expect(await merge(base, mine, theirs)).toEqual(merged)
    expect(await merge(base, theirs, mine)).toEqual(merged)
  })

  it('has no property that neither has, nor one that was removed', async () => {
    const mine = { ...base, name: 'My bakery', updatedAt: 10 }
    const theirs = card('a', 'Bakery', { updatedAt: 20 })
    const merged = await merge(base, mine, theirs)
    expect(merged).toStrictEqual(card('a', 'My bakery', { updatedAt: 21 }))
    expect(await merge(base, theirs, mine)).toStrictEqual(merged)
  })

  it('has its date when it is one of the two', async () => {
    const edited = { ...base, notes: 'PIN 1234', updatedAt: 20 }
    expect(await merge(base, base, edited)).toBe(edited)
    expect(await merge(undefined, { ...base, updatedAt: 9 }, base)).toEqual({ ...base, updatedAt: 9 })
    // Theirs says what it said before, at a later date: a backup of it must not win
    expect(await merge(base, edited, { ...base, updatedAt: 30 })).toEqual({ ...edited, updatedAt: 31 })
  })

  it('is left to the most recent when both changed the same field, or nothing tells who did', async () => {
    expect(await merge(base, { ...base, notes: 'mine' }, { ...base, notes: 'theirs' })).toBeUndefined()
    expect(await merge(undefined, { ...base, notes: 'mine' }, base)).toBeUndefined()
  })

  it('never has the number of one with the format of the other', async () => {
    expect(await merge(base, { ...base, barcodeData: 'ABC' }, { ...base, barcodeFormat: 'QR_CODE' })).toBeUndefined()
  })
})
