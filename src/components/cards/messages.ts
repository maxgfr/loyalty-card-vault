import type { CardEdit } from '../../types'

/** A card that could not be written (storage full or refused): the form stays as it is. */
export const SAVE_FAILED =
  'The card could not be saved on this device. What you typed is still here: free some space, then try again.'

/** The card is gone, but not what is in the form. */
export const CARD_DELETED =
  'This card was deleted in another tab or on another device. What you typed is still here: press Update Card to add it again, or Cancel to leave it deleted.'

const FIELD_NAMES: Array<[keyof CardEdit, string]> = [
  ['name', 'Card Name'],
  ['storeName', 'Store'],
  ['barcodeData', 'Barcode Data'],
  ['barcodeFormat', 'Barcode Format'],
  ['color', 'Card Color'],
  ['notes', 'Notes'],
  ['tags', 'Tags'],
]

/** The same fields were changed in another tab; `current` is what they are in the vault now. */
export function conflictMessage(current: CardEdit): string {
  const changed = FIELD_NAMES
    // The form names a card and its store at once
    .filter(([field]) => field in current && !(field === 'storeName' && 'name' in current))
    .map(([field, label]) => `${label}: “${[current[field] ?? ''].flat().join(', ')}”`)
  return `Not saved: this card was changed in another tab while you were editing it. It now has ${changed.join(', ')}. What you typed is still here: press Update Card again to replace that, or Cancel to keep it.`
}
