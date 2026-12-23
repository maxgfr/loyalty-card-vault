import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { BarcodeFormat as ZXingFormat, Result } from '@zxing/library'
import type { BarcodeFormat } from '../types'
import * as scanner from '../lib/scanner'
import { useScanner } from './useScanner'

// The decoded result the mocked camera scanner hands to the hook
let nextResult: Result | null = null

vi.mock('../lib/scanner', async importOriginal => {
  const actual = await importOriginal<typeof import('../lib/scanner')>()
  class FakeScanner {
    async startScanning(_video: HTMLVideoElement, onResult: (result: Result) => void) {
      if (nextResult) onResult(nextResult)
    }
    stopScanning() {}
  }
  return { ...actual, BarcodeScanner: FakeScanner }
})

const scans: Array<[ZXingFormat, string, BarcodeFormat]> = [
  [ZXingFormat.QR_CODE, 'https://example.com/member/42', 'QR_CODE'],
  [ZXingFormat.EAN_13, '5901234123457', 'EAN_13'],
  [ZXingFormat.EAN_8, '96385074', 'EAN_8'],
  [ZXingFormat.CODE_128, 'MEMBER-12345', 'CODE_128'],
  [ZXingFormat.CODE_39, 'ABC-123', 'CODE_39'],
  [ZXingFormat.UPC_A, '036000291452', 'UPC_A'],
  [ZXingFormat.UPC_E, '01234565', 'UPC_E'],
  [ZXingFormat.ITF, '12345678', 'ITF'],
  [ZXingFormat.CODABAR, 'A12345B', 'CODABAR'],
  [ZXingFormat.DATA_MATRIX, 'MEMBER 12345', 'DATA_MATRIX'],
  [ZXingFormat.AZTEC, 'MEMBER 12345', 'AZTEC'],
  [ZXingFormat.PDF_417, 'MEMBER 12345', 'PDF_417'],
  [ZXingFormat.CODE_93, 'ABC-123', 'CODE_93'],
]

async function scan(result: Result) {
  nextResult = result
  const { result: hook } = renderHook(() => useScanner())
  await act(async () => {
    await hook.current.startScanning({ current: document.createElement('video') })
  })
  await waitFor(() => expect(hook.current.lastResult).not.toBeNull())
  return hook.current.lastResult
}

describe('useScanner', () => {
  beforeEach(() => {
    const track = { stop: vi.fn() }
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [track] }),
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
    })
  })

  afterEach(() => {
    nextResult = null
    vi.restoreAllMocks()
  })

  it.each(scans.map(([zxing, text, format]) => [ZXingFormat[zxing], zxing, text, format] as const))(
    'keeps the format of a scanned %s barcode',
    async (_name, zxingFormat, text, expected) => {
      const lastResult = await scan(new Result(text, new Uint8Array(0), 0, [], zxingFormat, Date.now()))
      expect(lastResult).toMatchObject({ text, format: expected })
    }
  )

  it('saves a format the app cannot render as a QR code, and logs it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const lastResult = await scan(new Result('0100012345678905', new Uint8Array(0), 0, [], ZXingFormat.RSS_14, Date.now()))
    expect(lastResult).toMatchObject({ text: '0100012345678905', format: 'QR_CODE' })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('RSS_14'))
  })

  it('the camera does not come on when the page was left while it was asked for', async () => {
    const start = vi.spyOn(scanner.BarcodeScanner.prototype, 'startScanning')
    let allow: (stream: unknown) => void = () => {}
    vi.mocked(navigator.mediaDevices.getUserMedia).mockReturnValue(new Promise(resolve => (allow = resolve as never)))
    const { result: hook, unmount } = renderHook(() => useScanner())
    let started: Promise<void> | undefined
    act(() => {
      started = hook.current.startScanning({ current: document.createElement('video') })
    })
    unmount()
    allow({ getTracks: () => [{ stop: vi.fn() }] })
    await started
    expect(start).not.toHaveBeenCalled()
  })

  it.each([
    ['NotAllowedError', 'Camera permission denied'],
    ['NotFoundError', 'No camera was found on this device'],
    ['NotReadableError', 'The camera is in use by another app or tab'],
  ])('says why the camera does not open (%s)', async (name, message) => {
    vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValue(new DOMException('', name))
    const { result: hook } = renderHook(() => useScanner())
    await act(async () => {
      await hook.current.requestPermission()
    })
    expect(hook.current.error).toBe(message)
  })
})
