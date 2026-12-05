/** The word typed to confirm an erase: no tap alone deletes a vault. */
export const ERASE_WORD = 'ERASE'

/** Whether `typed` confirms the erase (case and surrounding spaces do not matter). */
export function isEraseConfirmed(typed: string): boolean {
  return typed.trim().toUpperCase() === ERASE_WORD
}
