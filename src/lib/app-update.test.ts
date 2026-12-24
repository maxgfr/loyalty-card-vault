import { afterEach, describe, expect, it, vi } from 'vitest'
import { updateApp } from './app-update'

/** The module as a page loads it, `controller` being the version that serves the page. */
async function pageServedBy(controller: object | null) {
  const serviceWorker = Object.assign(new EventTarget(), { controller })
  const reload = vi.fn()
  vi.resetModules()
  vi.stubGlobal('navigator', { serviceWorker })
  vi.stubGlobal('location', { reload })
  const { reloadIfReplaced } = await import('./app-update')
  return { reload, reloadIfReplaced, takeOver: () => serviceWorker.dispatchEvent(new Event('controllerchange')) }
}

describe('reloadIfReplaced', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reloads a page whose version was replaced since it was opened', async () => {
    const page = await pageServedBy({})
    expect(page.reloadIfReplaced()).toBe(false)
    page.takeOver()
    expect(page.reload).not.toHaveBeenCalled()
    expect(page.reloadIfReplaced()).toBe(true)
    expect(page.reload).toHaveBeenCalledTimes(1)
  })

  it('leaves the first visit alone: the service worker that comes then is of the same version', async () => {
    const page = await pageServedBy(null)
    page.takeOver()
    expect(page.reloadIfReplaced()).toBe(false)
    expect(page.reload).not.toHaveBeenCalled()
  })
})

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
