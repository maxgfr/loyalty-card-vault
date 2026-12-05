/**
 * Fetches the latest version of the app: the service worker checks for a new one and, when there
 * is one, takes over; the page then reloads into it. IndexedDB (the vault) is never touched.
 */
export async function updateApp(): Promise<void> {
  if ('serviceWorker' in navigator) {
    const registration = await navigator.serviceWorker.getRegistration()
    if (registration) {
      const updated = await registration.update()
      if (updated.waiting) {
        updated.waiting.postMessage({ type: 'SKIP_WAITING' })
      }
    }
  }
  window.location.reload()
}
