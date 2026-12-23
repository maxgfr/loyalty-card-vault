import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import type { LoyaltyCard } from '../types'

const card = (id: string, barcodeData: string): LoyaltyCard => ({
  id,
  name: `Card ${id}`,
  barcodeData,
  barcodeFormat: 'EAN_13',
  color: '#123456',
  createdAt: 1,
  updatedAt: 1,
})

vi.mock('./passkey', async importOriginal => ({
  ...(await importOriginal<typeof import('./passkey')>()),
  createPasskey: async () => ({ credentialId: 'Y3JlZGVudGlhbA==', prfOutput: new Uint8Array(32).fill(7).buffer }),
  getPrfOutput: async () => new Uint8Array(32).fill(7).buffer,
}))

let storage: typeof import('./storage')
let backup: typeof import('./backup')

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  vi.resetModules()
  storage = await import('./storage')
  backup = await import('./backup')
})

// jsdom's Blob has no text(): read it as a browser would, and hand importBackup what it uses.
const readText = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(blob)
  })
const fileOf = (text: string) => ({ text: async () => text }) as unknown as File
const asFile = async (blob: Blob) => fileOf(await readText(blob))

describe('backups', () => {
  it('from a vault without a password: a password of its own, which opens it elsewhere', async () => {
    await storage.createVaultWithPasskey()
    await storage.saveCard(card('a', '4006381333931'))
    await expect(backup.exportBackup()).rejects.toBeInstanceOf(backup.BackupPasswordRequiredError)
    const blob = await backup.exportBackup('Backup123')
    const text = await readText(blob)
    expect(JSON.parse(text).encrypted).toBe(true)
    expect(text).not.toContain('4006381333931')

    await storage.clearAllData()
    await storage.createVault('Other4567')
    const file = fileOf(text)
    expect(await backup.importBackup(file)).toMatchObject({ success: false, needsPassword: true })
    expect(await backup.importBackup(file, 'Backup123')).toMatchObject({ success: true, cardCount: 1 })
  })

  it('exports an encrypted file that holds no card in clear', async () => {
    await storage.createVault('Secret123')
    await storage.saveCard(card('a', '4006381333931'))
    const text = await readText(await backup.exportBackup())
    const data = JSON.parse(text)
    expect(data.encrypted).toBe(true)
    expect(data.version).toBe(2)
    // Format version 2: a salt, the vault's data key wrapped under the password's key, and the
    // ciphertext; no key derivation cost
    expect(Object.keys(data.cards).sort()).toEqual(['data', 'key', 'salt', 'v'])
    expect(data.cards.v).toBe(2)
    expect(text).not.toContain('4006381333931')
  })

  it('refuses a tampered backup, even with the right password', async () => {
    await storage.createVault('Secret123')
    await storage.saveCard(card('a', '111'))
    const data = JSON.parse(await readText(await backup.exportBackup()))
    const bytes = Uint8Array.from(atob(data.cards.data), c => c.charCodeAt(0))
    bytes[bytes.length - 1] ^= 1
    data.cards.data = btoa(String.fromCharCode(...bytes))

    await storage.clearAllData()
    await storage.createVault('Secret123')
    const result = await backup.importBackup(fileOf(JSON.stringify(data)), 'Secret123')
    expect(result).toMatchObject({ success: false })
    expect(await storage.getAllCards()).toEqual([])
  })

  it('refuses unknown versions and stored costs before deriving anything', async () => {
    await storage.createVault('Secret123')
    const data = JSON.parse(await readText(await backup.exportBackup()))
    const crafted = [
      { ...data, version: 3 },
      { ...data, cards: { ...data.cards, v: 3 } },
      { ...data, cards: { ...data.cards, mCost: 4 * 1024 * 1024 } },
      // 1.12 payloads with a field it never wrote, or more rounds than it ever wrote
      { version: 1, exportedAt: 1, encrypted: true, cards: { iv: 'aXY=', data: 'ZGF0YQ==', salt: 'c2FsdA==', iterations: 10 ** 9 } },
      {
        version: 1,
        exportedAt: 1,
        encrypted: true,
        cards: { v: 1, kdf: 'PBKDF2-SHA256', iterations: 600000, salt: 'c2FsdA==', iv: 'aXY=', data: 'ZGF0YQ==' },
      },
    ]
    for (const file of crafted) {
      const start = Date.now()
      expect(await backup.importBackup(fileOf(JSON.stringify(file)), 'Secret123')).toMatchObject({ success: false })
      expect(Date.now() - start).toBeLessThan(200)
    }
    expect(await storage.getAllCards()).toEqual([])
  })

  it('opens its own backups with the unlocked vault, and others with their password', async () => {
    await storage.createVault('Secret123')
    await storage.saveCard(card('a', '111'))
    const file = await asFile(await backup.exportBackup())

    await storage.clearAllData()
    await storage.createVault('Other4567')
    // Another vault: the backup's password is needed
    expect(await backup.importBackup(file)).toMatchObject({ success: false, needsPassword: true })
    expect(await backup.importBackup(file, 'Wrong1234')).toMatchObject({ success: false, needsPassword: true })
    expect(await backup.importBackup(file, 'Secret123')).toMatchObject({ success: true, cardCount: 1 })
    expect((await storage.getAllCards()).map(c => c.id)).toEqual(['a'])
  })

  it('a card with damaged fields is restored in a form the app can show, what is no card is counted', async () => {
    await storage.createVault('Secret123')
    const damaged = { ...card('bad', '123'), name: null, color: 'red', tags: 'x', barcodeFormat: 'NOPE', notes: 1234, updatedAt: 'x' }
    const old = { version: 1, exportedAt: 1, encrypted: false, cards: [card('ok', '111'), damaged, 'junk', { id: 'n' }] }
    expect(await backup.importBackup(fileOf(JSON.stringify(old)))).toMatchObject({
      success: true,
      cardCount: 2,
      invalidCount: 2,
    })
    const cards = await storage.getAllCards()
    expect(cards).toHaveLength(2)
    expect(cards.find(c => c.id === 'bad')).toMatchObject({
      name: '123',
      barcodeData: '123',
      barcodeFormat: 'QR_CODE',
      notes: '1234',
    })
    for (const c of cards) expect(typeof c.name).toBe('string')
  })

  it('a card already stored with a damaged field does not keep the others from showing', async () => {
    await storage.createVault('Secret123')
    await storage.saveCard({ ...card('bad', '123'), name: null } as unknown as LoyaltyCard)
    await storage.saveCard(card('ok', '111'))
    expect((await storage.getAllCards()).map(c => c.name).sort()).toEqual(['123', 'Card ok'])
  })

  it('says what a file is when it is not a backup', async () => {
    await storage.createVault('Secret123')
    const copy = await storage.exportEncryptedCopy()
    const errorFor = async (text: string) => (await backup.importBackup(fileOf(text))).error
    expect(await errorFor('hello')).toMatch(/not a backup of this app/)
    expect(await errorFor(await readText(copy.blob))).toMatch(/Restore an Encrypted Copy/)
    expect(await errorFor('{"version":9}')).toMatch(/damaged, or a newer version/)
  })

  it('still imports the unencrypted backups of earlier versions, and seals them', async () => {
    await storage.createVault('Secret123')
    const old = { version: 1, exportedAt: 1, encrypted: false, cards: [card('x', '5012345678900')] }
    const file = fileOf(JSON.stringify(old))
    expect(await backup.importBackup(file)).toMatchObject({ success: true, cardCount: 1 })
    expect((await storage.getAllCards()).map(c => c.id)).toEqual(['x'])
  })
})
