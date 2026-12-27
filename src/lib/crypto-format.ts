/**
 * The version of every encrypted format the app writes. Version 1 (1.12 and earlier: PBKDF2,
 * AES-GCM) is only read, by `legacy-crypto.ts`, to migrate it; any other version is refused.
 */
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

/** Every label of format version 2, in one place. */
export const LABELS = {
  /** A card, with its id */
  card: (id: string) => label(`card:${id}`),
  /** The value sealed under the data key to recognise it */
  vaultCheck: label('vault-check'),
  /** The data key, wrapped under the master password's Argon2id key (vault record, backups) */
  vaultKey: label('vault-key'),
  /** The data key, sealed under HKDF of the passkey's PRF output */
  passkey: label('passkey'),
  /** HKDF info: the passkey's PRF output to the key that seals the data key */
  passkeyPrf: label('passkey-prf'),
  /** The data key, sealed (AES-GCM) under a vault's 1.12 key while a 1.12 way in is left */
  legacyBridge: label('legacy-bridge'),
  /** When each card was last opened */
  lastUsed: label('last-used'),
  /** The key of what localkeep stores on this device */
  syncKey: label('sync-key'),
  /** A backup's cards */
  backup: label('backup'),
  /** A share link's cards */
  share: label('share'),
} as const
