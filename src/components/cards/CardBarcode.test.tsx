import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import bwipjs, { type RenderOptions } from 'bwip-js'
import { BarcodeFormat as ZXingFormat, Result } from '@zxing/library'
import { CardBarcode } from './CardBarcode'
import { mapZXingFormat } from '../../lib/scanner'
import { BWIP_BCID } from '../../lib/barcode-render'
import { barcodeDataValidators } from '../../lib/validation'
import type { BarcodeFormat } from '../../types'

// Vitest loads bwip-js's node build, which has no toCanvas (jsdom has no canvas either): the
// component's call is recorded, and the real encoder (toSVG) checks that bwip-js draws it
const toCanvas = vi.hoisted(() => vi.fn())
vi.mock('bwip-js', async importOriginal => {
  const actual = await importOriginal<{ default: object }>()
  return { ...actual, default: { ...actual.default, toCanvas } }
})

// Every format the scanner maps, with data as ZXing decodes it from such a barcode
const scanned: Array<[ZXingFormat, string, BarcodeFormat, string]> = [
  [ZXingFormat.QR_CODE, 'https://example.com/member/42', 'QR_CODE', 'qrcode'],
  [ZXingFormat.EAN_13, '5901234123457', 'EAN_13', 'ean13'],
  [ZXingFormat.EAN_8, '96385074', 'EAN_8', 'ean8'],
  [ZXingFormat.CODE_128, 'MEMBER-12345', 'CODE_128', 'code128'],
  [ZXingFormat.CODE_39, 'ABC-123', 'CODE_39', 'code39'],
  [ZXingFormat.UPC_A, '036000291452', 'UPC_A', 'upca'],
  [ZXingFormat.UPC_E, '01234565', 'UPC_E', 'upce'],
  [ZXingFormat.ITF, '12345678', 'ITF', 'interleaved2of5'],
  // zxing-js keeps Codabar's start and stop characters, which bwip-js requires
  [ZXingFormat.CODABAR, 'A12345B', 'CODABAR', 'rationalizedCodabar'],
  [ZXingFormat.DATA_MATRIX, 'MEMBER 12345', 'DATA_MATRIX', 'datamatrix'],
  [ZXingFormat.AZTEC, 'MEMBER 12345', 'AZTEC', 'azteccode'],
  [ZXingFormat.PDF_417, 'MEMBER 12345', 'PDF_417', 'pdf417'],
  [ZXingFormat.CODE_93, 'ABC-123', 'CODE_93', 'code93'],
]

function renderedOptions(data: string, format: BarcodeFormat): RenderOptions {
  toCanvas.mockClear()
  render(<CardBarcode data={data} format={format} />)
  expect(toCanvas).toHaveBeenCalledTimes(1)
  return toCanvas.mock.calls[0][1] as RenderOptions
}

describe('CardBarcode', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('covers every format the app stores', () => {
    expect(scanned.map(([, , format]) => format).sort()).toEqual(Object.keys(BWIP_BCID).sort())
  })

  it.each(scanned.map(([zxing, ...rest]) => [ZXingFormat[zxing], zxing, ...rest] as const))(
    'renders a scanned %s barcode as that symbology',
    (_name, zxingFormat, data, format, bcid) => {
      const result = new Result(data, new Uint8Array(0), 0, [], zxingFormat, Date.now())
      const mapped = mapZXingFormat(result.getBarcodeFormat())
      expect(mapped).toBe(format)
      // A scanned card passes the card form's check for its format
      expect(barcodeDataValidators[mapped].safeParse(data).success).toBe(true)

      const options = renderedOptions(result.getText(), mapped)
      expect(options).toMatchObject({ bcid, text: data })
      // bwip-js draws it (toSVG runs the same encoder as toCanvas, without a canvas)
      expect(() => bwipjs.toSVG(options)).not.toThrow()
    }
  )

  it('leaves the digits of EAN and UPC in their own places, off the bars', () => {
    for (const [, data, format] of scanned) {
      const options = renderedOptions(data, format)
      expect(options.includetext).toBe(true)
      expect(options.textxalign, format).toBe(/^(EAN|UPC)/.test(format) ? undefined : 'center')
    }
  })

  it('draws a QR code for a format outside the list', () => {
    const options = renderedOptions('hello', 'MAXICODE' as BarcodeFormat)
    expect(options.bcid).toBe('qrcode')
  })

  it('says when the number cannot be drawn, instead of showing nothing', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    // The real encoder's refusal: the last digit is not the check digit of the others
    toCanvas.mockImplementationOnce((_canvas, options) => bwipjs.toSVG(options))
    render(<CardBarcode data="4006381333932" format="EAN_13" />)
    expect(screen.getByRole('alert')).toHaveTextContent(/cannot be drawn as EAN 13/)
  })

  it('does not blame the number when it is the drawing that is not available', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    toCanvas.mockImplementationOnce(() => {
      throw new TypeError('toCanvas is not a function')
    })
    render(<CardBarcode data="123456" format="QR_CODE" />)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(/Nothing is wrong with the card/)
  })
})
