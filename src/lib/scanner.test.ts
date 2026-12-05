import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest'
import { BarcodeFormat as ZXingFormat, Result } from '@zxing/library'
import { mapZXingFormat } from './scanner'
import type { BarcodeFormat } from '../types'

describe('scanner utilities', () => {
  let warn: MockInstance<typeof console.warn>

  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('mapZXingFormat with ZXing results', () => {
    // Result.getBarcodeFormat() is ZXing's numeric enum, not a name
    const supported: Array<[ZXingFormat, BarcodeFormat]> = [
      [ZXingFormat.QR_CODE, 'QR_CODE'],
      [ZXingFormat.EAN_13, 'EAN_13'],
      [ZXingFormat.EAN_8, 'EAN_8'],
      [ZXingFormat.CODE_128, 'CODE_128'],
      [ZXingFormat.CODE_39, 'CODE_39'],
      [ZXingFormat.UPC_A, 'UPC_A'],
      [ZXingFormat.UPC_E, 'UPC_E'],
      [ZXingFormat.ITF, 'ITF'],
      [ZXingFormat.CODABAR, 'CODABAR'],
      [ZXingFormat.DATA_MATRIX, 'DATA_MATRIX'],
      [ZXingFormat.AZTEC, 'AZTEC'],
      [ZXingFormat.PDF_417, 'PDF_417'],
      [ZXingFormat.CODE_93, 'CODE_93'],
    ]

    it('maps an EAN-13 scan to EAN_13', () => {
      const result = new Result('5901234123457', new Uint8Array(0), 0, [], ZXingFormat.EAN_13, Date.now())
      expect(mapZXingFormat(result.getBarcodeFormat())).toBe('EAN_13')
    })

    it.each(supported.map(([zxing, format]) => [ZXingFormat[zxing], zxing, format] as const))(
      'maps ZXing %s to its format',
      (_name, zxing, format) => {
        expect(mapZXingFormat(zxing)).toBe(format)
        expect(warn).not.toHaveBeenCalled()
      }
    )

    it.each([
      ZXingFormat.MAXICODE,
      ZXingFormat.RSS_14,
      ZXingFormat.RSS_EXPANDED,
      ZXingFormat.UPC_EAN_EXTENSION,
      ZXingFormat.MICRO_QR_CODE,
    ])('falls back to QR_CODE for ZXing format %i, logged', zxing => {
      expect(mapZXingFormat(zxing)).toBe('QR_CODE')
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(ZXingFormat[zxing]))
    })

    it('does not read the enum value as a name', () => {
      // The 1.14 bug: `getBarcodeFormat().toString()` gave "7" for EAN-13
      expect(mapZXingFormat(String(ZXingFormat.EAN_13))).toBe('QR_CODE')
    })
  })

  describe('mapZXingFormat with names', () => {
    it('should map QR_CODE format', () => {
      expect(mapZXingFormat('QR_CODE')).toBe('QR_CODE')
    })

    it('should map EAN_13 format', () => {
      expect(mapZXingFormat('EAN_13')).toBe('EAN_13')
    })

    it('should map EAN_8 format', () => {
      expect(mapZXingFormat('EAN_8')).toBe('EAN_8')
    })

    it('should map CODE_128 format', () => {
      expect(mapZXingFormat('CODE_128')).toBe('CODE_128')
    })

    it('should map CODE_39 format', () => {
      expect(mapZXingFormat('CODE_39')).toBe('CODE_39')
    })

    it('should map UPC_A format', () => {
      expect(mapZXingFormat('UPC_A')).toBe('UPC_A')
    })

    it('should map UPC_E format', () => {
      expect(mapZXingFormat('UPC_E')).toBe('UPC_E')
    })

    it('should map ITF format', () => {
      expect(mapZXingFormat('ITF')).toBe('ITF')
    })

    it('should map CODABAR format', () => {
      expect(mapZXingFormat('CODABAR')).toBe('CODABAR')
    })

    it('should map DATA_MATRIX format', () => {
      expect(mapZXingFormat('DATA_MATRIX')).toBe('DATA_MATRIX')
    })

    it('should map AZTEC, PDF_417 and CODE_93 formats', () => {
      expect(mapZXingFormat('AZTEC')).toBe('AZTEC')
      expect(mapZXingFormat('PDF_417')).toBe('PDF_417')
      expect(mapZXingFormat('CODE_93')).toBe('CODE_93')
    })

    it('should return QR_CODE for unknown formats, logged', () => {
      expect(mapZXingFormat('UNKNOWN_FORMAT')).toBe('QR_CODE')
      expect(mapZXingFormat('INVALID')).toBe('QR_CODE')
      expect(mapZXingFormat('')).toBe('QR_CODE')
      expect(warn).toHaveBeenCalledTimes(3)
    })

    it('should not read inherited object keys as formats', () => {
      expect(mapZXingFormat('toString')).toBe('QR_CODE')
      expect(mapZXingFormat('constructor')).toBe('QR_CODE')
    })

    it('should handle all supported ZXing format names', () => {
      const supportedFormats: Array<[string, BarcodeFormat]> = [
        ['QR_CODE', 'QR_CODE'],
        ['EAN_13', 'EAN_13'],
        ['EAN_8', 'EAN_8'],
        ['CODE_128', 'CODE_128'],
        ['CODE_39', 'CODE_39'],
        ['UPC_A', 'UPC_A'],
        ['UPC_E', 'UPC_E'],
        ['ITF', 'ITF'],
        ['CODABAR', 'CODABAR'],
        ['DATA_MATRIX', 'DATA_MATRIX'],
      ]

      supportedFormats.forEach(([zxingFormat, expectedFormat]) => {
        expect(mapZXingFormat(zxingFormat)).toBe(expectedFormat)
      })
    })

    it('should be case sensitive', () => {
      expect(mapZXingFormat('qr_code')).toBe('QR_CODE') // Falls back to default
      expect(mapZXingFormat('Qr_Code')).toBe('QR_CODE') // Falls back to default
    })
  })

  describe('barcode format coverage', () => {
    it('should support all common retail barcode formats', () => {
      const retailFormats = ['EAN_13', 'EAN_8', 'UPC_A', 'UPC_E']
      retailFormats.forEach(format => {
        const mapped = mapZXingFormat(format)
        expect(mapped).toBeTruthy()
        expect(mapped).not.toBe('QR_CODE') // Should not fall back
      })
    })

    it('should support industrial barcode formats', () => {
      const industrialFormats = ['CODE_128', 'CODE_39', 'ITF', 'CODABAR']
      industrialFormats.forEach(format => {
        const mapped = mapZXingFormat(format)
        expect(mapped).toBeTruthy()
        expect(mapped).not.toBe('QR_CODE') // Should not fall back
      })
    })

    it('should support 2D barcode formats', () => {
      const twoDFormats = ['QR_CODE', 'DATA_MATRIX']
      twoDFormats.forEach(format => {
        const mapped = mapZXingFormat(format)
        expect(mapped).toBeTruthy()
      })
    })
  })
})
