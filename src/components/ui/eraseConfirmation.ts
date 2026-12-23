/** The word typed to confirm an erase: no tap alone deletes a vault. */
export const ERASE_WORD = 'ERASE'

/** A page is not told whether a download was saved, refused or cancelled: only a person can check. */
export const CHECK_THE_FILE =
  'The app cannot see whether the file was saved: check that you have it before you rely on it.'

/** Whether `typed` confirms the erase (case and surrounding spaces do not matter). */
export function isEraseConfirmed(typed: string): boolean {
  return typed.trim().toUpperCase() === ERASE_WORD
}
