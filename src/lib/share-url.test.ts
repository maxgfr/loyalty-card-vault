/**
 * Unit tests for share-url functionality
 */

import { describe, it, expect, beforeEach } from 'vitest'
import {
  createShareURL,
  decodeShareURL,
  formatSharePassword,
  normalizeSharePassword,
  SHARE_PASSWORD_LENGTH,
} from './share-url'
import { encrypt, decrypt, generatePassword, generateId, PASSWORD_CHARS } from './crypto'
import type { LoyaltyCard } from '../types'

/** 16 characters of the unambiguous alphabet, shown in groups of 4: ABCD-EFGH-JKMN-PQRS */
const DISPLAYED_SHARE_PASSWORD = /^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/

// Mock window.location
const mockLocation = {
  origin: 'https://example.com',
  pathname: '/app',
  hash: '',
}

describe('share-url', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'location', {
      writable: true,
      value: mockLocation,
    })
  })

  describe('createShareURL', () => {
    it('should create a share URL with encrypted card data', async () => {
      const card: LoyaltyCard = {
        id: generateId(),
        name: 'Test Card',
        barcodeData: '123456789012',
        barcodeFormat: 'EAN_13',
        color: '#FF5733',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }

      const result = await createShareURL([card])

      expect(result.url).toBeTruthy()
      expect(result.password).toBeTruthy()
      expect(result.url).toContain('https://example.com/app#share/')
      expect(result.password).toMatch(DISPLAYED_SHARE_PASSWORD)
    })

    it('should create different passwords for each call', async () => {
      const card: LoyaltyCard = {
        id: generateId(),
        name: 'Test Card',
        barcodeData: '123456789012',
        barcodeFormat: 'EAN_13',
        color: '#FF5733',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }

      const result1 = await createShareURL([card])
      const result2 = await createShareURL([card])

      expect(result1.password).not.toBe(result2.password)
      expect(result1.url).not.toBe(result2.url)
    })

    it('should handle multiple cards', async () => {
      const cards: LoyaltyCard[] = [
        {
          id: generateId(),
          name: 'Card 1',
          barcodeData: '111111111111',
          barcodeFormat: 'EAN_13',
          color: '#FF0000',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
        {
          id: generateId(),
          name: 'Card 2',
          barcodeData: '222222222222',
          barcodeFormat: 'CODE_128',
          color: '#00FF00',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ]

      const result = await createShareURL(cards)

      expect(result.url).toBeTruthy()
      expect(result.password).toMatch(DISPLAYED_SHARE_PASSWORD)
    })

    it('should include exportedAt timestamp', async () => {
      const card: LoyaltyCard = {
        id: generateId(),
        name: 'Test Card',
        barcodeData: '123456789012',
        barcodeFormat: 'EAN_13',
        color: '#FF5733',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }

      const beforeTime = Date.now()
      const result = await createShareURL([card])
      const afterTime = Date.now()

      // Extract encoded data and verify it contains timestamp
      const encodedPart = result.url.split('#share/')[1]
      const decoded = JSON.parse(atob(encodedPart))
      const decrypted = await decrypt(decoded, normalizeSharePassword(result.password), 'loyalty-card-vault/v2/share')
      const shareData = JSON.parse(decrypted)

      expect(shareData.exportedAt).toBeGreaterThanOrEqual(beforeTime)
      expect(shareData.exportedAt).toBeLessThanOrEqual(afterTime)
    })
  })

  describe('decodeShareURL', () => {
    it('should decode and decrypt a valid share URL', async () => {
      const originalCards: LoyaltyCard[] = [
        {
          id: generateId(),
          name: 'Test Card',
          barcodeData: '123456789012',
          barcodeFormat: 'EAN_13',
          color: '#FF5733',
          notes: 'Test notes',
          tags: ['tag1', 'tag2'],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ]

      const { url, password } = await createShareURL(originalCards)
      const encodedPart = url.split('#share/')[1]

      const decodedCards = await decodeShareURL(encodedPart, password)

      expect(decodedCards).toHaveLength(1)
      expect(decodedCards[0].id).toBe(originalCards[0].id)
      expect(decodedCards[0].name).toBe(originalCards[0].name)
      expect(decodedCards[0].barcodeData).toBe(originalCards[0].barcodeData)
      expect(decodedCards[0].barcodeFormat).toBe(originalCards[0].barcodeFormat)
      expect(decodedCards[0].color).toBe(originalCards[0].color)
      expect(decodedCards[0].notes).toBe(originalCards[0].notes)
      expect(decodedCards[0].tags).toEqual(originalCards[0].tags)
    })

    it('should decode multiple cards', async () => {
      const originalCards: LoyaltyCard[] = [
        {
          id: generateId(),
          name: 'Card 1',
          barcodeData: '111111111111',
          barcodeFormat: 'EAN_13',
          color: '#FF0000',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
        {
          id: generateId(),
          name: 'Card 2',
          barcodeData: '222222222222',
          barcodeFormat: 'CODE_128',
          color: '#00FF00',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
        {
          id: generateId(),
          name: 'Card 3',
          barcodeData: '333333333333',
          barcodeFormat: 'QR_CODE',
          color: '#0000FF',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ]

      const { url, password } = await createShareURL(originalCards)
      const encodedPart = url.split('#share/')[1]

      const decodedCards = await decodeShareURL(encodedPart, password)

      expect(decodedCards).toHaveLength(3)
      expect(decodedCards.map(c => c.name).sort()).toEqual(['Card 1', 'Card 2', 'Card 3'])
    })

    it('should throw error with wrong password', async () => {
      const card: LoyaltyCard = {
        id: generateId(),
        name: 'Test Card',
        barcodeData: '123456789012',
        barcodeFormat: 'EAN_13',
        color: '#FF5733',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }

      const { url } = await createShareURL([card])
      const encodedPart = url.split('#share/')[1]

      await expect(decodeShareURL(encodedPart, 'WRONG')).rejects.toThrow()
    })

    it('should throw error with corrupted data', async () => {
      await expect(decodeShareURL('corrupted-data', 'password')).rejects.toThrow()
    })

    it('should throw error with invalid base64', async () => {
      await expect(decodeShareURL('not-valid-base64!!!', 'password')).rejects.toThrow()
    })

    it('should handle cards with all optional fields', async () => {
      const card: LoyaltyCard = {
        id: generateId(),
        name: 'Complete Card',
        storeName: 'Test Store',
        barcodeData: '987654321098',
        barcodeFormat: 'CODE_128',
        color: '#ABCDEF',
        notes: 'These are detailed notes',
        tags: ['premium', 'gold', 'vip'],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }

      const { url, password } = await createShareURL([card])
      const encodedPart = url.split('#share/')[1]

      const decodedCards = await decodeShareURL(encodedPart, password)

      expect(decodedCards).toHaveLength(1)
      expect(decodedCards[0]).toEqual(card)
    })
  })

  describe('integration tests', () => {
    it('should maintain data integrity through full cycle', async () => {
      const originalCards: LoyaltyCard[] = [
        {
          id: generateId(),
          name: 'Tesco Clubcard',
          storeName: 'Tesco',
          barcodeData: '123456789012',
          barcodeFormat: 'EAN_13',
          color: '#00539F',
          notes: 'Main loyalty card',
          tags: ['grocery', 'essentials'],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
        {
          id: generateId(),
          name: 'Starbucks',
          storeName: 'Starbucks Coffee',
          barcodeData: '987654321098',
          barcodeFormat: 'QR_CODE',
          color: '#00704A',
          notes: '',
          tags: ['coffee'],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ]

      // Create share URL
      const { url, password } = await createShareURL(originalCards)
      const encodedPart = url.split('#share/')[1]

      // Decode share URL
      const decodedCards = await decodeShareURL(encodedPart, password)

      // Verify all cards match
      expect(decodedCards).toHaveLength(originalCards.length)
      for (const original of originalCards) {
        const decoded = decodedCards.find(c => c.id === original.id)
        expect(decoded).toEqual(original)
      }
    })

    it('should handle URL encoding/decoding correctly', async () => {
      const card: LoyaltyCard = {
        id: generateId(),
        name: 'Card with special chars: !@#$%',
        barcodeData: '123456789012',
        barcodeFormat: 'EAN_13',
        color: '#FF5733',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }

      const { url, password } = await createShareURL([card])

      // URL should be valid and not contain invalid characters
      expect(url).toMatch(/^https:\/\/example\.com\/app#share\/[A-Za-z0-9+/=]+$/)

      const encodedPart = url.split('#share/')[1]
      const decodedCards = await decodeShareURL(encodedPart, password)

      expect(decodedCards[0].name).toBe(card.name)
    })
  })
})

describe('crypto - generatePassword', () => {
  it('should generate password of correct length', async () => {
    expect(await generatePassword(6)).toHaveLength(6)
    expect(await generatePassword(8)).toHaveLength(8)
    expect(await generatePassword(12)).toHaveLength(12)
  })

  it('should generate default 8 character password', async () => {
    expect(await generatePassword()).toHaveLength(8)
  })

  it('should only contain valid characters (no ambiguous chars)', async () => {
    const password = await generatePassword(20)
    const validChars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

    for (const char of password) {
      expect(validChars).toContain(char)
    }

    // Should not contain ambiguous characters
    expect(password).not.toContain('0')
    expect(password).not.toContain('O')
    expect(password).not.toContain('1')
    expect(password).not.toContain('I')
  })

  it('should generate different passwords', async () => {
    const passwords = new Set()
    for (let i = 0; i < 100; i++) {
      passwords.add(await generatePassword(8))
    }
    // With 32 characters, 100 8-char passwords should all be different
    expect(passwords.size).toBe(100)
  })

  it('refuses lengths it cannot fill from one random key', async () => {
    await expect(generatePassword(33)).rejects.toThrow()
    await expect(generatePassword(0)).rejects.toThrow()
  })

  it('uses a 32-symbol alphabet, so that every random byte maps to a character without bias', async () => {
    expect(PASSWORD_CHARS).toHaveLength(32)
    expect(new Set(PASSWORD_CHARS).size).toBe(32)
    expect(256 % PASSWORD_CHARS.length).toBe(0)
    expect(await generatePassword(32)).toHaveLength(32)
  })
})

describe('share password strength and input', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'location', { writable: true, value: mockLocation })
  })

  it('generates 16 characters of 5 bits: at least 80 bits', () => {
    expect(SHARE_PASSWORD_LENGTH).toBe(16)
    expect(SHARE_PASSWORD_LENGTH * Math.log2(PASSWORD_CHARS.length)).toBeGreaterThanOrEqual(80)
  })

  it('formats a password in groups of 4 separated by hyphens', () => {
    expect(formatSharePassword('ABCDEFGHJKMNPQRS')).toBe('ABCD-EFGH-JKMN-PQRS')
    expect(formatSharePassword('abcd efgh-jkmn pqrs')).toBe('ABCD-EFGH-JKMN-PQRS')
  })

  it('normalizes what is typed: uppercase, without hyphens or spaces', () => {
    expect(normalizeSharePassword('ABCD-EFGH-JKMN-PQRS')).toBe('ABCDEFGHJKMNPQRS')
    expect(normalizeSharePassword(' abcd efgh\tjkmn-pqrs\n')).toBe('ABCDEFGHJKMNPQRS')
    // Dashes a keyboard may substitute for the hyphen
    expect(normalizeSharePassword('ABCD\u2010EFGH\u2013JKMN\u2014PQRS')).toBe('ABCDEFGHJKMNPQRS')
    // The 6-character passwords of earlier links are left as they were
    expect(normalizeSharePassword('ABC234')).toBe('ABC234')
  })

  it('opens a link with its password typed with or without hyphens, spaces, in any case', async () => {
    const { url, password } = await createShareURL([])
    const encoded = url.split('#share/')[1]
    const bare = password.replace(/-/g, '')
    for (const typed of [password, bare, bare.toLowerCase(), password.replace(/-/g, ' '), ` ${password.toLowerCase()} `]) {
      await expect(decodeShareURL(encoded, typed)).resolves.toEqual([])
    }
  })

  it('still opens a link made with a 6-character password of earlier versions', async () => {
    const card: LoyaltyCard = {
      id: generateId(),
      name: 'Legacy Card',
      barcodeData: '123456789012',
      barcodeFormat: 'EAN_13',
      color: '#FF5733',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    // As createShareURL sealed it with generatePassword(6), format version 2
    const legacy = await encrypt(
      JSON.stringify({ cards: [card], exportedAt: Date.now() }),
      'ABC234',
      'loyalty-card-vault/v2/share'
    )
    const encoded = btoa(JSON.stringify(legacy))
    expect((await decodeShareURL(encoded, 'ABC234'))[0].name).toBe('Legacy Card')
    expect((await decodeShareURL(encoded, 'abc234'))[0].name).toBe('Legacy Card')
    await expect(decodeShareURL(encoded, 'ABC235')).rejects.toThrow('Invalid share URL or incorrect password')
  })
})

describe('crypto - encrypt/decrypt', () => {
  it('should encrypt and decrypt simple string', async () => {
    const data = 'Hello, World!'
    const password = 'test-password'

    const encrypted = await encrypt(data, password, 'ctx')
    const decrypted = await decrypt(encrypted, password, 'ctx')

    expect(decrypted).toBe(data)
  })

  it('should produce different ciphertext for same data', async () => {
    const data = 'Same data'
    const password = 'test-password'

    const encrypted1 = await encrypt(data, password, 'ctx')
    const encrypted2 = await encrypt(data, password, 'ctx')

    // A new salt (so a new key) and a new nonce every time
    expect(encrypted1.data).not.toBe(encrypted2.data)
    expect(encrypted1.salt).not.toBe(encrypted2.salt)
  })

  it('should fail to decrypt with wrong password', async () => {
    const data = 'Secret data'
    const password = 'correct-password'

    const encrypted = await encrypt(data, password, 'ctx')

    await expect(decrypt(encrypted, 'wrong-password', 'ctx')).rejects.toThrow()
  })

  it('should handle unicode characters', async () => {
    const data = 'Hello 世界 🌍 🎉'
    const password = 'unicode-password'

    const encrypted = await encrypt(data, password, 'ctx')
    const decrypted = await decrypt(encrypted, password, 'ctx')

    expect(decrypted).toBe(data)
  })

  it('should handle large data', async () => {
    const data = 'x'.repeat(10000)
    const password = 'test-password'

    const encrypted = await encrypt(data, password, 'ctx')
    const decrypted = await decrypt(encrypted, password, 'ctx')

    expect(decrypted).toBe(data)
  })

  it('should include all required fields in encrypted payload', async () => {
    const encrypted = await encrypt('Test data', 'test-password', 'ctx')

    // Format version 2: the Argon2id costs belong to the version and are not stored
    expect(encrypted).toEqual({
      v: 2,
      salt: expect.any(String),
      data: expect.any(String),
    })
  })
})

describe('share links from elsewhere', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'location', { writable: true, value: mockLocation })
  })

  it('refuses a link of another format version, or one that names its own costs, before deriving anything', async () => {
    const { url, password } = await createShareURL([])
    const payload = JSON.parse(atob(url.split('#share/')[1]))
    for (const crafted of [
      { ...payload, v: 1 },
      { ...payload, v: 3 },
      { ...payload, mCost: 4 * 1024 * 1024, tCost: 64 },
      { v: 1, kdf: 'PBKDF2-SHA256', iterations: 600000, salt: payload.salt, iv: 'aXY=', data: payload.data },
    ]) {
      const start = Date.now()
      await expect(decodeShareURL(btoa(JSON.stringify(crafted)), password)).rejects.toThrow(
        'Invalid share URL or incorrect password'
      )
      expect(Date.now() - start).toBeLessThan(200)
    }
  })

  it('refuses a link sealed for something else (a backup) under the same password', async () => {
    const payload = await encrypt(JSON.stringify({ cards: [], exportedAt: 1 }), 'ABCDEF', 'loyalty-card-vault/v2/backup')
    await expect(decodeShareURL(btoa(JSON.stringify(payload)), 'ABCDEF')).rejects.toThrow()
  })
})
