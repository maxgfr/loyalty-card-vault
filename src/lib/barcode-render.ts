import type { BarcodeFormat } from '../types'

/** bwip-js symbology (`bcid`) for each barcode format the app stores */
export const BWIP_BCID: Readonly<Record<BarcodeFormat, string>> = {
  QR_CODE: 'qrcode',
  EAN_13: 'ean13',
  EAN_8: 'ean8',
  CODE_128: 'code128',
  CODE_39: 'code39',
  UPC_A: 'upca',
  UPC_E: 'upce',
  ITF: 'interleaved2of5',
  CODABAR: 'rationalizedCodabar',
  DATA_MATRIX: 'datamatrix',
  AZTEC: 'azteccode',
  PDF_417: 'pdf417',
  CODE_93: 'code93',
}

/** The bwip-js symbology for a stored format, `fallback` for a value outside the list */
export function bwipBcid(format: string, fallback: string): string {
  return Object.hasOwn(BWIP_BCID, format) ? BWIP_BCID[format as BarcodeFormat] : fallback
}
