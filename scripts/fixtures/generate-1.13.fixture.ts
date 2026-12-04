/**
 * Writes the fixtures of `src/test/fixtures/v1.13/`: what 1.13.0 and 1.13.1 (pqbox, before the
 * migration from 1.12 existed, deployed for a few hours) left in a browser. The migration tests
 * check that such vaults, backups and links still open. They are committed; to write them again:
 *
 *   git worktree add /tmp/lcv-1.13 4ba0351 && cd /tmp/lcv-1.13 && pnpm install
 *   cp <this repo>/scripts/fixtures/generate-1.13.fixture.ts src/lib/generate-1.13.test.ts
 *   OUT=<this repo>/src/test/fixtures/v1.13 pnpm vitest run src/lib/generate-1.13.test.ts
 */
import 'fake-indexeddb/auto'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { openDB } from 'idb'
import type { LoyaltyCard } from '../types'

const PRF = Uint8Array.from({ length: 32 }, (_, i) => (i * 11 + 5) & 0xff)
const CREDENTIAL_ID = 'cGFzc2tleS0xLjEz'

vi.mock('./passkey', async importOriginal => ({
  ...(await importOriginal<typeof import('./passkey')>()),
  createPasskey: async () => ({ credentialId: CREDENTIAL_ID, prfOutput: PRF.slice().buffer }),
  getPrfOutput: async () => PRF.slice().buffer,
}))

const OUT = process.env.OUT as string

const CARDS: LoyaltyCard[] = [
  { id: '1764800000000-cafe001', name: 'Café Crème', barcodeData: '9780201379624', barcodeFormat: 'EAN_13', color: '#795548', tags: ['coffee'], createdAt: 1764800000000, updatedAt: 1764800000000 },
  { id: '1764800000001-gym0002', name: 'Gym', barcodeData: 'GYM-0042', barcodeFormat: 'CODE_128', color: '#123456', notes: 'Locker 12', createdAt: 1764800000001, updatedAt: 1764800000001 },
]

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))

/** Bytes (the 1.13 device key) are written as { "$bytes": base64 } */
async function dumpDb() {
  const db = await openDB('loyalty-card-vault', 1)
  const dump = { cards: {} as Record<string, unknown>, settings: {} as Record<string, unknown> }
  for (const store of ['cards', 'settings'] as const) {
    for (const key of await db.getAllKeys(store)) {
      const value = await db.get(store, key)
      dump[store][String(key)] = ArrayBuffer.isView(value) ? { $bytes: b64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) } : value
    }
  }
  db.close()
  return dump
}

function write(name: string, fixture: object): void {
  mkdirSync(OUT, { recursive: true })
  const source = { _source: 'Written by loyalty-card-vault 1.13.1 (4ba0351) through scripts/fixtures/generate-1.13.fixture.ts. Do not edit.' }
  writeFileSync(join(OUT, name), JSON.stringify({ ...source, ...fixture }, null, 2) + '\n')
}

const readText = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(blob)
  })

let storage: typeof import('./storage')
let backup: typeof import('./backup')

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  vi.resetModules()
  storage = await import('./storage')
  backup = await import('./backup')
})

describe('1.13 fixtures', () => {
  it('a password vault with a passkey, and its backup', async () => {
    await storage.createVault('Argon-Vault-77')
    await storage.enablePasskeyUnlock('Argon-Vault-77')
    for (const card of CARDS) await storage.saveCard(card)
    write('password-passkey-vault.json', { password: 'Argon-Vault-77', prf: b64(PRF), cards: CARDS, db: await dumpDb() })
    const text = await readText(await backup.exportBackup())
    write('backup-master-password.json', { password: 'Argon-Vault-77', cards: CARDS, file: text })
  })

  it('a vault without a lock', async () => {
    await storage.createVaultWithoutLock()
    for (const card of CARDS) await storage.saveCard(card)
    write('no-lock-vault.json', { cards: CARDS, db: await dumpDb() })
  })

  it('a share link with its 16-character password', async () => {
    Object.defineProperty(window, 'location', { writable: true, value: { origin: 'https://example.com', pathname: '/loyalty-card-vault/' } })
    const share = await import('./share-url')
    const { url, password } = await share.createShareURL(CARDS)
    const encoded = url.split('#share/')[1]
    expect(await share.decodeShareURL(encoded, password)).toEqual(CARDS)
    write('share-link.json', { password, cards: CARDS, encoded })
  })
})
