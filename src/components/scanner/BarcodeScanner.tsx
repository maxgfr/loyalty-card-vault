import { useRef, useEffect, useState } from 'react'
import { useScanner } from '../../hooks/useScanner'
import type { ScanResult } from '../../types'
import { Header } from '../layout/Header'
import { Button } from '../ui/Button'
import './BarcodeScanner.css'

interface BarcodeScannerProps {
  onScan: (result: ScanResult) => void
  onClose: () => void
}

export function BarcodeScanner({ onScan, onClose }: BarcodeScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const { isScanning, hasPermission, error, lastResult, cameras, selectedCamera, setSelectedCamera, startScanning, stopScanning, requestPermission, scanPhoto } = useScanner()
  // Stopped with the button: it does not start by itself until asked to
  const [isPaused, setIsPaused] = useState(false)

  useEffect(() => {
    if (lastResult) {
      onScan(lastResult)
    }
  }, [lastResult, onScan])

  useEffect(() => {
    return () => {
      stopScanning()
    }
  }, [stopScanning])

  // Auto-start scanning when permission is granted.
  // selectedCamera may be undefined on mobile (facingMode handles camera selection).
  useEffect(() => {
    if (hasPermission && !isScanning && !isPaused && !lastResult && videoRef.current) {
      startScanning(videoRef, selectedCamera)
    }
  }, [hasPermission, selectedCamera, isScanning, isPaused, lastResult, startScanning])

  const handleCameraChange = (newCameraId: string) => {
    if (isScanning) {
      stopScanning()
    }
    setSelectedCamera(newCameraId)
    // The useEffect above will automatically restart scanning with the new camera
  }

  const photoButton = (
    <label className="btn btn--secondary btn--medium scanner-photo">
      Scan a Photo Instead
      <input
        type="file"
        accept="image/*"
        className="visually-hidden"
        onChange={(e) => {
          const photo = e.target.files?.[0]
          e.target.value = ''
          if (photo) void scanPhoto(photo)
        }}
      />
    </label>
  )

  return (
    <div className="scanner">
      <Header title="Scan Barcode" onBack={onClose} />

      <div className="scanner-content">
        {hasPermission === null && (
          <div className="scanner-prompt">
            <p>Camera access is required to scan barcodes</p>
            <div className="scanner-choices">
              <Button onClick={requestPermission}>Grant Permission</Button>
              {photoButton}
            </div>
            {error && <p className="scanner-error-message" role="alert">{error}</p>}
          </div>
        )}

        {hasPermission === false && (
          <div className="scanner-error">
            <p role="alert">{error ?? 'Camera permission denied'}</p>
            {error === 'Camera permission denied' && (
              <p className="scanner-error-hint">
                Please enable camera access in your browser settings
              </p>
            )}
            <div className="scanner-choices">
              <Button onClick={requestPermission}>Try Again</Button>
              {photoButton}
            </div>
          </div>
        )}

        {hasPermission && (
          <div className="scanner-view">
            <video ref={videoRef} className="scanner-video" playsInline />
            {isPaused && (
              <div className="scanner-choices scanner-paused">
                <Button onClick={() => setIsPaused(false)}>Start the Camera</Button>
                {photoButton}
              </div>
            )}
            {isScanning && (
              <>
                <div className="scanner-overlay">
                  <div className="scanner-frame" />
                </div>
                {cameras.length > 1 && (
                  <div className="scanner-camera-overlay">
                    <select
                      value={selectedCamera || ''}
                      onChange={(e) => handleCameraChange(e.target.value)}
                      className="camera-select-overlay"
                      aria-label="Camera"
                    >
                      {cameras.map(camera => (
                        <option key={camera.deviceId} value={camera.deviceId}>
                          {camera.label || `Camera ${cameras.indexOf(camera) + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <Button
                  onClick={() => {
                    setIsPaused(true)
                    stopScanning()
                  }}
                  variant="danger"
                  className="scanner-stop"
                >
                  ⏹️ Stop
                </Button>
              </>
            )}
          </div>
        )}

        {hasPermission && error && <p className="scanner-error-message" role="alert">{error}</p>}
      </div>
    </div>
  )
}
