import { afterEach, describe, expect, it, vi } from 'vitest'
import { updateApp } from './app-update'

/** A new service worker, whose files are still being fetched. */
class NewWorker extends EventTarget {
  state = 'installing'
  postMessage = vi.fn()
  become(state: string) {
    this.state = state
    this.dispatchEvent(new Event('statechange'))
  }
}

describe('updateApp', () => {
  const reload = vi.fn()

  /** What the browser says of the check: `installing` when there is a new version. */
  function site(installing: NewWorker | null) {
    const registration = { installing, waiting: null, update: () => Promise.resolve(registration) }
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: () => Promise.resolve(registration) } })
    vi.stubGlobal('location', { reload })
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    reload.mockReset()
  })

  const settled = () => new Promise(resolve => setTimeout(resolve, 0))

  it('reloads once the new version is in place, not into the one it replaces', async () => {
    const worker = new NewWorker()
    site(worker)
    const updating = updateApp()
    await settled()
    worker.become('installed')
    await settled()
    expect(reload).not.toHaveBeenCalled()
    worker.become('activated')
    await updating
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('reloads when the new version could not be fetched whole', async () => {
    const worker = new NewWorker()
    site(worker)
    const updating = updateApp()
    await settled()
    worker.become('redundant')
    await updating
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('reloads at once when there is no new version', async () => {
    site(null)
    await updateApp()
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
