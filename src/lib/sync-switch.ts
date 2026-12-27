/**
 * Whether the cards are also kept on the user's own storage (`sync.ts`, localkeep). Everything else about it is loaded
 * once it is set up, or when its panel is opened: with sync off, the app starts and works as if it did not exist.
 */
import { syncSwitch } from 'localkeep/switch'

let loading: Promise<typeof import('./sync')> | undefined

export const sync = syncSwitch('loyalty-card-vault', () => (loading = import('./sync')))

/** Stops syncing in this tab: the vault is locked. */
export async function closeSync(): Promise<void> {
  await loading?.then(({ closeKeep }) => closeKeep())
}
