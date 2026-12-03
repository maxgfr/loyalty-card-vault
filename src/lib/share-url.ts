import type { LoyaltyCard } from '../types'
import { encrypt, decrypt, generatePassword, label } from './crypto'
import { encryptedPayloadSchema } from './validation'

/**
 * Share URL format: #share/{base64 of the JSON EncryptedPayload}
 * The cards are encrypted with XChaCha20-Poly1305 (pqbox) under a key Argon2id derives from a
 * random 6-character password, shown separately to the user.
 */

/** Authenticated with every share link's cards, so that no other payload passes for one. */
const SHARE_CONTEXT = label('share')


interface ShareData {
  cards: LoyaltyCard[]
  exportedAt: number
}

/**
 * Create a shareable URL with encrypted card data
 * Returns both the URL and the password (to be shared separately)
 */
export async function createShareURL(cards: LoyaltyCard[]): Promise<{ url: string; password: string }> {
  // Generate a random password (6 characters, easy to type)
  const password = await generatePassword(6)

  // Prepare data
  const shareData: ShareData = {
    cards,
    exportedAt: Date.now(),
  }

  // Encrypt
  const encrypted = await encrypt(JSON.stringify(shareData), password, SHARE_CONTEXT)

  // Encode as base64
  const encoded = btoa(JSON.stringify(encrypted))

  // Create URL
  const url = `${window.location.origin}${window.location.pathname}#share/${encoded}`

  return { url, password }
}

/**
 * Decode and decrypt a share URL
 */
export async function decodeShareURL(encodedData: string, password: string): Promise<LoyaltyCard[]> {
  try {
    // Decode from base64, and check the payload (Argon2id costs included) before any work
    const decoded = encryptedPayloadSchema.parse(JSON.parse(atob(encodedData)))

    // Decrypt
    const decrypted = await decrypt(decoded, password, SHARE_CONTEXT)

    // Parse
    const shareData: ShareData = JSON.parse(decrypted)

    return shareData.cards
  } catch {
    throw new Error('Invalid share URL or incorrect password')
  }
}

