import { beforeEach, describe, expect, it } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useHashRouter } from './useHashRouter'

describe('useHashRouter', () => {
  beforeEach(() => {
    window.location.hash = ''
  })

  // A backup may hold cards with any id, not only the ones this app makes
  it.each(['shop/2', 'shop?2', 'shop#2', '50%', 'a%2Fb', 'café 1', '/shop/', '8f14e45f-ceea-467f-a5d2-1f1b2c3d4e5f'])(
    'the card %s is the one its address opens, now and after a reload',
    async cardId => {
      const { result } = renderHook(() => useHashRouter())
      for (const page of ['card', 'edit'] as const) {
        act(() => result.current.navigate({ page, cardId }))
        await waitFor(() => expect(result.current.route).toEqual({ page, cardId }))
        const reloaded = renderHook(() => useHashRouter())
        expect(reloaded.result.current.route).toEqual({ page, cardId })
      }
    }
  )

  it('an address of an earlier version, with the id as it is, opens the same card', () => {
    for (const cardId of ['8f14e45f-ceea-467f-a5d2-1f1b2c3d4e5f', 'shop/2', '50%']) {
      window.location.hash = `#/card/${cardId}`
      expect(renderHook(() => useHashRouter()).result.current.route).toEqual({ page: 'card', cardId })
    }
  })

  it('the barcode of an address of an earlier version is read, and leaves the address and the history', async () => {
    const add = { page: 'add', barcodeData: '4006381333931', barcodeFormat: 'EAN_13' }
    window.location.hash = '#/add?barcodeData=4006381333931&barcodeFormat=EAN_13'
    const { result } = renderHook(() => useHashRouter())
    expect(result.current.route).toEqual(add)
    expect(window.location.hash).toBe('#/add')

    act(() => result.current.navigate({ page: 'home' }))
    await waitFor(() => expect(result.current.route).toEqual({ page: 'home' }))
    // Gone back to one, from before the update
    window.location.hash = '#/add?barcodeData=4006381333931&barcodeFormat=EAN_13'
    await waitFor(() => expect(result.current.route).toEqual(add))
    expect(window.location.hash).toBe('#/add')
  })
})
