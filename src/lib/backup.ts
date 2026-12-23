import type { BackupData, EncryptedPayload, LoyaltyCard } from '../types'
import { getAllCards, importCardsRaw, vaultKdf } from './storage'
import { decrypt, deriveKeyFromPassword, encrypt, FORMAT_VERSION, LABELS, seal, unseal, unwrapKey, wipe, type Key } from './crypto'
import { legacyDecrypt, type LegacyPayload } from './legacy-crypto'
import { repairCard, validateBackup } from './validation'

/** Authenticated with every backup's cards, so that no other payload passes for one. */
const BACKUP_CONTEXT = LABELS.backup

/**
 * A backup is a JSON file (BackupData). New backups are always encrypted (version 2): `cards` is an
 * EncryptedPayload of the cards' JSON, XChaCha20-Poly1305 (pqbox):
 * - from a vault with a password: sealed under the vault's data key, with the salt of the
 *   password's Argon2id key and the data key wrapped under it (`key`, as in the vault record), so
 *   that the master password opens it in any vault;
 * - from a vault without a password (passkey only, no lock, or a password not typed since the vault
 *   was moved from 1.12): under the key Argon2id derives from a password given for this backup,
 *   with a salt of its own.
 * Backups of earlier versions still import: version 1 unencrypted (`cards` a plain array) or
 * encrypted by 1.12 and earlier (PBKDF2-SHA256, AES-GCM, `legacy-crypto.ts`). Any other version is
 * refused.
 */
export class BackupPasswordRequiredError extends Error {
  constructor() {
    super('This vault has no password: choose one for the backup')
    this.name = 'BackupPasswordRequiredError'
  }
}

/**
 * @param password the backup's own password, for a vault without one (ignored otherwise)
 * @throws BackupPasswordRequiredError
 */
export async function exportBackup(password?: string): Promise<Blob> {
  const cards = await getAllCards()
  const kdf = vaultKdf()
  let payload: EncryptedPayload
  if (kdf) {
    try {
      payload = {
        v: FORMAT_VERSION,
        salt: kdf.salt,
        ...(kdf.wrapped ? { key: kdf.wrapped } : {}),
        ...(await seal(kdf.key, JSON.stringify(cards), BACKUP_CONTEXT)),
      }
    } finally {
      wipe(kdf.key)
    }
  } else if (password) {
    payload = await encrypt(JSON.stringify(cards), password, BACKUP_CONTEXT)
  } else {
    throw new BackupPasswordRequiredError()
  }

  const backupData: BackupData = {
    version: 2,
    exportedAt: Date.now(),
    encrypted: true,
    cards: payload,
  }

  return new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' })
}

export interface BackupImportResult {
  success: boolean
  cardCount: number
  /** Cards left out because the vault keeps a more recently edited copy (or one it cannot read) */
  skippedCount?: number
  /** Records of the file that are not cards (no id or no barcode data): left out */
  invalidCount?: number
  /** The backup is encrypted under another password: ask for it and call again. */
  needsPassword?: boolean
  error?: string
}

/**
 * Only real cards: older exports could hold records this version cannot read. A card with a
 * damaged field is still a card (`repairCard`).
 */
function cardsIn(list: unknown[]): LoyaltyCard[] {
  return list
    .filter(
      (c): c is Record<string, unknown> =>
        typeof c === 'object' && c !== null && 'id' in c && 'barcodeData' in c && 'name' in c
    )
    .map(repairCard)
    .filter(card => card.id && card.barcodeData)
}

/** The file's content, checked. @throws Error that says what the file is instead of a backup */
function readBackup(text: string): ReturnType<typeof validateBackup> {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (error) {
    throw new Error('This file is not a backup of this app. Nothing was changed.', { cause: error })
  }
  if (typeof json === 'object' && json !== null && 'kind' in json && json.kind === 'encrypted-vault-copy') {
    throw new Error(
      'This file is an encrypted copy of a whole vault, not a backup. Choose “Restore an Encrypted Copy” when setting up the app on a device without a vault.'
    )
  }
  try {
    return validateBackup(json)
  } catch (error) {
    throw new Error(
      'This backup cannot be read: it is damaged, or a newer version of the app made it. Nothing was changed.',
      { cause: error }
    )
  }
}

const DECRYPTION_FAILED = 'Decryption failed. Wrong password or corrupted data.'

async function openPayload(payload: EncryptedPayload, password?: string): Promise<string | null> {
  const kdf = vaultKdf()
  // Exported from this vault: its key opens it without asking.
  if (kdf) {
    try {
      if (payload.salt === kdf.salt) return await unseal(kdf.key, payload, BACKUP_CONTEXT)
    } catch {
      // Same salt by chance only: try the password below
    } finally {
      wipe(kdf.key)
    }
  }
  if (!password) return null
  if (!payload.key) return decrypt(payload, password, BACKUP_CONTEXT)

  // The data key of the vault it came from, wrapped under the master password's key
  let key: Key
  let passwordKey: Key | undefined
  try {
    passwordKey = await deriveKeyFromPassword(password, payload.salt)
    key = await unwrapKey(passwordKey, { data: payload.key }, LABELS.vaultKey)
  } catch {
    throw new Error(DECRYPTION_FAILED)
  } finally {
    wipe(passwordKey)
  }
  try {
    return await unseal(key, payload, BACKUP_CONTEXT)
  } finally {
    wipe(key)
  }
}

export async function importBackup(file: File, password?: string): Promise<BackupImportResult> {
  try {
    const backupData = readBackup(await file.text())

    let list: unknown[]
    if (Array.isArray(backupData.cards)) {
      list = backupData.cards
    } else {
      let json: string | null
      if (backupData.version === 1) {
        // Encrypted by 1.12 or earlier: only its password opens it
        json = password ? await legacyDecrypt(backupData.cards as LegacyPayload, password) : null
      } else {
        json = await openPayload(backupData.cards as EncryptedPayload, password)
      }
      if (json === null) return { success: false, cardCount: 0, needsPassword: true }
      const parsed: unknown = JSON.parse(json)
      list = Array.isArray(parsed) ? parsed : []
    }

    const cards = cardsIn(list)
    const { imported, skipped } = await importCardsRaw(cards)
    const invalid = list.length - cards.length
    return { success: true, cardCount: imported, skippedCount: skipped, ...(invalid ? { invalidCount: invalid } : {}) }
  } catch (error) {
    return {
      success: false,
      cardCount: 0,
      needsPassword: password !== undefined && error instanceof Error && error.message.startsWith('Decryption failed'),
      error: error instanceof Error ? error.message : 'Failed to import backup',
    }
  }
}

export function downloadBackup(blob: Blob, filename?: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename || `loyalty-cards-backup-${Date.now()}.json`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
