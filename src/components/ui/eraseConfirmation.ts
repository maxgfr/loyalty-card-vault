/** The word typed to confirm an erase: no tap alone deletes a vault. */
export const ERASE_WORD = 'ERASE'

/** A page is not told whether a download was saved, refused or cancelled: only a person can check. */
export const CHECK_THE_FILE =
  'The app cannot see whether the file was saved: check that you have it before you rely on it.'

/** Records of the vault a backup leaves out. */
export function unreadableMessage(count: number): string {
  return count === 1
    ? '1 record of this vault cannot be read by this version: a backup leaves it out, and erasing deletes it for good.'
    : `${count} records of this vault cannot be read by this version: a backup leaves them out, and erasing deletes them for good.`
}

/** Records an encrypted copy leaves out. */
export function copySkippedMessage(count: number): string {
  return count === 1
    ? '1 record could not be put in the copy: erasing deletes it for good.'
    : `${count} records could not be put in the copy: erasing deletes them for good.`
}

/** Whether `typed` confirms the erase (case and surrounding spaces do not matter). */
export function isEraseConfirmed(typed: string): boolean {
  return typed.trim().toUpperCase() === ERASE_WORD
}
