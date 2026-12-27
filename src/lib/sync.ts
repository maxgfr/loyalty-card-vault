/**
 * The cards on a storage that belongs to the user (a private repository, S3, WebDAV, a folder), with localkeep, which
 * encrypts them end to end under a key of its own (the setup code). Every device keeps its own vault, with its own
 * password and passkey: neither goes there, nor the settings. What localkeep stores on this device is sealed under a
 * key that the vault keeps (`getSyncKey`), so it exists only while the vault is open.
 */
import { createKeep, type Adapter, type Keep } from 'localkeep'
import type { LoyaltyCard } from '../types'
import {
  EDITED_TOGETHER,
  editedAt,
  getSyncKey,
  readCardsToSync,
  sameContents,
  sameField,
  writeSyncedCards,
} from './storage'

export { mountPanel } from 'localkeep/panel'

const CARDS = 'cards/'
const idOf = (key: string) => key.slice(CARDS.length)
const byId = (records: Map<string, unknown>) =>
  new Map([...records].map(([key, value]) => [idOf(key), value as LoyaltyCard]))

/** The cards here that do not open. The storage keeps the version it has: a damaged one is neither sent nor missing. */
let unreadable: ReadonlySet<string> = new Set()

/**
 * A card changed on two devices: what each one changed since `base`. Undefined when both changed the same field, or when
 * `base` is not known and they differ: the most recent then wins, and the other is set aside. A card that neither device
 * had is dated after both, the same on each: a backup of one of them must not pass for it.
 */
export function mergeCards(
  base: LoyaltyCard | undefined,
  mine: LoyaltyCard,
  theirs: LoyaltyCard
): LoyaltyCard | undefined {
  const [first, last] = editedAt(mine) > editedAt(theirs) ? [theirs, mine] : [mine, theirs]
  if (sameContents(mine, theirs)) return last
  const card: LoyaltyCard = { ...theirs, ...mine }
  const known = new Set<keyof LoyaltyCard>([...EDITED_TOGETHER.flat(), 'updatedAt'])
  const others = (Object.keys(card) as Array<keyof LoyaltyCard>).filter(field => !known.has(field))
  for (const fields of [...EDITED_TOGETHER, ...others.map(field => [field])]) {
    const differ = (a: LoyaltyCard, b: LoyaltyCard) => fields.some(field => !sameField(a[field], b[field]))
    let from = mine
    if (differ(mine, theirs)) {
      if (!base) return undefined
      if (!differ(mine, base)) from = theirs
      else if (differ(theirs, base)) return undefined
    }
    for (const field of fields) {
      if (field in from) Object.assign(card, { [field]: from[field] })
      // Never `undefined`: a sealed record drops it, and the card would pass for edited since
      else delete (card as Partial<LoyaltyCard>)[field]
    }
  }
  if (editedAt(last) > editedAt(first) && sameContents(card, last)) return last
  return { ...card, updatedAt: editedAt(last) + 1 }
}

/** Whether the user is putting a version back, which a sync that runs at the same time does not do. */
let isPuttingBack = () => false

export const adapter: Adapter = {
  app: 'loyalty-card-vault',
  schema: 1,
  // `writeSyncedCards` compares in the transaction that writes
  atomic: true,
  owns: key => key.startsWith(CARDS),
  skip: key => unreadable.has(idOf(key)),
  label: (_key, value) => (value as LoyaltyCard).name,
  date: (_key, value) => editedAt(value as LoyaltyCard),
  async read() {
    const kept = await readCardsToSync()
    unreadable = kept.unreadable
    return new Map([...kept.cards].map(([id, card]) => [CARDS + id, card]))
  },
  apply: ({ put, remove, expected, wrote }) =>
    writeSyncedCards(byId(put), remove.map(idOf), byId(expected), wrote, isPuttingBack()),
  merge: (_key, base, mine, theirs) =>
    mergeCards(base as LoyaltyCard | undefined, mine as LoyaltyCard, theirs as LoyaltyCard),
}

/** Erases what localkeep keeps here, without the vault's key: it need not be read. */
async function forgetAll(): Promise<void> {
  const made = createKeep({ adapter })
  await made.forget()
  await made.close()
}

function makeKeep(atRest: CryptoKey): Keep {
  const made = createKeep({ adapter, atRest, courier: `${import.meta.env.BASE_URL}localkeep.html` })
  const puttingBack = (run: (id: string) => Promise<void>) => async (id: string) => {
    isPuttingBack = () => !made.state.syncing
    try {
      await run(id)
    } finally {
      isPuttingBack = () => false
    }
  }
  made.restoreCopy = puttingBack(made.restoreCopy)
  made.restoreAside = puttingBack(made.restoreAside)
  return made
}

let current: Promise<Keep> | undefined

/** One per page, while the vault is open. @throws VaultLockedError */
export function getKeep(): Promise<Keep> {
  current ??= getSyncKey(forgetAll).then(
    makeKeep,
    error => {
      current = undefined
      throw error
    }
  )
  return current
}

/** Whether the cards are sent without being asked to. Until its settings are read, the keep says that they are not. */
export async function isAutomatic(): Promise<boolean> {
  const made = await getKeep()
  if (!made.state.ready) {
    await new Promise<void>(resolve => {
      const leave = made.subscribe(({ ready }) => {
        if (!ready) return
        leave()
        resolve()
      })
    })
  }
  return made.state.auto
}

export async function closeKeep(): Promise<void> {
  const closing = current
  current = undefined
  // Made while the vault was being locked, it is closed all the same
  await (await closing?.catch(() => undefined))?.close()
}

/** What `sync-switch.ts` needs of it, whether the vault is open or not. */
export const keep = {
  // Made when it was not: another tab may have set sync up since. Refused while the vault is locked
  changed: () => void getKeep().then(made => made.changed()).catch(() => {}),
  async forget() {
    // First: it stops what runs, here and in every tab, where closing waits for a setup to end
    await forgetAll()
    await closeKeep()
  },
}
