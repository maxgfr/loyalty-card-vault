import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FORMER_HOST, openFormerAddress, PasskeyCancelledError, placeOfPasskey, PopupBlockedError } from './passkey'

const FORMER = 'https://maxgfr.github.io'
const salt = new Uint8Array(32).buffer
const prf = () => new Uint8Array(32).fill(7).buffer

describe('the window of the former address', () => {
  const page = { closed: false, close: vi.fn(), postMessage: vi.fn() }
  const receive = (data: unknown, origin = FORMER, source: unknown = page) => {
    const event = new MessageEvent('message', { data, origin })
    Object.defineProperty(event, 'source', { value: source })
    window.dispatchEvent(event)
  }
  /** Whether `answer` is settled yet */
  const settled = (answer: Promise<unknown>) =>
    Promise.race([answer.then(() => true, () => true), vi.advanceTimersByTimeAsync(1000).then(() => false)])

  beforeEach(() => {
    vi.useFakeTimers()
    page.closed = false
    page.postMessage.mockClear()
    vi.spyOn(window, 'open').mockReturnValue(page as unknown as Window)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('is told which passkey to ask for, at that address only, until it answers', async () => {
    const { ask } = openFormerAddress()
    expect(window.open).toHaveBeenCalledWith(`${FORMER}/move/passkey.html`, expect.anything(), expect.anything())
    const answer = ask('AQID', salt)
    expect(await settled(answer)).toBe(false)
    expect(page.postMessage).toHaveBeenCalledWith({ credentialId: expect.any(ArrayBuffer), prfSalt: salt }, FORMER)
    const asked = page.postMessage.mock.calls.length
    receive({ prfOutput: prf() })
    expect(await answer).toEqual(prf())
    await vi.advanceTimersByTimeAsync(1000)
    expect(page.postMessage).toHaveBeenCalledTimes(asked)
  })

  it('is the only one listened to', async () => {
    const answer = openFormerAddress().ask('AQID', salt)
    receive({ prfOutput: prf() }, 'https://example.com')
    receive({ prfOutput: prf() }, FORMER, window)
    receive({ prfOutput: new ArrayBuffer(8) })
    receive('nothing')
    expect(await settled(answer)).toBe(false)
    receive({ prfOutput: prf() })
    expect(await answer).toEqual(prf())
  })

  it('closed before it answers: as a prompt that was dismissed', async () => {
    const answer = openFormerAddress().ask('AQID', salt)
    const refused = expect(answer).rejects.toBeInstanceOf(PasskeyCancelledError)
    page.closed = true
    await vi.advanceTimersByTimeAsync(1000)
    await refused
  })

  it('says so when the browser blocks it', () => {
    vi.mocked(window.open).mockReturnValue(null)
    expect(() => openFormerAddress()).toThrow(PopupBlockedError)
  })
})

describe('where a passkey was made', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('can only be the former address on the domain of the app', () => {
    vi.stubGlobal('location', { hostname: 'loyalty-card-vault.maxgfr.fr' })
    expect(placeOfPasskey(undefined)).toBe('unknown')
    expect(placeOfPasskey(FORMER_HOST)).toBe('former')
    expect(placeOfPasskey('loyalty-card-vault.maxgfr.fr')).toBe('here')
    for (const hostname of [FORMER_HOST, 'cards.example.org', 'localhost']) {
      vi.stubGlobal('location', { hostname })
      expect(placeOfPasskey(undefined)).toBe('here')
    }
  })
})
