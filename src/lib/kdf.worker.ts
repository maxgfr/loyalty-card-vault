import { passwordDeriveKey } from 'pqbox'
import { ARGON2 } from './crypto-format'

/** A password and its salt; the costs are those of the format version (`ARGON2`). */
export interface KdfRequest {
  password: string
  salt: Uint8Array
}

export type KdfResponse = { key: Uint8Array } | { error: string }

/** Argon2id (pqbox) off the main thread: about a second of work and 64 MiB of memory. */
self.onmessage = (event: MessageEvent<KdfRequest>) => {
  const { password, salt } = event.data
  let response: KdfResponse
  try {
    response = { key: passwordDeriveKey(password, salt, ARGON2) }
  } catch (error) {
    response = { error: error instanceof Error ? error.message : String(error) }
  }
  self.postMessage(response)
  // postMessage sent a copy: this one is no longer needed
  if ('key' in response) response.key.fill(0)
}
