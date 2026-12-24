/**
 * Fetches the latest version of the app: the service worker checks for a new one and, when there
 * is one, takes over; the page then reloads into it. IndexedDB (the vault) is never touched.
 */
export async function updateApp(): Promise<void> {
  if ('serviceWorker' in navigator) {
    const registration = await navigator.serviceWorker.getRegistration()
    if (registration) {
      const updated = await registration.update()
      const next = updated.installing ?? updated.waiting
      if (updated.waiting) {
        updated.waiting.postMessage({ type: 'SKIP_WAITING' })
      }
      if (next) await settled(next)
    }
  }
  window.location.reload()
}

/** A new version took over since this page was opened: the files it had not loaded yet are gone. */
let replaced = false
if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    replaced = true
  })
}

/** Whether a file of the app that cannot be fetched is one that the new version removed. */
export function wasReplaced(): boolean {
  return replaced
}

/**
 * To call when something failed: reloads a page whose version was replaced, since trying again
 * there fails every time (the encryption is only fetched when it is first used).
 * @returns whether the page is about to be reloaded
 */
export function reloadIfReplaced(): boolean {
  if (replaced) window.location.reload()
  return replaced
}

/** The files of the new version are in place, or could not all be fetched: until then a reload gives the old one. */
function settled(worker: ServiceWorker): Promise<void> {
  return new Promise(resolve => {
    const check = () => {
      if (worker.state !== 'activated' && worker.state !== 'redundant') return
      worker.removeEventListener('statechange', check)
      resolve()
    }
    worker.addEventListener('statechange', check)
    check()
  })
}
