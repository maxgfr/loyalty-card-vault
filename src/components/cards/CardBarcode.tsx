import { useEffect, useRef, useState } from 'react'
import bwipjs from 'bwip-js'
import type { BarcodeFormat } from '../../types'
import { bwipBcid } from '../../lib/barcode-render'
import './CardBarcode.css'

interface CardBarcodeProps {
  data: string
  format: BarcodeFormat
  scale?: number
}

/** bwip-js names its encoder's refusals (`bwipp.ean13badCheckDigit#...`): any other error is not the number's fault */
function isRefusal(error: unknown): boolean {
  return /\bbwipp\./.test(error instanceof Error ? error.message : String(error))
}

export function CardBarcode({ data, format, scale = 3 }: CardBarcodeProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [failure, setFailure] = useState<'number' | 'drawing' | null>(null)

  useEffect(() => {
    if (!canvasRef.current || !data) return

    try {
      bwipjs.toCanvas(canvasRef.current, {
        bcid: bwipBcid(format, 'qrcode'),
        text: data,
        scale,
        height: 15,
        includetext: true,
        textxalign: 'center',
      })
      setFailure(null)
    } catch (error) {
      console.error('Failed to generate barcode:', error)
      setFailure(isRefusal(error) ? 'number' : 'drawing')
    }
  }, [data, format, scale])

  const name = format.replaceAll('_', ' ')
  return (
    <div className="barcode-container">
      {/* Kept when it could not be drawn, but not shown: it may hold the barcode of the number before */}
      <canvas
        ref={canvasRef}
        className={`barcode-canvas ${failure ? 'barcode-canvas--failed' : ''}`}
        role="img"
        aria-label={`${name} barcode`}
      />
      {failure === 'number' && (
        <p className="barcode-failed" role="alert">
          This number cannot be drawn as {name}: its last digit or its characters do not fit. Check the number, or
          choose another format (CODE 128 takes any).
        </p>
      )}
      {failure === 'drawing' && (
        <p className="barcode-failed" role="status">
          The barcode could not be drawn on this device. Nothing is wrong with the card: its number is kept.
        </p>
      )}
    </div>
  )
}
