import { useEffect, useRef } from 'react'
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
    } catch (error) {
      console.error('Failed to generate barcode:', error)
    }
  }, [data, format, scale])

  return (
    <div className="barcode-container">
      <canvas ref={canvasRef} className="barcode-canvas" />
    </div>
  )
}
