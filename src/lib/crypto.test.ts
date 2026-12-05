import { describe, it, expect, vi } from 'vitest'
import {
  ARGON2,
  base64ToBytes,
  bytesToBase64,
  decrypt,
  DecryptionError,
  deriveKeyFromPassword,
  encrypt,
  generateId,
  isKey,
  KeyClearedError,
  keyFromPrf,
  label,
  newSalt,
  randomKey,
  seal,
  unseal,
  unwrapKey,
  wipe,
  wrapKey,
} from './crypto'

/** `sealed` with one bit flipped in its ciphertext object. */
function flipBit(data: string, index: number): string {
  const bytes = base64ToBytes(data)
  bytes[index] ^= 1
  return bytesToBase64(bytes)
}

describe('crypto utilities', () => {
  describe('generateId', () => {
    it('should generate unique IDs', () => {
      const id1 = generateId()
      const id2 = generateId()

      expect(id1).toBeTruthy()
      expect(id2).toBeTruthy()
      expect(id1).not.toBe(id2)
    })

    it('should generate IDs in correct format', () => {
      const id = generateId()
      expect(id).toMatch(/^\d+-[a-z0-9]+$/)
    })
  })

  describe('Argon2id key derivation', () => {
    it('uses the costs of format version 2 (pqbox defaults) and a random 16-byte salt', async () => {
      expect(ARGON2).toEqual({ mCost: 65536, tCost: 3, pCost: 1 })
      const a = await newSalt()
      expect(base64ToBytes(a).length).toBe(16)
      expect(a).not.toBe(await newSalt())
    })

    it('derives the same 256-bit key from the same password and salt only', async () => {
      const salt = await newSalt()
      const key = await deriveKeyFromPassword('Secret123', salt)
      expect(isKey(key)).toBe(true)
      expect(await deriveKeyFromPassword('Secret123', salt)).toEqual(key)
      expect(await deriveKeyFromPassword('Secret124', salt)).not.toEqual(key)
      expect(await deriveKeyFromPassword('Secret123', await newSalt())).not.toEqual(key)
    })

    it('refuses a salt shorter than 16 bytes', async () => {
      await expect(deriveKeyFromPassword('x', bytesToBase64(new Uint8Array(8)))).rejects.toThrow()
    })
  })

  describe('labels', () => {
    it('name the app, the format version and the purpose', () => {
      expect(label('backup')).toBe('loyalty-card-vault/v2/backup')
      expect(label('card:1')).toBe('loyalty-card-vault/v2/card:1')
    })
  })

  describe('seal / unseal (XChaCha20-Poly1305)', () => {
    it('round-trips, with a fresh nonce every time', async () => {
      const key = await randomKey()
      const a = await seal(key, 'hello 世界 🌍', 'card:1')
      const b = await seal(key, 'hello 世界 🌍', 'card:1')
      expect(a.data).not.toBe(b.data)
      expect(await unseal(key, a, 'card:1')).toBe('hello 世界 🌍')
    })

    it('fails with another key, another context or any flipped bit', async () => {
      const key = await randomKey()
      const sealed = await seal(key, 'secret', 'card:1')
      await expect(unseal(await randomKey(), sealed, 'card:1')).rejects.toThrow('Decryption failed')
      await expect(unseal(key, sealed, 'card:2')).rejects.toThrow('Decryption failed')
      const length = base64ToBytes(sealed.data).length
      for (const index of [0, 5, 10, length - 17, length - 1]) {
        await expect(unseal(key, { data: flipBit(sealed.data, index) }, 'card:1')).rejects.toThrow('Decryption failed')
      }
      await expect(unseal(key, { data: sealed.data.slice(0, 20) }, 'card:1')).rejects.toThrow('Decryption failed')
    })

    it('never seals, wraps or opens anything with a cleared key', async () => {
      const key = await randomKey()
      const sealed = await seal(key, 'secret', 'card:1')
      const wrapped = await wrapKey(key, await randomKey(), 'wrap')
      const cleared = new Uint8Array(32)
      await expect(seal(cleared, 'secret', 'card:1')).rejects.toBeInstanceOf(KeyClearedError)
      await expect(unseal(cleared, sealed, 'card:1')).rejects.toBeInstanceOf(KeyClearedError)
      await expect(wrapKey(cleared, key, 'wrap')).rejects.toBeInstanceOf(KeyClearedError)
      await expect(wrapKey(key, cleared, 'wrap')).rejects.toBeInstanceOf(KeyClearedError)
      await expect(unwrapKey(cleared, wrapped, 'wrap')).rejects.toBeInstanceOf(KeyClearedError)
    })

    it('checks the key once it is about to be used: one wiped while pqbox loads is refused', async () => {
      const key = await randomKey()
      const pending = seal(key, 'secret', 'card:1')
      wipe(key)
      await expect(pending).rejects.toBeInstanceOf(KeyClearedError)
    })
  })

  describe('encrypt / decrypt with a password', () => {
    it('round-trips with the right password and context only', async () => {
      const payload = await encrypt('cards', 'correct horse', 'ctx')
      expect(Object.keys(payload).sort()).toEqual(['data', 'salt', 'v'])
      expect(payload.v).toBe(2)
      expect(await decrypt(payload, 'correct horse', 'ctx')).toBe('cards')
      await expect(decrypt(payload, 'wrong horse', 'ctx')).rejects.toThrow('Decryption failed')
      await expect(decrypt(payload, 'correct horse', 'other')).rejects.toThrow('Decryption failed')
    })

    it('refuses a tampered payload, another salt or another format version', async () => {
      const payload = await encrypt('cards', 'correct horse', 'ctx')
      await expect(decrypt({ ...payload, data: flipBit(payload.data, 30) }, 'correct horse', 'ctx')).rejects.toThrow(
        'Decryption failed'
      )
      await expect(decrypt({ ...payload, salt: await newSalt() }, 'correct horse', 'ctx')).rejects.toThrow(
        'Decryption failed'
      )
      const start = Date.now()
      await expect(decrypt({ ...payload, v: 1 as unknown as 2 }, 'correct horse', 'ctx')).rejects.toThrow(
        'Unsupported format version'
      )
      expect(Date.now() - start).toBeLessThan(200)
    })
  })

  describe('keyFromPrf', () => {
    it('derives the same key from the same PRF output only', async () => {
      const prf = new Uint8Array(32).fill(1).buffer
      const key = await keyFromPrf(prf)
      expect(isKey(key)).toBe(true)
      const sealed = await seal(key, 'vault key', 'ctx')
      expect(await unseal(await keyFromPrf(prf), sealed, 'ctx')).toBe('vault key')
      await expect(unseal(await keyFromPrf(new Uint8Array(32).fill(2).buffer), sealed, 'ctx')).rejects.toThrow()
    })
  })

  describe('failures', () => {
    it('a wrong key, label or tampered data is a DecryptionError', async () => {
      const key = await randomKey()
      const sealed = await seal(key, 'text', 'ctx')
      await expect(unseal(await randomKey(), sealed, 'ctx')).rejects.toBeInstanceOf(DecryptionError)
      await expect(unseal(key, sealed, 'other')).rejects.toBeInstanceOf(DecryptionError)
      await expect(unseal(key, { data: flipBit(sealed.data, 40) }, 'ctx')).rejects.toBeInstanceOf(DecryptionError)
      await expect(unseal(key, { data: '%%%' }, 'ctx')).rejects.toBeInstanceOf(DecryptionError)
      const wrapped = await seal(key, 'not a key', 'ctx')
      await expect(unwrapKey(key, wrapped, 'ctx')).rejects.toBeInstanceOf(DecryptionError)
      expect(await unwrapKey(key, await wrapKey(key, key, 'ctx'), 'ctx')).toEqual(key)
    })

    it('pqbox failing to load is not a DecryptionError, and is not kept: the next call loads it', async () => {
      vi.resetModules()
      let attempts = 0
      vi.doMock('pqbox', async importOriginal => {
        attempts++
        if (attempts === 1) throw new TypeError('Failed to fetch dynamically imported module')
        return importOriginal()
      })
      try {
        const fresh = await import('./crypto')
        const error = await fresh.unseal(new Uint8Array(32), { data: 'AAAA' }, 'ctx').catch((e: unknown) => e)
        expect(error).toBeInstanceOf(Error)
        expect(error).not.toBeInstanceOf(fresh.DecryptionError)
        expect(fresh.isKey(await fresh.randomKey())).toBe(true)
        expect(attempts).toBe(2)
      } finally {
        vi.doUnmock('pqbox')
        vi.resetModules()
      }
    })
  })

  describe('wipe', () => {
    it('clears bytes and buffers, and skips what is missing', () => {
      const bytes = new Uint8Array([1, 2, 3])
      const buffer = new Uint8Array([4, 5]).buffer
      wipe(bytes, buffer, null, undefined)
      expect(Array.from(bytes)).toEqual([0, 0, 0])
      expect(Array.from(new Uint8Array(buffer))).toEqual([0, 0])
    })
  })
})
