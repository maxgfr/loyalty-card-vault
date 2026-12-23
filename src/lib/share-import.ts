import type { LoyaltyCard } from '../types'
import { generateId } from './crypto'
import { importNewBarcodes } from './storage'

export interface ShareImportResult {
  imported: number
  /** Cards left out: the vault already has one with the same barcode */
  skipped: number
}

/**
 * Adds cards from a share link to the vault, all of them or none, as new cards of this vault: when
 * their sender made or opened them says nothing here. A card with the same barcode as one already
 * in the vault is left out, so that a link opened twice adds its cards once, even in two tabs at
 * the same time.
 */
export async function importSharedCards(shared: LoyaltyCard[]): Promise<ShareImportResult> {
  const now = Date.now()
  return importNewBarcodes(
    shared.map(card => {
      const added: LoyaltyCard = { ...card, id: generateId(), createdAt: now, updatedAt: now }
      delete added.lastUsedAt
      return added
    })
  )
}
