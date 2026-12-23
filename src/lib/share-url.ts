import type { LoyaltyCard } from '../types'
import { encrypt, decrypt, generatePassword, LABELS } from './crypto'
import { legacyDecrypt } from './legacy-crypto'
import { encryptedPayloadSchema, legacyPayloadSchema, repairCard } from './validation'

/**
 * Share URL format: #share/{base64 of the JSON EncryptedPayload}
 * The cards are encrypted with XChaCha20-Poly1305 (pqbox) under a key Argon2id derives from a
 * random 16-character password (80 bits), shown separately to the user in groups of 4. Links of
 * 1.12 and earlier (PBKDF2-SHA256, AES-GCM, a 6-character password) still open.
 */

/** 16 characters of 5 bits: 80 bits, out of reach of an offline search on a leaked link. */
export const SHARE_PASSWORD_LENGTH = 16

/** Hyphens (ASCII and the Unicode dashes keyboards substitute) and any whitespace. */
const SEPARATORS = /[\s\u2010-\u2015\u2212-]/g

/** The password as shown to the user: groups of 4 separated by hyphens, e.g. ABCD-EFGH-JKMN-PQRS. */
export function formatSharePassword(password: string): string {
  return normalizeSharePassword(password).match(/.{1,4}/g)?.join('-') ?? ''
}

/**
 * The password the key is derived from: uppercase, without hyphens or spaces, so that it may be
 * typed with or without them and in any case. Passwords of earlier links (6 characters of the same
 * alphabet, no separators) are left as they were.
 */
export function normalizeSharePassword(input: string): string {
  return input.replace(SEPARATORS, '').toUpperCase()
}

/** Authenticated with every share link's cards, so that no other payload passes for one. */
const SHARE_CONTEXT = LABELS.share

interface ShareData {
  cards: LoyaltyCard[]
  exportedAt: number
}

/**
 * Create a shareable URL with encrypted card data
 * Returns both the URL and the password (to be shared separately), formatted for display
 */
export async function createShareURL(cards: LoyaltyCard[]): Promise<{ url: string; password: string }> {
  // Generate a random password; the key is derived from its normalized form (no hyphens)
  const password = await generatePassword(SHARE_PASSWORD_LENGTH)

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

  return { url, password: formatSharePassword(password) }
}

/**
 * Decode and decrypt a share URL
 */
export async function decodeShareURL(encodedData: string, password: string): Promise<LoyaltyCard[]> {
  try {
    // Decode from base64, and check the payload before any work: format version 2, or a link of
    // 1.12 and earlier (PBKDF2, AES-GCM, its round count bounded)
    const json: unknown = JSON.parse(atob(encodedData))
    const typed = normalizeSharePassword(password)
    const current = encryptedPayloadSchema.safeParse(json)
    const decrypted = current.success
      ? await decrypt(current.data, typed, SHARE_CONTEXT)
      : await legacyDecrypt(legacyPayloadSchema.parse(json), typed)

    // Parse
    const shareData = JSON.parse(decrypted) as { cards: unknown }
    if (!Array.isArray(shareData.cards)) throw new Error('No cards in this link')

    // Written by someone else: only cards, as the app can show them
    return shareData.cards
      .filter((card): card is Record<string, unknown> => typeof card === 'object' && card !== null)
      .map(repairCard)
      .filter(card => card.barcodeData)
  } catch {
    throw new Error('Invalid share URL or incorrect password')
  }
}

