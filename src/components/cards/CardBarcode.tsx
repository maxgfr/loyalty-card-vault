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

export function CardBarcode({ data, format, scale = 3 }: CardBarcodeProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [failed, setFailed] = useState(false)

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
      setFailed(false)
    } catch (error) {
      console.error('Failed to generate barcode:', error)
      setFailed(true)
    }
  }, [data, format, scale])

  const name = format.replaceAll('_', ' ')
  return (
    <div className="barcode-container">
      {/* Kept when it could not be drawn, but not shown: it may hold the barcode of the number before */}
      <canvas
        ref={canvasRef}
        className={`barcode-canvas ${failed ? 'barcode-canvas--failed' : ''}`}
        role="img"
        aria-label={`${name} barcode`}
      />
      {failed && (
        <p className="barcode-failed" role="alert">
          This number cannot be drawn as {name}: its last digit or its characters do not fit. Check the number, or
          choose another format (CODE 128 takes any).
        </p>
      )}
    </div>
  )
}
