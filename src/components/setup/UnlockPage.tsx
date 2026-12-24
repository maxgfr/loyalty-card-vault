import { useCallback, useEffect, useRef, useState } from 'react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { Modal } from '../ui/Modal'
import { EraseConfirm } from '../ui/EraseConfirm'
import { CHECK_THE_FILE, copySkippedMessage, isEraseConfirmed } from '../ui/eraseConfirmation'
import {
  clearAllData,
  enablePasskeyUnlock,
  exportEncryptedCopy,
  getPasskeyPlace,
  hasPasskeyUnlock,
  hasPassword,
  isVaultFormatSupported,
  setVaultPassword,
  unlockVault,
  unlockWithPasskey,
  UnsupportedVaultError,
  WrongPasswordError,
} from '../../lib/storage'
import { downloadBackup } from '../../lib/backup'
import { FORMER_HOST, isPasskeyAvailable, openFormerAddress, type PasskeyPlace } from '../../lib/passkey'
import { reloadIfReplaced, updateApp } from '../../lib/app-update'
import { forgetSiteKeys } from '../../lib/site-reset'
import { passwordSchema } from '../../lib/validation'
import { PASSKEY_FAILED, passkeyErrorMessage } from './passkeyMessages'
import './SetupPage.css'

/** To call in the click itself: the window of the former address is blocked otherwise. */
async function unlockAt(place: 'here' | 'former'): Promise<void> {
  if (place === 'here') return unlockWithPasskey()
  const address = openFormerAddress()
  try {
    await unlockWithPasskey(address.ask)
  } finally {
    address.close()
  }
}

interface UnlockPageProps {
  onUnlock: () => void
  /** Show the passkey prompt on arrival (not right after "Lock Now"). */
  promptPasskey?: boolean
  /** The vault was erased (forgotten password): set up a new one. */
  onErased: () => void
}

export function UnlockPage({ onUnlock, onErased, promptPasskey = true }: UnlockPageProps) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [isUnlocking, setIsUnlocking] = useState(false)
  const [showForgot, setShowForgot] = useState(false)
  const [isErasing, setIsErasing] = useState(false)
  const [eraseConfirmation, setEraseConfirmation] = useState('')
  const [fileChecked, setFileChecked] = useState(false)
  /** Its download was started: whether the file was saved is not known here */
  const [copyStarted, setCopyStarted] = useState(false)
  /** Records the encrypted copy could not hold (an erase deletes them for good) */
  const [copySkipped, setCopySkipped] = useState(0)
  const [isUpdating, setIsUpdating] = useState(false)
  /** How this vault opens; null until read */
  const [methods, setMethods] = useState<{ passkey: boolean; password: boolean } | null>(null)
  /** A vault written by a newer version: nothing to unlock or erase here, the app needs updating */
  const [unsupported, setUnsupported] = useState(false)
  const [isPasskeyUnlocking, setIsPasskeyUnlocking] = useState(false)
  const passkeyPrompted = useRef(false)
  /** Where the passkey was made: only the former address of the app can ask for one made there */
  const [passkeyPlace, setPasskeyPlace] = useState<PasskeyPlace>('here')
  // Unlocked with the passkey of the former address: one for this address is offered
  const [offeringPasskey, setOfferingPasskey] = useState(false)
  const [isMakingPasskey, setIsMakingPasskey] = useState(false)
  // Forgotten password: unlocked with the passkey, a new password is chosen
  const [choosingPassword, setChoosingPassword] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [isSavingPassword, setIsSavingPassword] = useState(false)

  const handlePasskey = useCallback(async (place: 'here' | 'former' = 'here') => {
    setError('')
    setIsPasskeyUnlocking(true)
    try {
      await unlockAt(place)
      if (place === 'former' && (await isPasskeyAvailable())) setOfferingPasskey(true)
      else onUnlock()
    } catch (err) {
      const text = passkeyErrorMessage(err)
      if (err instanceof UnsupportedVaultError) setUnsupported(true)
      else if (text !== PASSKEY_FAILED || !reloadIfReplaced()) setError(text ?? '')
    } finally {
      setIsPasskeyUnlocking(false)
    }
  }, [onUnlock])

  // A passkey is set up: show its prompt straight away (once). Dismissed, or refused without a tap
  // (some browsers want one), the button stays.
  useEffect(() => {
    let active = true
    Promise.all([hasPasskeyUnlock(), hasPassword(), isVaultFormatSupported(), getPasskeyPlace()])
      .then(([passkey, withPassword, supported, place]) => {
        if (!active) return
        setMethods({ passkey, password: withPassword })
        setUnsupported(!supported)
        setPasskeyPlace(place)
        // Elsewhere, or perhaps: no prompt that may find nothing, the buttons say which is which
        if (supported && passkey && place === 'here' && promptPasskey && !passkeyPrompted.current) {
          passkeyPrompted.current = true
          handlePasskey()
        }
      })
      .catch(err => {
        console.error('Failed to read how the vault unlocks:', err)
        if (active) setMethods({ passkey: false, password: true })
      })
    return () => {
      active = false
    }
  }, [handlePasskey, promptPasskey])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!password) return
    setError('')
    setIsUnlocking(true)
    try {
      await unlockVault(password)
      setPassword('')
      onUnlock()
    } catch (err) {
      if (err instanceof UnsupportedVaultError) setUnsupported(true)
      else if (err instanceof WrongPasswordError) setError('Wrong password')
      else if (!reloadIfReplaced()) setError('Could not open the vault. Please try again.')
    } finally {
      setIsUnlocking(false)
    }
  }

  const handleMakePasskey = async () => {
    setError('')
    setIsMakingPasskey(true)
    try {
      await enablePasskeyUnlock()
      onUnlock()
    } catch (err) {
      setError(passkeyErrorMessage(err) ?? 'No passkey was made. The one you have still works.')
    } finally {
      setIsMakingPasskey(false)
    }
  }

  const handleResetWithPasskey = async (place: 'here' | 'former') => {
    setError('')
    setIsPasskeyUnlocking(true)
    try {
      await unlockAt(place)
      setShowForgot(false)
      setChoosingPassword(true)
    } catch (err) {
      setShowForgot(false)
      setError(passkeyErrorMessage(err) ?? '')
    } finally {
      setIsPasskeyUnlocking(false)
    }
  }

  const handleNewPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const validation = passwordSchema.safeParse(newPassword)
    if (!validation.success) {
      setError(validation.error.issues[0]?.message ?? 'Invalid password')
      return
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match')
      return
    }
    setIsSavingPassword(true)
    try {
      await setVaultPassword(newPassword)
      setNewPassword('')
      setConfirmPassword('')
      onUnlock()
    } catch (err) {
      setError(passkeyErrorMessage(err) ?? 'Could not change the password. Please try again.')
    } finally {
      setIsSavingPassword(false)
    }
  }

  const closeForgot = () => {
    setShowForgot(false)
    setEraseConfirmation('')
    setFileChecked(false)
  }

  const handleSaveCopy = async () => {
    // Ticked before this download: it says nothing about this file
    setFileChecked(false)
    try {
      const { blob, skipped } = await exportEncryptedCopy()
      downloadBackup(blob, `loyalty-cards-encrypted-copy-${Date.now()}.json`)
      setCopySkipped(skipped)
      setCopyStarted(true)
    } catch {
      setError('Could not save the encrypted copy. Please try again.')
    }
  }

  const handleUpdate = async () => {
    setIsUpdating(true)
    try {
      await updateApp()
    } catch {
      setIsUpdating(false)
    }
  }

  const handleErase = async () => {
    if (!isEraseConfirmed(eraseConfirmation) || !fileChecked) return
    setIsErasing(true)
    try {
      await clearAllData()
      forgetSiteKeys()
      closeForgot()
      onErased()
    } catch {
      setError('Could not erase the vault. Please try again.')
    } finally {
      setIsErasing(false)
    }
  }

  if (methods === null) {
    return (
      <div className="app-loading">
        <div className="spinner" />
      </div>
    )
  }

  if (unsupported) {
    return (
      <div className="setup-page">
        <div className="setup-content">
          <div className="setup-header">
            <h1 className="setup-title">Update the App</h1>
            <p className="setup-subtitle">Your cards are kept</p>
          </div>

          <Card className="setup-card">
            <div className="setup-form" data-testid="vault-newer-version">
              <p className="setup-info-description">
                This vault was made by a newer version of Loyalty Card Vault. Update the app to open it: your
                cards are kept on this device, and nothing is changed until then.
              </p>
              <Button type="button" variant="primary" fullWidth loading={isUpdating} onClick={handleUpdate}>
                Update the App
              </Button>
            </div>
          </Card>
        </div>
      </div>
    )
  }

  if (choosingPassword) {
    return (
      <div className="setup-page">
        <div className="setup-content">
          <div className="setup-header">
            <h1 className="setup-title">Choose a New Password</h1>
            <p className="setup-subtitle">Your cards are unlocked and kept</p>
          </div>

          <Card className="setup-card">
            <form onSubmit={handleNewPassword} className="setup-form" data-testid="new-password-form">
              <div className="setup-password">
                <Input
                  type="password"
                  label="New Password"
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  autoComplete="new-password"
                  fullWidth
                  required
                  autoFocus
                />
                <Input
                  type="password"
                  label="Confirm Password"
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  fullWidth
                  required
                />
                <p className="setup-password-hint">Minimum 8 characters with at least one letter and one number</p>
              </div>

              {error && <p className="setup-error" role="alert">{error}</p>}

              <Button type="submit" variant="primary" fullWidth loading={isSavingPassword}>
                Save Password
              </Button>
              <Button type="button" variant="ghost" fullWidth disabled={isSavingPassword} onClick={onUnlock}>
                Not Now
              </Button>
            </form>
          </Card>
        </div>
      </div>
    )
  }

  if (offeringPasskey) {
    return (
      <div className="setup-page">
        <div className="setup-content">
          <div className="setup-header">
            <h1 className="setup-title">Your Cards Are Open</h1>
            <p className="setup-subtitle">One more step, once</p>
          </div>

          <Card className="setup-card">
            <div className="setup-form" data-testid="offer-passkey">
              <p className="setup-info-description">
                Your passkey still belongs to {FORMER_HOST}. Make one for this address, and the window of the
                former one is no longer needed. The passkey you have is replaced only once the new one is saved.
              </p>
              {error && <p className="setup-error" role="alert">{error}</p>}
              <Button type="button" variant="primary" fullWidth loading={isMakingPasskey} onClick={handleMakePasskey}>
                Make a Passkey for This Address
              </Button>
              <Button type="button" variant="ghost" fullWidth disabled={isMakingPasskey} onClick={onUnlock}>
                Not Now
              </Button>
            </div>
          </Card>
        </div>
      </div>
    )
  }

  /** One button, or two when it is not known which address the passkey belongs to */
  const passkeyButtons = (
    onPress: (place: 'here' | 'former') => void,
    testId: string,
    labels: { here: string; former: string }
  ) => (
    <>
      {passkeyPlace !== 'here' && (
        <>
          <p className="setup-info-description">
            {passkeyPlace === 'former'
              ? `The passkey of this vault belongs to ${FORMER_HOST}, the former address of the app. A window of that address opens to ask for it.`
              : `The app used to be at ${FORMER_HOST}. If you made your passkey there, a window of that address opens to ask for it.`}
          </p>
          <Button
            type="button"
            variant="primary"
            fullWidth
            loading={isPasskeyUnlocking}
            onClick={() => onPress('former')}
            data-testid={`${testId}-former`}
          >
            {labels.former}
          </Button>
        </>
      )}
      {passkeyPlace !== 'former' && (
        <Button
          type="button"
          variant={passkeyPlace === 'here' ? 'primary' : 'secondary'}
          fullWidth
          loading={isPasskeyUnlocking}
          onClick={() => onPress('here')}
          data-testid={testId}
        >
          {passkeyPlace === 'here' ? labels.here : 'I Made My Passkey at This Address'}
        </Button>
      )}
    </>
  )
  const passkeyButton =
    methods.passkey &&
    passkeyButtons(place => void handlePasskey(place), 'passkey-unlock', {
      here: 'Unlock with Biometrics',
      former: `Unlock with My ${FORMER_HOST} Passkey`,
    })

  return (
    <div className="setup-page">
      <div className="setup-content">
        <div className="setup-header">
          <h1 className="setup-title">Loyalty Card Vault</h1>
          <p className="setup-subtitle">
            {methods.passkey ? 'Unlock your cards' : 'Enter your password to unlock your cards'}
          </p>
        </div>

        <Card className="setup-card">
          {methods.password ? (
            <>
              {passkeyButton && (
                <div className="setup-passkey">
                  {passkeyButton}
                  <p className="setup-divider">or use your password</p>
                </div>
              )}
              <form onSubmit={handleSubmit} className="setup-form" data-testid="unlock-form">
                <div className="setup-password">
                  <Input
                    type="password"
                    label="Password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value)
                      setError('')
                    }}
                    autoComplete="current-password"
                    fullWidth
                    required
                    autoFocus={!methods.passkey}
                  />
                </div>

                {error && <p className="setup-error" role="alert">{error}</p>}

                <Button
                  type="submit"
                  variant={methods.passkey ? 'secondary' : 'primary'}
                  fullWidth
                  loading={isUnlocking}
                  disabled={!password}
                >
                  Unlock
                </Button>
                <Button type="button" variant="ghost" fullWidth onClick={() => setShowForgot(true)}>
                  Forgot your password?
                </Button>
              </form>
            </>
          ) : (
            <div className="setup-form" data-testid="passkey-only">
              {passkeyButton}
              {error && <p className="setup-error" role="alert">{error}</p>}
              {!methods.passkey && (
                <p className="setup-info-description">
                  The key that opened this vault is no longer on this device: your cards cannot be decrypted.
                </p>
              )}
              <Button
                type="button"
                variant={methods.passkey ? 'ghost' : 'primary'}
                fullWidth
                onClick={() => setShowForgot(true)}
              >
                {methods.passkey ? 'Lost access to your passkey?' : 'Reset the App'}
              </Button>
            </div>
          )}
        </Card>
      </div>

      <Modal
        isOpen={showForgot}
        onClose={closeForgot}
        title={methods.password ? 'Forgot your password?' : methods.passkey ? 'Lost access to your passkey?' : 'Reset the App?'}
        footer={
          <>
            <Button variant="secondary" onClick={closeForgot} disabled={isErasing}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={handleErase}
              loading={isErasing}
              disabled={!isEraseConfirmed(eraseConfirmation) || !fileChecked}
            >
              Erase All Cards
            </Button>
          </>
        }
      >
        {methods.password && methods.passkey ? (
          <>
            <p>
              Unlock with biometrics, then choose a new password: your cards are kept.
            </p>
            {passkeyButtons(place => void handleResetWithPasskey(place), 'reset-with-passkey', {
              here: 'Reset with Biometrics',
              former: `Reset with My ${FORMER_HOST} Passkey`,
            })}
            <p>
              Without biometrics, the password cannot be recovered. You can erase the vault and start over,
              then import a backup if you have one (it opens with the password it was exported with).
            </p>
          </>
        ) : methods.password ? (
          <p>
            The password cannot be recovered, and without it your cards cannot be decrypted. You can erase
            the vault and start over, then import a backup if you have one (it opens with the password it
            was exported with).
          </p>
        ) : !methods.passkey ? (
          <p>
            Erase the vault and start over, then import a backup if you have one (it opens with the password
            it was exported with).
          </p>
        ) : (
          <p>
            This vault has no password: without its passkey, your cards cannot be decrypted. You can erase
            the vault and start over, then import a backup if you have one (it opens with the password it
            was exported with).
          </p>
        )}
        <p>
          Before erasing, save an encrypted copy of this vault: if you find a way in again (your password, your
          passkey), it can be restored when setting up the app.
        </p>
        <Button variant="secondary" fullWidth onClick={handleSaveCopy} disabled={isErasing} data-testid="save-encrypted-copy">
          {copyStarted ? 'Save the Encrypted Copy Again' : 'Save an Encrypted Copy'}
        </Button>
        {copyStarted && (
          <p className="setup-info-description" role="status" data-testid="encrypted-copy-started">
            Download started. {CHECK_THE_FILE}
          </p>
        )}
        {copyStarted && copySkipped > 0 && (
          <p className="setup-error" role="alert" data-testid="encrypted-copy-skipped">
            {copySkippedMessage(copySkipped)}
          </p>
        )}
        <EraseConfirm
          value={eraseConfirmation}
          onChange={setEraseConfirmation}
          fileChecked={fileChecked}
          onFileCheckedChange={setFileChecked}
          disabled={isErasing}
        />
      </Modal>
    </div>
  )
}
