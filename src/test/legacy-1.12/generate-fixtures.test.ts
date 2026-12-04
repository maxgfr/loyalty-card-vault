/**
 * Writes the fixtures of `src/test/fixtures/v1.12/` with the 1.12 code of this folder: what a
 * browser that ran 1.12 holds in IndexedDB, the backups it exported and the links it shared.
 * The migration tests read them. Run it only to produce them again (they are committed):
 *
 *   GENERATE_LEGACY_FIXTURES=1 pnpm vitest run src/test/legacy-1.12/generate-fixtures.test.ts
 *
 * A device key ("don't ask on this device", the vault without a lock) is a non-extractable
 * CryptoKey: it cannot be written to a file, so the tests make those vaults with this code instead.
 */
import 'fake-indexeddb/auto'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { openDB } from 'idb'
import type { LoyaltyCard } from './types'

/** The passkey's PRF output, fixed so that the tests can give it back. */
const PRF = Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + 3) & 0xff)
const CREDENTIAL_ID = 'bGVnYWN5LXBhc3NrZXk='

vi.mock('./passkey', async importOriginal => ({
  ...(await importOriginal<typeof import('./passkey')>()),
  createPasskey: async () => ({ credentialId: CREDENTIAL_ID, prfOutput: PRF.slice().buffer }),
  getPrfOutput: async () => PRF.slice().buffer,
}))

/** Run from the repository's root, as pnpm does */
const OUT = resolve('src/test/fixtures/v1.12')

export const CARDS: LoyaltyCard[] = [
  {
    id: '1730000000000-groc001',
    name: 'Grocery Club',
    storeName: 'Grocery',
    barcodeData: '4006381333931',
    barcodeFormat: 'EAN_13',
    color: '#2E7D32',
    tags: ['food', 'weekly'],
    createdAt: 1730000000000,
    updatedAt: 1730000100000,
    lastUsedAt: 1730000200000,
  },
  {
    id: '1730000000001-book002',
    name: 'Librairie Étoile ✨',
    barcodeData: 'LIB-2024-ÉTOILE',
    barcodeFormat: 'QR_CODE',
    color: '#6366F1',
    notes: 'Carte fidélité: 10 % après 5 achats',
    createdAt: 1730000000001,
    updatedAt: 1730000000001,
  },
  {
    id: '1730000000002-fuel003',
    name: 'Fuel Rewards',
    barcodeData: 'FUEL123456',
    barcodeFormat: 'CODE_128',
    color: '#FF5733',
    createdAt: 1730000000002,
    updatedAt: 1730000000002,
  },
]

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))

async function dumpDb(): Promise<{ cards: Record<string, unknown>; settings: Record<string, unknown> }> {
  const db = await openDB('loyalty-card-vault', 1)
  const dump = { cards: {} as Record<string, unknown>, settings: {} as Record<string, unknown> }
  for (const store of ['cards', 'settings'] as const) {
    const keys = await db.getAllKeys(store)
    for (const key of keys) dump[store][String(key)] = await db.get(store, key)
  }
  db.close()
  // Only JSON-safe values: no CryptoKey, no bytes
  expect(JSON.parse(JSON.stringify(dump))).toEqual(dump)
  return dump
}

function write(name: string, fixture: object): void {
  mkdirSync(OUT, { recursive: true })
  const source = {
    _source:
      'Written by loyalty-card-vault 1.12 (src/test/legacy-1.12, frozen from 2441191) through ' +
      'src/test/legacy-1.12/generate-fixtures.test.ts. Do not edit.',
  }
  writeFileSync(join(OUT, name), JSON.stringify({ ...source, ...fixture }, null, 2) + '\n')
}

let storage: typeof import('./storage')
let backup: typeof import('./backup')

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  vi.resetModules()
  storage = await import('./storage')
  backup = await import('./backup')
})

/** jsdom's Blob has no text() */
const readText = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(blob)
  })

async function fillVault(): Promise<void> {
  await storage.saveSettings({ useEncryption: true, theme: 'dark', defaultBarcodeFormat: 'QR_CODE' })
  for (const card of CARDS) await storage.saveCard(card)
  await storage.saveLastOpenCard(CARDS[1].id)
}

describe.runIf(process.env.GENERATE_LEGACY_FIXTURES)('1.12 fixtures', () => {
  it('a password vault with 3 cards, and the backup it exports', async () => {
    await storage.createVault('Correct-Horse-12')
    await fillVault()
    expect(await storage.getAllCards()).toHaveLength(3)
    write('password-vault.json', { password: 'Correct-Horse-12', cards: CARDS, db: await dumpDb() })

    // Sealed under the vault key, with the vault's salt: the master password opens it anywhere
    const text = await readText(await backup.exportBackup())
    write('backup-master-password.json', { password: 'Correct-Horse-12', cards: CARDS, file: text })
  })

  it('a password vault that also opens with a passkey', async () => {
    await storage.createVault('Both-Ways-1234')
    await storage.enablePasskeyUnlock('Both-Ways-1234')
    await fillVault()
    write('password-passkey-vault.json', {
      password: 'Both-Ways-1234',
      prf: b64(PRF),
      cards: CARDS,
      db: await dumpDb(),
    })
  })

  it('a vault with a passkey and no password, and a backup under a password of its own', async () => {
    await storage.createVaultWithPasskey()
    await fillVault()
    write('passkey-vault.json', { prf: b64(PRF), cards: CARDS, db: await dumpDb() })

    const text = await readText(await backup.exportBackup('Own-Backup-Pass-9'))
    write('backup-own-password.json', { password: 'Own-Backup-Pass-9', cards: CARDS, file: text })
  })

  it('backups of earlier versions: unencrypted, and encrypted before the iteration count was stored', async () => {
    write('backup-plain.json', {
      cards: CARDS,
      file: JSON.stringify({ version: 1, exportedAt: 1730000300000, encrypted: false, cards: CARDS }, null, 2),
    })

    const crypto112 = await import('./crypto')
    const salt = crypto112.newSalt()
    // What `decrypt` reads a payload without `iterations` with: 100,000 rounds
    const key = await crypto112.deriveVaultKey('Old-Backup-100k', salt, 100000)
    const payload = { ...(await crypto112.seal(key, JSON.stringify(CARDS))), salt }
    expect(JSON.parse(await crypto112.decrypt(payload, 'Old-Backup-100k'))).toEqual(CARDS)
    write('backup-100k-iterations.json', {
      password: 'Old-Backup-100k',
      cards: CARDS,
      file: JSON.stringify({ version: 1, exportedAt: 1730000400000, encrypted: true, cards: payload }, null, 2),
    })
  })

  it('a share link with its 6-character password', async () => {
    Object.defineProperty(window, 'location', {
      writable: true,
      value: { origin: 'https://example.com', pathname: '/loyalty-card-vault/' },
    })
    const share = await import('./share-url')
    const { url, password } = await share.createShareURL(CARDS.slice(0, 2))
    expect(password).toMatch(/^[A-HJ-NP-Z2-9]{6}$/)
    const encoded = url.split('#share/')[1]
    expect(await share.decodeShareURL(encoded, password)).toEqual(CARDS.slice(0, 2))
    write('share-link.json', { password, cards: CARDS.slice(0, 2), encoded })
  })
})
