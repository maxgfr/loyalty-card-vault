// Frozen copy of src/lib/card-order.ts at 2441191 (release 1.13.2, the 1.12 storage format), imports
// pointed at this folder. It writes vaults, backups and share links exactly as 1.12 did, for the
// migration tests. Never edit it: it is what real browsers hold.
import type { LoyaltyCard } from './types'

/**
 * Timestamp of the latest activity on a card: opened, created or edited
 */
function lastActivity(card: LoyaltyCard): number {
  return Math.max(card.lastUsedAt ?? 0, card.updatedAt)
}

/**
 * Sort cards so the most recently used come first
 */
export function sortByRecentUse(cards: LoyaltyCard[]): LoyaltyCard[] {
  return [...cards].sort((a, b) => lastActivity(b) - lastActivity(a))
}
