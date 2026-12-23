import type { LoyaltyCard } from '../types'
import { generateId } from './crypto'
import { getAllCards, importCardsRaw } from './storage'

export interface ShareImportResult {
  imported: number
  /** Cards left out: the vault already has one with the same barcode */
  skipped: number
}

/**
 * Adds cards from a share link to the vault, all of them or none, as new cards of this vault: when
 * their sender made or opened them says nothing here. A card with the same barcode as one already
 * in the vault is left out, so that a link opened twice adds its cards once.
 */
export async function importSharedCards(shared: LoyaltyCard[]): Promise<ShareImportResult> {
  const barcodeOf = (card: LoyaltyCard) => `${card.barcodeFormat}|${card.barcodeData}`
  const seen = new Set((await getAllCards()).map(barcodeOf))
  const now = Date.now()
  const cards: LoyaltyCard[] = []
  for (const card of shared) {
    if (seen.has(barcodeOf(card))) continue
    seen.add(barcodeOf(card))
    const added: LoyaltyCard = { ...card, id: generateId(), createdAt: now, updatedAt: now }
    delete added.lastUsedAt
    cards.push(added)
  }
  const { imported } = await importCardsRaw(cards)
  return { imported, skipped: shared.length - imported }
}
