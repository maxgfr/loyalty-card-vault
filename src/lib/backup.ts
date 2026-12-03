import type { BackupData, EncryptedPayload, LoyaltyCard } from '../types'
import { getAllCards, importCardsRaw, vaultKdf } from './storage'
import { decrypt, encrypt, FORMAT_VERSION, label, seal, unseal } from './crypto'
import { validateBackup } from './validation'

/** Authenticated with every backup's cards, so that no other payload passes for one. */
const BACKUP_CONTEXT = label('backup')

/**
 * A backup is a JSON file (BackupData). New backups are always encrypted: `cards` is an
 * EncryptedPayload of the cards' JSON, XChaCha20-Poly1305 (pqbox) under the key Argon2id derives
 * from the master password and the vault's salt, so the master password opens it in any vault. A
 * vault without a password (passkey only) encrypts it under a password given for this backup, with
 * a salt of its own, in the same format. Unencrypted backups of earlier versions (version 1,
 * `encrypted: false`, `cards` a plain array) can still be imported; any other version is refused.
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
    payload = { v: FORMAT_VERSION, salt: kdf.salt, ...(await seal(kdf.key, JSON.stringify(cards), BACKUP_CONTEXT)) }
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
  /** The backup is encrypted under another password: ask for it and call again. */
  needsPassword?: boolean
  error?: string
}

/** Only real cards: older exports could hold records this version cannot read. */
function cardsIn(list: unknown[]): LoyaltyCard[] {
  return list.filter(
    (c): c is LoyaltyCard =>
      typeof c === 'object' && c !== null && 'id' in c && 'barcodeData' in c && 'name' in c
  )
}

async function openPayload(payload: EncryptedPayload, password?: string): Promise<string | null> {
  const kdf = vaultKdf()
  // Exported from this vault: its key opens it without asking.
  if (kdf && payload.salt === kdf.salt) {
    try {
      return await unseal(kdf.key, payload, BACKUP_CONTEXT)
    } catch {
      // Same salt by chance only: try the password below
    }
  }
  if (!password) return null
  return decrypt(payload, password, BACKUP_CONTEXT)
}

export async function importBackup(file: File, password?: string): Promise<BackupImportResult> {
  try {
    const text = await file.text()
    const backupData = validateBackup(JSON.parse(text))

    let list: unknown[]
    if (Array.isArray(backupData.cards)) {
      list = backupData.cards
    } else {
      const json = await openPayload(backupData.cards as EncryptedPayload, password)
      if (json === null) return { success: false, cardCount: 0, needsPassword: true }
      const parsed: unknown = JSON.parse(json)
      list = Array.isArray(parsed) ? parsed : []
    }

    const importedCount = await importCardsRaw(cardsIn(list))
    return { success: true, cardCount: importedCount }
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
