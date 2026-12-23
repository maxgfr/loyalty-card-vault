import { useState, useEffect, useRef } from 'react'
import QRCode from 'qrcode'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import './ShareURLModal.css'

interface ShareURLModalProps {
  isOpen: boolean
  onClose: () => void
  url: string
  password: string
}

export function ShareURLModal({ isOpen, onClose, url, password }: ShareURLModalProps) {
  const [copiedUrl, setCopiedUrl] = useState(false)
  const [copiedPassword, setCopiedPassword] = useState(false)
  const [qrFailure, setQrFailure] = useState<'too-long' | 'drawing' | null>(null)
  const qrCanvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (isOpen && url && qrCanvasRef.current) {
      QRCode.toCanvas(qrCanvasRef.current, url, {
        width: 300,
        margin: 2,
        color: {
          dark: '#000000',
          light: '#FFFFFF',
        },
      }).then(
        () => setQrFailure(null),
        // A QR code holds about 2,300 characters: a link with many cards is longer
        (err) => {
          console.warn('No QR code for this link:', err)
          setQrFailure(/too big/.test(String(err)) ? 'too-long' : 'drawing')
        }
      )
    }
  }, [isOpen, url])

  const copyToClipboard = async (text: string, type: 'url' | 'password') => {
    try {
      await navigator.clipboard.writeText(text)
      if (type === 'url') {
        setCopiedUrl(true)
        setTimeout(() => setCopiedUrl(false), 2000)
      } else {
        setCopiedPassword(true)
        setTimeout(() => setCopiedPassword(false), 2000)
      }
    } catch {
      // Fallback for older browsers
      const textarea = document.createElement('textarea')
      textarea.value = text
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      try {
        if (!document.execCommand('copy')) throw new Error('Copy refused')
        if (type === 'url') {
          setCopiedUrl(true)
          setTimeout(() => setCopiedUrl(false), 2000)
        } else {
          setCopiedPassword(true)
          setTimeout(() => setCopiedPassword(false), 2000)
        }
      } catch {
        console.error('Failed to copy')
      }
      document.body.removeChild(textarea)
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Share Cards"
      footer={
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="share-url-modal">
        <div className="share-url-modal-info">
          <p className="share-url-modal-description">
            Share this URL and password with the recipient. They will need both to access the shared cards.
          </p>
        </div>

        <div className="share-url-modal-field">
          <span className="share-url-modal-label">Password</span>
          <div className="share-url-modal-password">
            <code className="share-url-modal-password-text">{password}</code>
            <Button
              variant="secondary"
              size="small"
              onClick={() => copyToClipboard(password, 'password')}
            >
              {copiedPassword ? '✓ Copied' : 'Copy'}
            </Button>
          </div>
          <p className="share-url-modal-hint">
            Share this password separately via a secure channel (message, email, etc.)
          </p>
        </div>

        <div className="share-url-modal-field">
          <span className="share-url-modal-label">Share URL</span>
          <div className="share-url-modal-url">
            <Input
              value={url}
              readOnly
              aria-label="Share URL"
              onFocus={(e) => e.target.select()}
              fullWidth
              className="share-url-modal-url-input"
            />
            <Button
              variant="secondary"
              size="small"
              onClick={() => copyToClipboard(url, 'url')}
            >
              {copiedUrl ? '✓ Copied' : 'Copy'}
            </Button>
          </div>
        </div>

        {qrFailure && (
          <p className="share-url-modal-description" role="status" data-testid="no-qr">
            {qrFailure === 'too-long'
              ? 'This link holds too many cards for a QR code. Send the link itself, or share fewer cards at a time.'
              : 'The QR code could not be drawn on this device. Send the link itself.'}
          </p>
        )}
        <div className="share-url-modal-qr" hidden={qrFailure !== null}>
          <span className="share-url-modal-label">QR Code</span>
          <div className="share-url-modal-qr-container">
            <canvas ref={qrCanvasRef} className="share-url-modal-qr-canvas" role="img" aria-label="QR code of the link" />
          </div>
          <p className="share-url-modal-qr-hint">
            💡 Scan this QR code to share the URL quickly
          </p>
        </div>
      </div>
    </Modal>
  )
}
