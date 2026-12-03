/** The version of every encrypted format the app writes, and the only one it reads. */
export const FORMAT_VERSION = 2

/**
 * Argon2id costs of format version 2: pqbox's defaults, 64 MiB, 3 passes, 1 lane. They belong to
 * the format version and are never read from stored data, so a backup or a link cannot pick them.
 */
export const ARGON2 = { mCost: 64 * 1024, tCost: 3, pCost: 1 } as const

/** `loyalty-card-vault/v2/<purpose>`: authenticated with what it seals, or the HKDF info. */
export function label(purpose: string): string {
  return `loyalty-card-vault/v${FORMAT_VERSION}/${purpose}`
}
