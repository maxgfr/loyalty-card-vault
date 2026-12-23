import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import { IDBFactory, IDBObjectStore as FakeObjectStore } from 'fake-indexeddb'
import type { LoyaltyCard } from '../types'

const shared = (id: string, barcodeData: string): LoyaltyCard => ({
  id,
  name: `Card ${id}`,
  barcodeData,
  barcodeFormat: 'CODE_128',
  color: '#123456',
  createdAt: 1,
  updatedAt: 1,
  lastUsedAt: 9_999_999_999_999,
})

let storage: typeof import('./storage')
let importSharedCards: typeof import('./share-import').importSharedCards

beforeEach(async () => {
  vi.restoreAllMocks()
  globalThis.indexedDB = new IDBFactory()
  vi.resetModules()
  storage = await import('./storage')
  ;({ importSharedCards } = await import('./share-import'))
  await storage.createVaultWithoutLock()
})

it('adds the cards of a link once, however often it is opened', async () => {
  const cards = [shared('a', '111'), shared('b', '222')]
  expect(await importSharedCards(cards)).toEqual({ imported: 2, skipped: 0 })
  expect(await importSharedCards(cards)).toEqual({ imported: 0, skipped: 2 })
  const stored = await storage.getAllCards()
  expect(stored.map(c => c.barcodeData).sort()).toEqual(['111', '222'])
  // When the sender opened them says nothing here
  expect(stored.every(c => c.lastUsedAt === undefined && c.updatedAt > 1)).toBe(true)
})

it('the same link imported in two tabs at once adds its cards once', async () => {
  const cards = [shared('a', '111'), shared('b', '222')]
  const results = await Promise.all([importSharedCards(cards), importSharedCards(cards)])
  expect((await storage.getAllCards()).map(c => c.barcodeData).sort()).toEqual(['111', '222'])
  expect(results.map(r => r.imported).sort()).toEqual([0, 2])
  expect(results.map(r => r.skipped).sort()).toEqual([0, 2])
})

it('a write refused half way adds none of them', async () => {
  const put = FakeObjectStore.prototype.put
  let puts = 0
  vi.spyOn(FakeObjectStore.prototype, 'put').mockImplementation(function (
    this: InstanceType<typeof FakeObjectStore>,
    ...args: Parameters<typeof put>
  ) {
    if (this.name === 'cards' && ++puts === 2) throw new DOMException('Full', 'QuotaExceededError')
    return put.apply(this, args)
  })
  await expect(importSharedCards([shared('a', '111'), shared('b', '222')])).rejects.toThrow()
  vi.restoreAllMocks()
  expect(await storage.getAllCards()).toEqual([])
})
