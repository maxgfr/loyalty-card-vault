import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { AWAKE_MS, useScreenAwake } from './useScreenAwake'

describe('useScreenAwake', () => {
  let held = 0
  let request: ReturnType<typeof vi.fn>
  let visibility: DocumentVisibilityState = 'visible'

  const show = async (state: DocumentVisibilityState) => {
    visibility = state
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
  }

  beforeEach(() => {
    vi.useFakeTimers()
    held = 0
    visibility = 'visible'
    request = vi.fn(async () => {
      held += 1
      return { release: vi.fn(async () => void (held -= 1)) }
    })
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    Reflect.deleteProperty(navigator, 'wakeLock')
  })

  const start = async (active = true) => {
    const hook = renderHook(({ on }) => useScreenAwake(on), { initialProps: { on: active } })
    await act(async () => {})
    return hook
  }

  it('keeps the screen on while the barcode is shown, and lets go when it is not', async () => {
    const hook = await start()
    expect(held).toBe(1)
    hook.rerender({ on: false })
    expect(held).toBe(0)
    hook.rerender({ on: true })
    await act(async () => {})
    expect(held).toBe(1)
    hook.unmount()
    expect(held).toBe(0)
  })

  it('asks for nothing while another side is shown', async () => {
    await start(false)
    expect(request).not.toHaveBeenCalled()
  })

  it('lets a forgotten phone go dark', async () => {
    await start()
    await act(async () => void vi.advanceTimersByTime(AWAKE_MS))
    expect(held).toBe(0)
  })

  it('takes a new lock when the page is shown again', async () => {
    await start()
    await show('hidden')
    expect(held).toBe(0)
    await show('visible')
    expect(held).toBe(1)
  })

  it('gives back a lock that arrives after the card was closed', async () => {
    let answer: (lock: unknown) => void = () => {}
    request.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const hook = await start()
    hook.unmount()
    const release = vi.fn(async () => {})
    await act(async () => answer({ release }))
    expect(release).toHaveBeenCalledOnce()
  })

  it('goes on without support, or when the browser refuses', async () => {
    request.mockRejectedValueOnce(new DOMException('Low battery', 'NotAllowedError'))
    await start()
    Reflect.deleteProperty(navigator, 'wakeLock')
    await start()
    expect(held).toBe(0)
  })
})
