import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser'
import { BarcodeFormat as ZXingBarcodeFormat, type Result } from '@zxing/library'
import type { BarcodeFormat } from '../types'

export class BarcodeScanner {
  private reader: BrowserMultiFormatReader
  private videoElement: HTMLVideoElement | null = null
  private isScanning = false
  private controls: IScannerControls | null = null

  constructor() {
    this.reader = new BrowserMultiFormatReader()
  }

  async startScanning(
    videoElement: HTMLVideoElement,
    onResult: (result: Result) => void,
    onError: (error: Error) => void,
    deviceId?: string
  ): Promise<void> {
    this.videoElement = videoElement
    this.isScanning = true

    const callback = (result: Result | undefined, error: Error | undefined) => {
      if (this.isScanning && result) {
        onResult(result)
      }
      if (error) {
        const isExpectedError =
          error.name === 'NotFoundException' ||
          error.message?.includes('No MultiFormat Readers')

        if (!isExpectedError) {
          onError(error as Error)
        }
      }
    }

    try {
      if (deviceId) {
        this.controls = await this.reader.decodeFromVideoDevice(deviceId, videoElement, callback)
      } else {
        // No explicit device selected: use constraints so the browser picks the right camera.
        // On mobile this requests the back camera via facingMode; on desktop it uses the default.
        const isMobile = /iPad|iPhone|iPod|Android/i.test(navigator.userAgent)
        const constraints: MediaStreamConstraints = {
          video: isMobile ? { facingMode: { ideal: 'environment' } } : true,
        }
        this.controls = await this.reader.decodeFromConstraints(constraints, videoElement, callback)
      }
    } catch (error) {
      onError(error as Error)
    }
  }

  stopScanning(): void {
    this.isScanning = false
    if (this.controls) {
      this.controls.stop()
      this.controls = null
    }

    if (this.videoElement) {
      const stream = this.videoElement.srcObject as MediaStream
      if (stream) {
        stream.getTracks().forEach(track => track.stop())
      }
      this.videoElement.srcObject = null
    }
  }

  async getAvailableCameras(): Promise<MediaDeviceInfo[]> {
    const devices = await navigator.mediaDevices.enumerateDevices()
    return devices.filter(device => device.kind === 'videoinput')
  }
}

/** ZXing's `BarcodeFormat` (a numeric enum) to the app's format names */
const ZXING_FORMATS: ReadonlyMap<ZXingBarcodeFormat, BarcodeFormat> = new Map([
  [ZXingBarcodeFormat.QR_CODE, 'QR_CODE'],
  [ZXingBarcodeFormat.EAN_13, 'EAN_13'],
  [ZXingBarcodeFormat.EAN_8, 'EAN_8'],
  [ZXingBarcodeFormat.CODE_128, 'CODE_128'],
  [ZXingBarcodeFormat.CODE_39, 'CODE_39'],
  [ZXingBarcodeFormat.UPC_A, 'UPC_A'],
  [ZXingBarcodeFormat.UPC_E, 'UPC_E'],
  [ZXingBarcodeFormat.ITF, 'ITF'],
  [ZXingBarcodeFormat.CODABAR, 'CODABAR'],
  [ZXingBarcodeFormat.DATA_MATRIX, 'DATA_MATRIX'],
  [ZXingBarcodeFormat.AZTEC, 'AZTEC'],
  [ZXingBarcodeFormat.PDF_417, 'PDF_417'],
  [ZXingBarcodeFormat.CODE_93, 'CODE_93'],
])

/** The same formats by name (ZXing's enum names are the app's) */
const FORMAT_NAMES: ReadonlyMap<string, BarcodeFormat> = new Map(
  [...ZXING_FORMATS.values()].map(format => [format, format])
)

/**
 * The app's format for a barcode ZXing decoded: `result.getBarcodeFormat()` (the enum value) or a
 * format name. A format the app cannot render (MaxiCode, RSS…) falls back to QR_CODE, logged.
 */
export function mapZXingFormat(format: ZXingBarcodeFormat | string): BarcodeFormat {
  const mapped = typeof format === 'number' ? ZXING_FORMATS.get(format) : FORMAT_NAMES.get(format)
  if (mapped) return mapped
  const name = typeof format === 'number' ? (ZXingBarcodeFormat[format] ?? String(format)) : JSON.stringify(format)
  console.warn(`Unsupported barcode format ${name}: saved as QR_CODE`)
  return 'QR_CODE'
}
