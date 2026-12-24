import {
  FORMER_HOST,
  PasskeyCancelledError,
  PasskeyElsewhereError,
  PasskeyUnsupportedError,
  PopupBlockedError,
} from '../../lib/passkey'
import { PasskeyMismatchError, WrongPasswordError } from '../../lib/storage'

export const FORMER_PASSKEY_IN_SETTINGS = `The passkey of this vault belongs to ${FORMER_HOST}, the former address of the app. Make one for this address first (Settings, Unlock).`

/** A failure that is none of those with a reason to give. */
export const PASSKEY_FAILED = 'Biometric unlock failed. Please try again, or use your password.'

/** What to tell the person when a passkey step fails; null when they dismissed the prompt. */
export function passkeyErrorMessage(error: unknown): string | null {
  if (error instanceof PasskeyCancelledError) return null
  if (error instanceof WrongPasswordError) return 'Wrong password'
  if (error instanceof PasskeyUnsupportedError) {
    return 'This browser cannot unlock with biometrics (it needs passkeys with the PRF extension: Safari or iOS 18+, Chrome 132+, Firefox 135+).'
  }
  if (error instanceof PasskeyElsewhereError) return FORMER_PASSKEY_IN_SETTINGS
  if (error instanceof PopupBlockedError) {
    return `The browser blocked the window of ${FORMER_HOST}. Allow it, then try again.`
  }
  if (error instanceof PasskeyMismatchError) {
    return 'This passkey no longer opens the vault. Use your password, then turn biometric unlock on again in Settings.'
  }
  return PASSKEY_FAILED
}
