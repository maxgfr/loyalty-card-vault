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
