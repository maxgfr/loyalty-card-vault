import type { LoyaltyCard } from '../types'
import bwipjs from 'bwip-js'
import { bwipBcid } from './barcode-render'
import { getReadableTextColor } from './color'

/**
 * Export a loyalty card as a PNG image
 */
export async function exportCardAsImage(card: LoyaltyCard): Promise<void> {
  try {
    // Create a canvas for the card
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Failed to get canvas context')

    const padding = 40
    const cornerRadius = 20
    const barcodePadding = 20

    // Drawn first, at the largest size that fits a card of 800 by 500: the card grows for one that
    // does not (a long number, a dense QR code), since a barcode cut at the edge scans nowhere
    const barcodeCanvas = drawBarcode(card, 800 - 2 * (padding + barcodePadding), 230)
    const width = Math.max(800, (barcodeCanvas?.width ?? 0) + 2 * (padding + barcodePadding))
    const height = Math.max(500, (barcodeCanvas?.height ?? 0) + 270)

    canvas.width = width
    canvas.height = height

    // Draw card background with rounded corners
    ctx.fillStyle = card.color
    drawRoundedRect(ctx, 0, 0, width, height, cornerRadius)
    ctx.fill()

    // Add subtle gradient overlay
    const gradient = ctx.createLinearGradient(0, 0, 0, height)
    gradient.addColorStop(0, 'rgba(255, 255, 255, 0.1)')
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0.2)')
    ctx.fillStyle = gradient
    drawRoundedRect(ctx, 0, 0, width, height, cornerRadius)
    ctx.fill()

    // Draw card name
    const textColor = getReadableTextColor(card.color)
    ctx.fillStyle = textColor
    ctx.font = 'bold 36px system-ui, -apple-system, sans-serif'
    if (textColor === '#ffffff') {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.3)'
      ctx.shadowBlur = 4
      ctx.shadowOffsetY = 2
    }
    ctx.fillText(card.name, padding, padding + 36, width - padding * 2)
    ctx.shadowColor = 'transparent'
    ctx.shadowBlur = 0
    ctx.shadowOffsetY = 0

    // Draw store name if exists
    if (card.storeName) {
      ctx.font = '24px system-ui, -apple-system, sans-serif'
      ctx.fillStyle = textColor
      ctx.fillText(card.storeName, padding, padding + 72, width - padding * 2)
    }

    if (barcodeCanvas) {
      const barcodeX = (width - barcodeCanvas.width) / 2
      const barcodeY = height - barcodeCanvas.height - padding - barcodePadding

      // Draw white background for barcode
      ctx.fillStyle = '#FFFFFF'
      drawRoundedRect(
        ctx,
        barcodeX - barcodePadding,
        barcodeY - barcodePadding,
        barcodeCanvas.width + barcodePadding * 2,
        barcodeCanvas.height + barcodePadding * 2,
        10
      )
      ctx.fill()

      // Draw barcode
      ctx.drawImage(barcodeCanvas, barcodeX, barcodeY)
    } else {
      // If barcode generation fails, just show the text
      ctx.fillStyle = textColor
      ctx.font = '20px monospace'
      ctx.textAlign = 'center'
      ctx.fillText(card.barcodeData, width / 2, height - padding, width - padding * 2)
      ctx.textAlign = 'left'
    }

    // Draw notes if exists (small text under the name)
    if (card.notes) {
      ctx.font = '14px system-ui, -apple-system, sans-serif'
      ctx.fillStyle = textColor
      const maxWidth = width - padding * 2
      const lines = wrapText(ctx, card.notes, maxWidth)
      lines.slice(0, 2).forEach((line, i) => {
        ctx.fillText(line, padding, padding + 104 + i * 20, maxWidth)
      })
    }

    // Convert canvas to blob and download
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('Failed to create image')

    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.download = `${card.name.replace(/[^a-z0-9]/gi, '-').toLowerCase()}-card.png`
    link.href = url
    link.click()
    // Not at once: some browsers read the address after the click
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch (error) {
    throw new Error(`Failed to export card: ${error instanceof Error ? error.message : 'Unknown error'}`, { cause: error })
  }
}

/**
 * The card's barcode, at the largest scale that fits, never under two pixels a bar: finer, a scanner
 * no longer reads it from a screen. Null if it cannot be drawn.
 */
function drawBarcode(card: LoyaltyCard, maxWidth: number, maxHeight: number): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas')
  try {
    for (const scale of [3, 2]) {
      bwipjs.toCanvas(canvas, {
        bcid: bwipBcid(card.barcodeFormat, 'code128'),
        text: card.barcodeData,
        scale,
        height: 15,
        includetext: true,
        textxalign: 'center',
        backgroundcolor: 'ffffff',
      })
      if (canvas.width <= maxWidth && canvas.height <= maxHeight) break
    }
    return canvas
  } catch {
    return null
  }
}

/**
 * Draw a rounded rectangle
 */
function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
) {
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.lineTo(x + width - radius, y)
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius)
  ctx.lineTo(x + width, y + height - radius)
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height)
  ctx.lineTo(x + radius, y + height)
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius)
  ctx.lineTo(x, y + radius)
  ctx.quadraticCurveTo(x, y, x + radius, y)
  ctx.closePath()
}

/**
 * Wrap text to fit within a maximum width
 */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(' ')
  const lines: string[] = []
  let currentLine = words[0]

  for (let i = 1; i < words.length; i++) {
    const word = words[i]
    const width = ctx.measureText(currentLine + ' ' + word).width
    if (width < maxWidth) {
      currentLine += ' ' + word
    } else {
      lines.push(currentLine)
      currentLine = word
    }
  }
  lines.push(currentLine)
  return lines
}
