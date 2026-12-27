import { useEffect, useRef, useState } from 'react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { Modal } from '../ui/Modal'
import { SyncPanel } from '../sync/SyncPanel'
import {
  createVault,
  createVaultWithPasskey,
  createVaultWithoutLock,
  enablePasskeyUnlock,
  restoreEncryptedCopy,
} from '../../lib/storage'
import { isPasskeyAvailable, PasskeyCancelledError, PasskeyUnsupportedError } from '../../lib/passkey'
import { passkeyErrorMessage } from './passkeyMessages'
import { passwordSchema } from '../../lib/validation'
import './SetupPage.css'

interface SetupPageProps {
  /** Cards an earlier version kept unencrypted: sealed when the vault is created. */
  plainCardCount: number
  /** The app was opened with a share link: its cards open once the vault exists. */
  fromShareLink?: boolean
  onComplete: () => void
  /** An encrypted copy of a vault was put back: it is locked, and opens as it did. */
  onRestored: () => void
}

/**
 * First launch. With a platform authenticator, the vault is created with a passkey and no password
 * by default (a password stays possible); otherwise with a password. Or without a lock at all.
 */
export function SetupPage({ plainCardCount, fromShareLink = false, onComplete, onRestored }: SetupPageProps) {
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [isCreating, setIsCreating] = useState(false)
  // null until known
  const [canUsePasskey, setCanUsePasskey] = useState<boolean | null>(null)
  const [usePassword, setUsePassword] = useState(false)
  // Created with a password: offer biometric unlock before going on, when this device can.
  const [offerPasskey, setOfferPasskey] = useState(false)
  const [isEnablingPasskey, setIsEnablingPasskey] = useState(false)
  const [showNoLock, setShowNoLock] = useState(false)
  // The cards are on the user's own storage: it is connected once the vault exists, which keeps its settings
  const [hasStorage, setHasStorage] = useState(false)
  const [offerStorage, setOfferStorage] = useState(false)
  const [isConnected, setIsConnected] = useState(false)
  const copyInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let active = true
    isPasskeyAvailable().then(available => {
      if (active) setCanUsePasskey(available)
    })
    return () => {
      active = false
    }
  }, [])

  const finish = () => {
    setPassword('')
    setConfirmPassword('')
    if (hasStorage) setOfferStorage(true)
    else onComplete()
  }

  const creationError = () =>
    plainCardCount > 0
      ? 'Could not encrypt your cards. Nothing was changed: your cards are still here. Please try again.'
      : 'Could not create the vault. Please try again.'

  const handleCreateWithPasskey = async () => {
    setError('')
    setIsCreating(true)
    try {
      await createVaultWithPasskey()
      finish()
    } catch (err) {
      // A dismissed prompt creates nothing and says nothing
      const fromPasskey = err instanceof PasskeyCancelledError || err instanceof PasskeyUnsupportedError
      setError(fromPasskey ? (passkeyErrorMessage(err) ?? '') : creationError())
    } finally {
      setIsCreating(false)
    }
  }

  const handleCreateWithoutLock = async () => {
    setError('')
    setIsCreating(true)
    try {
      await createVaultWithoutLock()
      setShowNoLock(false)
      finish()
    } catch {
      setShowNoLock(false)
      setError(creationError())
    } finally {
      setIsCreating(false)
    }
  }

  const noLockButton = (
    <Button
      type="button"
      variant="ghost"
      fullWidth
      disabled={isCreating}
      onClick={() => setShowNoLock(true)}
      data-testid="setup-without-lock"
    >
      Continue Without a Lock
    </Button>
  )

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError('')
    setIsCreating(true)
    try {
      await restoreEncryptedCopy(await file.text())
      onRestored()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not restore the encrypted copy.')
    } finally {
      setIsCreating(false)
    }
  }

  // A vault erased after saving an encrypted copy of it: put back as it was, locked
  const restoreButton = (
    <>
      <Button
        type="button"
        variant="ghost"
        fullWidth
        disabled={isCreating}
        onClick={() => copyInputRef.current?.click()}
        data-testid="setup-restore-copy"
      >
        Restore an Encrypted Copy
      </Button>
      <input
        ref={copyInputRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={handleRestoreFile}
        data-testid="setup-restore-copy-file"
      />
    </>
  )

  const noLockModal = (
    <Modal
      isOpen={showNoLock}
      onClose={() => setShowNoLock(false)}
      title="Continue Without a Lock?"
      footer={
        <>
          <Button variant="secondary" onClick={() => setShowNoLock(false)} disabled={isCreating}>
            Cancel
          </Button>
          <Button variant="danger" onClick={handleCreateWithoutLock} loading={isCreating}>
            No Lock
          </Button>
        </>
      }
    >
      <p>
        The app will open straight away on this device, with no password and no biometrics. Your cards are
        still encrypted, but the key is kept on this device.
      </p>
      <p>
        Anyone who can use this device could then read your cards. You can add a password or Touch ID /
        Face ID later in Settings.
      </p>
    </Modal>
  )

  const handleEnablePasskey = async () => {
    setError('')
    setIsEnablingPasskey(true)
    try {
      await enablePasskeyUnlock(password)
      finish()
    } catch (err) {
      setError(passkeyErrorMessage(err) ?? '')
    } finally {
      setIsEnablingPasskey(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    const validation = passwordSchema.safeParse(password)
    if (!validation.success) {
      setError(validation.error.issues[0]?.message ?? 'Invalid password')
      return
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match')
      return
    }

    setIsCreating(true)
    try {
      await createVault(password)
    } catch {
      setError(creationError())
      setIsCreating(false)
      return
    }
    setIsCreating(false)
    if (canUsePasskey) {
      setOfferPasskey(true)
    } else {
      finish()
    }
  }

  const shareNote = fromShareLink && (
    <p className="setup-info-description" data-testid="setup-share">
      Someone shared loyalty cards with you. Choose how to protect them on this device, then enter the
      password you were given.
    </p>
  )

  const storageNote =
    plainCardCount === 0 &&
    (hasStorage ? (
      <p className="setup-info-description" role="status">
        <strong>Step 1 of 2.</strong> Choose how the app opens on this device: it does not have to be as on your other
        devices. Then connect your storage, and your cards come back.
      </p>
    ) : (
      <Button type="button" variant="secondary" fullWidth disabled={isCreating} onClick={() => setHasStorage(true)}>
        I Already Have Cards on My Storage
      </Button>
    ))

  const migrationNote = plainCardCount > 0 && (
    <p className="setup-info-description" data-testid="setup-migration">
      {plainCardCount === 1 ? 'Your card is' : `Your ${plainCardCount} cards are`} currently stored
      unencrypted. They will be encrypted once you choose how to unlock them.
    </p>
  )

  if (offerStorage) {
    return (
      <div className="setup-page">
        <div className="setup-content">
          <div className="setup-header">
            <h1 className="setup-title">Connect Your Storage</h1>
            <p className="setup-subtitle">
              Step 2 of 2. On another device, copy the setup code from Settings. Then open “I already set this up” here,
              and paste it.
            </p>
          </div>

          <Card className="setup-card">
            <div className="setup-form" data-testid="setup-storage">
              <SyncPanel onSynced={setIsConnected} />
              <Button variant={isConnected ? 'primary' : 'ghost'} fullWidth onClick={onComplete}>
                {isConnected ? 'See My Cards' : 'Do This Later in Settings'}
              </Button>
            </div>
          </Card>
        </div>
      </div>
    )
  }

  if (offerPasskey) {
    return (
      <div className="setup-page">
        <div className="setup-content">
          <div className="setup-header">
            <h1 className="setup-title">Unlock faster next time?</h1>
            <p className="setup-subtitle">Your cards are encrypted</p>
          </div>

          <Card className="setup-card">
            <div className="setup-form" data-testid="setup-passkey">
              <div className="setup-info">
                <h2 className="setup-info-title">👆 Biometric Unlock</h2>
                <p className="setup-info-description">
                  Open the app with Touch ID, Face ID or your fingerprint instead of typing your password.
                  Your cards stay encrypted, and your password still works. It also lets you choose a new
                  password if you forget it.
                </p>
                <p className="setup-info-note">You can change this at any time in Settings.</p>
              </div>

              {error && <p className="setup-error" role="alert">{error}</p>}

              <div className="setup-actions">
                <Button variant="primary" fullWidth loading={isEnablingPasskey} onClick={handleEnablePasskey}>
                  Use Biometrics
                </Button>
                <Button variant="ghost" fullWidth disabled={isEnablingPasskey} onClick={finish}>
                  Not Now
                </Button>
              </div>
            </div>
          </Card>
        </div>
      </div>
    )
  }

  if (canUsePasskey === null) {
    return (
      <div className="app-loading">
        <div className="spinner" />
      </div>
    )
  }

  if (canUsePasskey && !usePassword) {
    return (
      <div className="setup-page">
        <div className="setup-content">
          <div className="setup-header">
            <h1 className="setup-title">Welcome to Loyalty Card Vault</h1>
            <p className="setup-subtitle">Set up your secure card storage</p>
          </div>

          <Card className="setup-card">
            <div className="setup-form" data-testid="setup-choice">
              {storageNote}
              <div className="setup-info">
                {shareNote}
                <h2 className="setup-info-title">🔒 Secure Encryption</h2>
                <p className="setup-info-description">
                  Your loyalty cards are encrypted on this device with XChaCha20-Poly1305 (256-bit key).
                  Unlock them with Touch ID, Face ID or your fingerprint: no password to remember.
                </p>
                {migrationNote}
                <p className="setup-info-note">
                  Your cards open with this passkey only. Add a password in Settings as a fallback, and keep
                  an exported backup somewhere safe.
                </p>
              </div>

              {error && <p className="setup-error" role="alert">{error}</p>}

              <div className="setup-actions">
                <Button
                  variant="primary"
                  fullWidth
                  loading={isCreating}
                  onClick={handleCreateWithPasskey}
                  data-testid="setup-with-passkey"
                >
                  Use Touch ID / Face ID
                </Button>
                <Button
                  variant="ghost"
                  fullWidth
                  disabled={isCreating}
                  onClick={() => {
                    setError('')
                    setUsePassword(true)
                  }}
                >
                  Use a Password Instead
                </Button>
                {noLockButton}
                {restoreButton}
              </div>
            </div>
          </Card>
        </div>
        {noLockModal}
      </div>
    )
  }

  return (
    <div className="setup-page">
      <div className="setup-content">
        <div className="setup-header">
          <h1 className="setup-title">Welcome to Loyalty Card Vault</h1>
          <p className="setup-subtitle">
            {plainCardCount > 0 ? 'Protect your cards with a password' : 'Set up your secure card storage'}
          </p>
        </div>

        <Card className="setup-card">
          <form onSubmit={handleSubmit} className="setup-form" data-testid="setup-form">
            {storageNote}
            <div className="setup-info">
              {shareNote}
              <h2 className="setup-info-title">🔒 Secure Encryption</h2>
              <p className="setup-info-description">
                Your loyalty cards are encrypted on this device with XChaCha20-Poly1305, under a key derived
                from your password with Argon2id. Nobody can read them without it.
              </p>
              {plainCardCount > 0 && (
                <p className="setup-info-description" data-testid="setup-migration">
                  {plainCardCount === 1 ? 'Your card is' : `Your ${plainCardCount} cards are`} currently
                  stored unencrypted. Choose a password to encrypt {plainCardCount === 1 ? 'it' : 'them'}.
                </p>
              )}
              <p className="setup-info-note">
                <strong>There is no way to recover a forgotten password.</strong> Without it (or biometric
                unlock, to choose a new one), your cards are lost. Keep an exported backup somewhere safe.
              </p>
            </div>

            <div className="setup-password">
              <Input
                type="password"
                label="Create Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                fullWidth
                required
                autoFocus
              />
              <Input
                type="password"
                label="Confirm Password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                fullWidth
                required
              />
              <p className="setup-password-hint">
                Minimum 8 characters with at least one letter and one number
              </p>
            </div>

            {error && <p className="setup-error" role="alert">{error}</p>}

            <Button type="submit" variant="primary" fullWidth loading={isCreating}>
              {plainCardCount > 0 ? 'Encrypt My Cards' : 'Get Started'}
            </Button>
            {canUsePasskey && (
              <Button type="button" variant="ghost" fullWidth onClick={() => setUsePassword(false)}>
                Use Touch ID / Face ID Instead
              </Button>
            )}
            {noLockButton}
            {restoreButton}
          </form>
        </Card>
      </div>
      {noLockModal}
    </div>
  )
}
