import { describe, it, expect } from 'vitest'
import {
  ARGON2,
  base64ToBytes,
  bytesToBase64,
  decrypt,
  deriveKeyFromPassword,
  encrypt,
  generateId,
  isKey,
  keyFromPrf,
  label,
  newSalt,
  randomKey,
  seal,
  unseal,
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
})
