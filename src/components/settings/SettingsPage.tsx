import { useState, useRef, useEffect, useCallback } from 'react'
import { Header } from '../layout/Header'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { Input } from '../ui/Input'
import { ShareURLModal } from '../share/ShareURLModal'
import { SyncPanel } from '../sync/SyncPanel'
import { BackupPasswordRequiredError, exportBackup, importBackup, downloadBackup } from '../../lib/backup'
import { importCatima } from '../../lib/catima'
import {
  getSettings,
  updateTheme,
  clearAllData,
  countUnreadableCards,
  exportEncryptedCopy,
  getAllCards,
  disablePasskeyUnlock,
  enablePasskeyUnlock,
  getPasskeyPlace,
  hasPasskeyUnlock,
  hasPassword,
  isDeviceRemembered,
  saveLastBackup,
  setRememberDevice,
  setVaultPassword,
  WrongPasswordError,
} from '../../lib/storage'
import { passwordSchema } from '../../lib/validation'
import { FORMER_HOST, isPasskeyAvailable, type PasskeyPlace } from '../../lib/passkey'
import { FORMER_PASSKEY_IN_SETTINGS, passkeyErrorMessage } from '../setup/passkeyMessages'
import { createShareURL } from '../../lib/share-url'
import { APP_VERSION } from '../../lib/version'
import { resetSiteData } from '../../lib/site-reset'
import { sync } from '../../lib/sync-switch'
import { updateApp } from '../../lib/app-update'
import { EraseConfirm } from '../ui/EraseConfirm'
import { CHECK_THE_FILE, copySkippedMessage, isEraseConfirmed, unreadableMessage } from '../ui/eraseConfirmation'
import type { AppSettings } from '../../types'
import './SettingsPage.css'

interface SettingsPageProps {
  onBack: () => void
  onRefreshCards: () => void
  /** Forgets the vault key: the unlock screen shows again. */
  onLock: () => void
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

type ThemeOption = 'light' | 'dark' | 'auto'

export function SettingsPage({ onBack, onRefreshCards, onLock }: SettingsPageProps) {
  const [showSync, setShowSync] = useState(sync.isSetUp)
  const [isSynced, setIsSynced] = useState(sync.isSetUp)
  const [showResetModal, setShowResetModal] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [isInstalled, setIsInstalled] = useState(false)
  const [shareUrl, setShareUrl] = useState<{ url: string; password: string } | null>(null)
  const [isSharing, setIsSharing] = useState(false)
  const [isResetting, setIsResetting] = useState(false)
  const [resetConfirmation, setResetConfirmation] = useState('')
  const [fileChecked, setFileChecked] = useState(false)
  /** Records no backup can hold, counted when the reset dialog opens and at each export */
  const [unreadableCount, setUnreadableCount] = useState(0)
  /** What the storage lacks, once the reset dialog is open: everything not sent yet goes with this device */
  const [latest, setLatest] = useState<'sending' | 'sent' | 'unsent' | 'paused' | undefined>()
  const [isUpdating, setIsUpdating] = useState(false)
  const [openHelpSection, setOpenHelpSection] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const catimaInputRef = useRef<HTMLInputElement>(null)
  const [catimaFile, setCatimaFile] = useState<File | null>(null)
  const [catimaPassword, setCatimaPassword] = useState('')
  const [catimaPasswordError, setCatimaPasswordError] = useState<string | undefined>()
  const [isImportingCatima, setIsImportingCatima] = useState(false)
  // A backup encrypted under another password than this vault's
  const [backupFile, setBackupFile] = useState<File | null>(null)
  const [backupPassword, setBackupPassword] = useState('')
  const [backupPasswordError, setBackupPasswordError] = useState<string | undefined>()
  const [isImportingBackup, setIsImportingBackup] = useState(false)
  // How the vault opens on this device
  const [passkeyEnabled, setPasskeyEnabled] = useState(false)
  const [passkeyAvailable, setPasskeyAvailable] = useState(false)
  /** A passkey of the app's former address can be replaced by one of this address */
  const [passkeyPlace, setPasskeyPlace] = useState<PasskeyPlace>('here')
  const [deviceRemembered, setDeviceRemembered] = useState(false)
  const [showPasskeyModal, setShowPasskeyModal] = useState(false)
  const [passkeyPassword, setPasskeyPassword] = useState('')
  const [passkeyPasswordError, setPasskeyPasswordError] = useState<string | undefined>()
  const [isEnablingPasskey, setIsEnablingPasskey] = useState(false)
  const [showRememberModal, setShowRememberModal] = useState(false)
  // Master password: set (a vault created with a passkey only has none) or changed
  const [vaultHasPassword, setVaultHasPassword] = useState(true)
  const [showPasswordModal, setShowPasswordModal] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmNewPassword, setConfirmNewPassword] = useState('')
  const [passwordError, setPasswordError] = useState<string | undefined>()
  const [isSavingPassword, setIsSavingPassword] = useState(false)
  // A backup from a vault without a password gets a password of its own
  const [showExportModal, setShowExportModal] = useState(false)
  const [exportPassword, setExportPassword] = useState('')
  const [confirmExportPassword, setConfirmExportPassword] = useState('')
  const [exportPasswordError, setExportPasswordError] = useState<string | undefined>()
  const [isExporting, setIsExporting] = useState(false)

  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
  const isAndroid = /Android/.test(navigator.userAgent)

  const loadSettings = useCallback(async () => {
    const currentSettings = await getSettings()
    setSettings(currentSettings)
    applyTheme(currentSettings.theme)
    const [enrolled, available, remembered, withPassword, place] = await Promise.all([
      hasPasskeyUnlock(),
      isPasskeyAvailable(),
      isDeviceRemembered(),
      hasPassword(),
      getPasskeyPlace(),
    ])
    setPasskeyEnabled(enrolled)
    setPasskeyAvailable(available)
    setPasskeyPlace(place)
    setDeviceRemembered(remembered)
    setVaultHasPassword(withPassword)
  }, [])

  useEffect(() => {
    loadSettings()

    // Check if app is already installed
    if (window.matchMedia('(display-mode: standalone)').matches) {
      setIsInstalled(true)
    }

    // Listen for PWA install prompt
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault()
      setDeferredPrompt(e as BeforeInstallPromptEvent)
    }

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt)

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
    }
  }, [loadSettings])

  const applyTheme = (theme: ThemeOption) => {
    const root = document.documentElement
    root.classList.remove('theme-light', 'theme-dark')

    if (theme === 'auto') {
      // Let CSS @media query handle it
    } else {
      root.classList.add(`theme-${theme}`)
    }
  }

  const handleThemeChange = async (theme: ThemeOption) => {
    await updateTheme(theme)
    setSettings(prev => prev ? { ...prev, theme } : null)
    applyTheme(theme)
  }

  const closePasskeyModal = () => {
    setShowPasskeyModal(false)
    setPasskeyPassword('')
    setPasskeyPasswordError(undefined)
  }

  const handlePasskeySubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!passkeyPassword) return
    setIsEnablingPasskey(true)
    try {
      await enablePasskeyUnlock(passkeyPassword)
      setPasskeyEnabled(true)
      setPasskeyPlace('here')
      closePasskeyModal()
      setMessage({ type: 'success', text: 'Biometric unlock is on' })
    } catch (err) {
      // Dismissed prompt: stay in the dialog, to try again or cancel
      const text = passkeyErrorMessage(err)
      if (text) setPasskeyPasswordError(err instanceof WrongPasswordError ? 'Wrong password' : text)
    } finally {
      setIsEnablingPasskey(false)
    }
  }

  const handleDisablePasskey = async () => {
    try {
      await disablePasskeyUnlock()
      setPasskeyEnabled(false)
      setMessage({
        type: 'success',
        text: 'Biometric unlock is off. The passkey can be deleted from your password manager.',
      })
    } catch {
      setMessage({ type: 'error', text: 'Failed to turn off biometric unlock' })
    }
  }

  const handleRememberDevice = async (remember: boolean) => {
    try {
      await setRememberDevice(remember)
      setDeviceRemembered(remember)
      setShowRememberModal(false)
      setMessage({
        type: 'success',
        text: remember ? 'The app will open without asking on this device' : 'The app will ask to unlock again',
      })
    } catch {
      setMessage({ type: 'error', text: 'Failed to change how the app unlocks' })
    }
  }

  /** The new password's problem, if any (same rules as the master password). */
  const newPasswordProblem = (password: string, confirmation: string): string | undefined => {
    const validation = passwordSchema.safeParse(password)
    if (!validation.success) return validation.error.issues[0]?.message ?? 'Invalid password'
    if (password !== confirmation) return 'Passwords do not match'
    return undefined
  }

  const closePasswordModal = () => {
    setShowPasswordModal(false)
    setCurrentPassword('')
    setNewPassword('')
    setConfirmNewPassword('')
    setPasswordError(undefined)
  }

  // The current password is asked only when no passkey can confirm instead
  const needsCurrentPassword = vaultHasPassword && !passkeyEnabled
  // No password, no passkey: the key kept on this device is the only way in, never removed
  const noLock = !vaultHasPassword && !passkeyEnabled

  const handleEnablePasskeyWithoutPassword = async () => {
    setIsEnablingPasskey(true)
    try {
      await enablePasskeyUnlock()
      setPasskeyEnabled(true)
      setPasskeyPlace('here')
      setMessage({
        type: 'success',
        text:
          passkeyPlace === 'here'
            ? 'Biometric unlock is on. Choose “Ask to Unlock Again” to be asked for it when the app opens.'
            : 'The passkey made for this address now opens your vault.',
      })
    } catch (err) {
      const text = passkeyErrorMessage(err)
      if (text) setMessage({ type: 'error', text })
    } finally {
      setIsEnablingPasskey(false)
    }
  }

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const problem = newPasswordProblem(newPassword, confirmNewPassword)
    if (problem) {
      setPasswordError(problem)
      return
    }
    setIsSavingPassword(true)
    try {
      await setVaultPassword(newPassword, needsCurrentPassword ? currentPassword : undefined)
      const wasSet = vaultHasPassword
      setVaultHasPassword(true)
      closePasswordModal()
      setMessage({ type: 'success', text: wasSet ? 'Password changed' : 'Password set' })
    } catch (err) {
      // Dismissed prompt: stay in the dialog
      const text =
        err instanceof WrongPasswordError
          ? 'Wrong current password'
          : (passkeyErrorMessage(err) ?? (passkeyPlace === 'here' ? null : FORMER_PASSKEY_IN_SETTINGS))
      if (text) setPasswordError(text)
    } finally {
      setIsSavingPassword(false)
    }
  }

  const exportWith = async (password?: string) => {
    // Ticked before this download: it says nothing about this file
    setFileChecked(false)
    const blob = await exportBackup(password)
    const unreadable = await countUnreadableCards()
    downloadBackup(blob)
    setUnreadableCount(unreadable)
    const lastBackupAt = Date.now()
    setSettings(prev => (prev ? { ...prev, lastBackupAt } : prev))
    saveLastBackup(lastBackupAt).catch(err => console.error('Failed to remember the date of the backup:', err))
    setMessage(
      unreadable
        ? { type: 'error', text: `Backup download started, but it is not complete. ${unreadableMessage(unreadable)}` }
        : { type: 'success', text: `Backup download started. ${CHECK_THE_FILE}` }
    )
  }

  const handleExport = async () => {
    if (!vaultHasPassword) {
      setShowExportModal(true)
      return
    }
    try {
      await exportWith()
    } catch (err) {
      // A password not typed since the vault moved from 1.12: the backup gets one of its own
      if (err instanceof BackupPasswordRequiredError) {
        setShowExportModal(true)
        return
      }
      setMessage({ type: 'error', text: 'Failed to export backup' })
    }
  }

  const closeExportModal = () => {
    setShowExportModal(false)
    setExportPassword('')
    setConfirmExportPassword('')
    setExportPasswordError(undefined)
  }

  const handleExportPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const problem = newPasswordProblem(exportPassword, confirmExportPassword)
    if (problem) {
      setExportPasswordError(problem)
      return
    }
    setIsExporting(true)
    try {
      await exportWith(exportPassword)
      closeExportModal()
    } catch {
      setExportPasswordError('Failed to export backup')
    } finally {
      setIsExporting(false)
    }
  }

  const handleImport = () => {
    fileInputRef.current?.click()
  }

  const closeBackupPasswordModal = () => {
    setBackupFile(null)
    setBackupPassword('')
    setBackupPasswordError(undefined)
  }

  const runBackupImport = async (file: File, password?: string) => {
    setIsImportingBackup(true)
    try {
      const result = await importBackup(file, password)

      if (result.success) {
        closeBackupPasswordModal()
        const kept = result.skippedCount
          ? ` (${result.skippedCount} kept as they are: the copy on this device is more recent)`
          : ''
        const invalid = result.invalidCount
          ? `. ${result.invalidCount} of the file’s records could not be read as cards and were left out`
          : ''
        setMessage({
          type: 'success',
          text: `Imported ${result.cardCount} ${result.cardCount === 1 ? 'card' : 'cards'} successfully${kept}${invalid}`,
        })
        onRefreshCards()
      } else if (result.needsPassword) {
        setBackupFile(file)
        setBackupPasswordError(password ? 'Wrong password for this backup' : undefined)
      } else {
        closeBackupPasswordModal()
        setMessage({ type: 'error', text: result.error || 'Failed to import backup' })
      }
    } catch {
      setMessage({ type: 'error', text: 'Failed to import backup' })
    } finally {
      setIsImportingBackup(false)
    }
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
    if (!file) return
    await runBackupImport(file)
  }

  const handleBackupPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!backupFile || !backupPassword) return
    await runBackupImport(backupFile, backupPassword)
  }

  const closeCatimaPasswordModal = () => {
    setCatimaFile(null)
    setCatimaPassword('')
    setCatimaPasswordError(undefined)
  }

  const runCatimaImport = async (file: File, password?: string) => {
    setIsImportingCatima(true)
    try {
      const result = await importCatima(file, password)

      if (result.success) {
        closeCatimaPasswordModal()
        const skipped = result.skippedCount > 0 ? ` (${result.skippedCount} already in your vault)` : ''
        setMessage({
          type: 'success',
          text: `Imported ${result.cardCount} ${result.cardCount === 1 ? 'card' : 'cards'} from Catima${skipped}`,
        })
        onRefreshCards()
      } else if (result.needsPassword) {
        setCatimaFile(file)
        setCatimaPasswordError(password ? result.error : undefined)
      } else {
        closeCatimaPasswordModal()
        setMessage({ type: 'error', text: result.error || 'Failed to import Catima export' })
      }
    } finally {
      setIsImportingCatima(false)
    }
  }

  const handleCatimaFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (catimaInputRef.current) {
      catimaInputRef.current.value = ''
    }
    if (!file) return
    await runCatimaImport(file)
  }

  const handleCatimaPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!catimaFile || !catimaPassword) return
    await runCatimaImport(catimaFile, catimaPassword)
  }

  const sendLatest = async () => {
    setLatest('sending')
    try {
      const { getKeep } = await sync.load()
      const { status } = await (await getKeep()).sync()
      setLatest(status === 'done' ? 'sent' : 'unsent')
    } catch {
      setLatest('unsent')
    }
  }

  const openResetModal = () => {
    setShowResetModal(true)
    if (isSynced) {
      setLatest(undefined)
      sync
        .load()
        .then(({ isAutomatic }) => isAutomatic())
        // Turned off, it sends nothing by itself: the reset may be canceled
        .then(automatic => (automatic ? sendLatest() : setLatest('paused')), () => setLatest('unsent'))
    }
    countUnreadableCards().then(setUnreadableCount, err => {
      console.error('Failed to check the cards:', err)
      setMessage({ type: 'error', text: 'Your cards could not all be read: a backup may not hold every one of them.' })
    })
  }

  const closeResetModal = () => {
    setShowResetModal(false)
    setResetConfirmation('')
    setFileChecked(false)
  }

  /** The records as they are stored, also those no backup can hold */
  const handleSaveCopy = async () => {
    setFileChecked(false)
    try {
      const { blob, skipped } = await exportEncryptedCopy()
      downloadBackup(blob, `loyalty-cards-encrypted-copy-${Date.now()}.json`)
      setMessage(
        skipped
          ? { type: 'error', text: `Encrypted copy download started. ${copySkippedMessage(skipped)}` }
          : { type: 'success', text: `Encrypted copy download started. ${CHECK_THE_FILE}` }
      )
    } catch {
      setMessage({ type: 'error', text: 'Could not save the encrypted copy. Please try again.' })
    }
  }

  const handleReset = async () => {
    if (!isEraseConfirmed(resetConfirmation) || !fileChecked) return
    setIsResetting(true)
    try {
      // 1. Clear all data (IndexedDB)
      await clearAllData()

      // 2. This app's service worker, caches and localStorage keys only: other apps may share the
      // origin
      await resetSiteData()

      setMessage({ type: 'success', text: 'All data and cache cleared. App will reset.' })
      closeResetModal()

      // 4. Hard reload (bypass cache)
      setTimeout(() => {
        window.location.href = window.location.href.split('#')[0] + '?t=' + Date.now()
      }, 1500)
    } catch (error) {
      setMessage({ type: 'error', text: `Failed to clear data: ${error instanceof Error ? error.message : 'Unknown error'}` })
      setIsResetting(false)
    }
  }

  const handleUpdate = async () => {
    setIsUpdating(true)
    try {
      await updateApp()
    } catch {
      setMessage({ type: 'error', text: 'Update failed. Please try again.' })
      setIsUpdating(false)
    }
  }

  const handleInstallApp = async () => {
    if (!deferredPrompt) {
      setMessage({ type: 'error', text: 'Installation not available. Try using Chrome or Edge.' })
      return
    }

    deferredPrompt.prompt()
    const { outcome } = await deferredPrompt.userChoice

    if (outcome === 'accepted') {
      setMessage({ type: 'success', text: 'App installed successfully!' })
      setIsInstalled(true)
    }

    setDeferredPrompt(null)
  }

  const handleShareAllCards = async () => {
    try {
      setIsSharing(true)
      const cards = await getAllCards()

      if (cards.length === 0) {
        setMessage({ type: 'error', text: 'No cards to share. Add some cards first!' })
        return
      }

      const result = await createShareURL(cards)
      setShareUrl(result)
    } catch (error) {
      setMessage({ type: 'error', text: `Failed to create share URL: ${error instanceof Error ? error.message : 'Unknown error'}` })
    } finally {
      setIsSharing(false)
    }
  }

  const toggleHelpSection = (section: string) => {
    setOpenHelpSection(openHelpSection === section ? null : section)
  }

  if (!settings) {
    return (
      <div className="settings-page">
        <Header title="Settings" onBack={onBack} />
        <div className="settings-content">Loading...</div>
      </div>
    )
  }

  // Over the page wherever it is scrolled, and inside the reset dialog when that is what is open:
  // a backup that failed must be seen before anything is erased
  const messageBlock = message && (
    <div
      className={`settings-message settings-message--${message.type}`}
      role={message.type === 'error' ? 'alert' : 'status'}
    >
      <span>{message.text}</span>
      <button type="button" className="settings-message-close" onClick={() => setMessage(null)} aria-label="Dismiss">
        ×
      </button>
    </div>
  )

  return (
    <div className="settings-page">
      <Header title="Settings" onBack={onBack} />

      <div className="settings-content">
        <Card>
          <h3 className="settings-section-title">🎨 Theme</h3>
          <p className="settings-section-description">
            Choose your preferred appearance
          </p>
          <div className="settings-theme-selector">
            <button
              className={`settings-theme-option ${settings.theme === 'light' ? 'settings-theme-option--active' : ''}`}
              aria-pressed={settings.theme === 'light'}
              onClick={() => handleThemeChange('light')}
            >
              <span className="settings-theme-icon">☀️</span>
              <span className="settings-theme-label">Light</span>
            </button>
            <button
              className={`settings-theme-option ${settings.theme === 'dark' ? 'settings-theme-option--active' : ''}`}
              aria-pressed={settings.theme === 'dark'}
              onClick={() => handleThemeChange('dark')}
            >
              <span className="settings-theme-icon">🌙</span>
              <span className="settings-theme-label">Dark</span>
            </button>
            <button
              className={`settings-theme-option ${settings.theme === 'auto' ? 'settings-theme-option--active' : ''}`}
              aria-pressed={settings.theme === 'auto'}
              onClick={() => handleThemeChange('auto')}
            >
              <span className="settings-theme-icon">🔄</span>
              <span className="settings-theme-label">Auto</span>
            </button>
          </div>
        </Card>

        <Card>
          <h3 className="settings-section-title">📤 Share All Cards</h3>
          <p className="settings-section-description">
            Share all your cards with friends or family using a secure link and QR code
          </p>
          <div className="settings-actions">
            <Button
              variant="primary"
              onClick={handleShareAllCards}
              fullWidth
              disabled={isSharing}
            >
              {isSharing ? 'Generating...' : '📤 Share All Cards'}
            </Button>
          </div>
        </Card>

        <Card>
          <h3 className="settings-section-title">💾 Backup & Restore</h3>
          <p className="settings-section-description">
            Export your cards to a file encrypted with your master password, or import a previous backup
          </p>
          <p className="settings-section-description" data-testid="last-backup">
            {settings.lastBackupAt
              ? `Last backup download started on this device: ${new Date(settings.lastBackupAt).toLocaleDateString(undefined, { dateStyle: 'long' })}. ${CHECK_THE_FILE}`
              : isSynced
                ? 'No backup file from this device yet.'
                : 'No backup from this device yet. Your cards are only here: clearing the browser’s data or losing the device loses them.'}
          </p>
          <div className="settings-actions">
            <Button variant="secondary" onClick={handleExport} fullWidth>
              📥 Export Backup
            </Button>
            <Button variant="secondary" onClick={handleImport} fullWidth>
              📤 Import Backup
            </Button>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
        </Card>

        <Card>
          <h3 className="settings-section-title">☁️ Your Own Storage</h3>
          <p className="settings-section-description">
            Keep your cards on a storage of yours, and find them on your other devices: a private GitHub, GitLab or
            Codeberg repository, S3, WebDAV, or a folder that Google Drive or iCloud syncs. They are encrypted first.
            Each device keeps its own way to open the app; the setup code brings the cards to a new one, so keep it as
            you would a password.
          </p>
          {showSync ? (
            <SyncPanel theme={settings.theme === 'auto' ? undefined : settings.theme} onSynced={setIsSynced} />
          ) : (
            <Button variant="secondary" onClick={() => setShowSync(true)} fullWidth>
              Set Up Your Storage
            </Button>
          )}
        </Card>

        <Card>
          <h3 className="settings-section-title">📲 Import from Catima</h3>
          <p className="settings-section-description">
            In Catima, open <strong>Import/Export → Export</strong>, then select the exported <code>.zip</code> file here
          </p>
          <Button
            variant="secondary"
            onClick={() => catimaInputRef.current?.click()}
            fullWidth
            loading={isImportingCatima && !catimaFile}
          >
            Import Catima Export
          </Button>
          <input
            ref={catimaInputRef}
            type="file"
            accept=".zip,.csv,application/zip,text/csv"
            style={{ display: 'none' }}
            onChange={handleCatimaFileChange}
          />
        </Card>

        <Card>
          <h3 className="settings-section-title">🔄 Update App</h3>
          <p className="settings-section-description">
            Check for updates and reload with the latest version
          </p>
          <Button
            variant="secondary"
            onClick={handleUpdate}
            fullWidth
            loading={isUpdating}
          >
            Update App
          </Button>
        </Card>

        <Card>
          <h3 className="settings-section-title">👆 Unlock</h3>
          <p className="settings-section-description">
            How the app opens on this device.{vaultHasPassword ? ' Your password always works.' : ''}
          </p>
          <div className="settings-actions">
            {passkeyEnabled && passkeyPlace !== 'here' && passkeyAvailable && (
              <>
                <p className="settings-section-description">
                  {passkeyPlace === 'former'
                    ? `Your passkey belongs to ${FORMER_HOST}, the former address of the app.`
                    : `If you made your passkey at ${FORMER_HOST}, the former address of the app, it only works there.`}{' '}
                  One made for this address replaces it.
                </p>
                <Button
                  variant="secondary"
                  onClick={vaultHasPassword ? () => setShowPasskeyModal(true) : handleEnablePasskeyWithoutPassword}
                  loading={!vaultHasPassword && isEnablingPasskey}
                  fullWidth
                >
                  Make a Passkey for This Address
                </Button>
              </>
            )}
            {passkeyEnabled ? (
              (vaultHasPassword || deviceRemembered) && (
                <Button variant="secondary" onClick={handleDisablePasskey} fullWidth>
                  Turn Off Biometric Unlock
                </Button>
              )
            ) : (
              <Button
                variant="secondary"
                onClick={vaultHasPassword ? () => setShowPasskeyModal(true) : handleEnablePasskeyWithoutPassword}
                disabled={!passkeyAvailable}
                loading={!vaultHasPassword && isEnablingPasskey}
                fullWidth
              >
                Unlock with Touch ID / Face ID
              </Button>
            )}
            {passkeyEnabled && !vaultHasPassword && !deviceRemembered && (
              <p className="settings-section-description">
                Touch ID / Face ID opens this vault. Set a password below to be able to turn it off.
              </p>
            )}
            {!passkeyEnabled && !passkeyAvailable && (
              <p className="settings-section-description">
                Biometric unlock is not available in this browser or on this device.
              </p>
            )}
            {noLock ? (
              <p className="settings-section-description" data-testid="no-lock-note">
                The app opens without a lock. Add Touch ID / Face ID or a password to be able to lock it.
              </p>
            ) : deviceRemembered ? (
              <Button variant="secondary" onClick={() => handleRememberDevice(false)} fullWidth>
                Ask to Unlock Again
              </Button>
            ) : (
              <Button variant="secondary" onClick={() => setShowRememberModal(true)} fullWidth>
                Don't Ask on This Device
              </Button>
            )}
          </div>
        </Card>

        <Card>
          <h3 className="settings-section-title">🔑 Password</h3>
          <p className="settings-section-description">
            {vaultHasPassword
              ? passkeyEnabled
                ? 'Choose a new master password, even a forgotten one: Touch ID / Face ID confirms it is you.'
                : 'Choose a new master password. Your cards stay as they are.'
              : passkeyEnabled
                ? 'This vault opens with its passkey only. A password lets you open it without the passkey.'
                : 'The app opens without a lock. A password lets you lock it.'}
          </p>
          <Button variant="secondary" onClick={() => setShowPasswordModal(true)} fullWidth>
            {vaultHasPassword ? 'Change Password' : 'Set a Password'}
          </Button>
        </Card>

        {!noLock && (
          <Card>
            <h3 className="settings-section-title">🔒 Lock Vault</h3>
            <p className="settings-section-description">
              Forget the key until the vault is unlocked again
              {deviceRemembered ? '. This also turns off “Don’t ask on this device”.' : ''}
            </p>
            <Button variant="secondary" onClick={onLock} fullWidth>
              Lock Now
            </Button>
          </Card>
        )}

        <Card>
          <h3 className="settings-section-title">🗑️ Reset Data</h3>
          <p className="settings-section-description">
            Clear all cards and settings. This action cannot be undone.
          </p>
          <Button
            variant="danger"
            onClick={openResetModal}
            fullWidth
          >
            Reset All Data
          </Button>
        </Card>

        {!showResetModal && messageBlock}

        <Card className="help-section">
          <button
            type="button"
            className="help-section-header"
            onClick={() => toggleHelpSection('installation')}
            aria-expanded={openHelpSection === 'installation'}
          >
            <span className="help-icon">📱</span>
            <span className="help-section-title">Installation</span>
            <span className="help-arrow">{openHelpSection === 'installation' ? '▼' : '▶'}</span>
          </button>

          {openHelpSection === 'installation' && (
            <div className="help-section-content">
              {!isInstalled && deferredPrompt && (
                <div className="settings-actions">
                  <Button variant="primary" onClick={handleInstallApp} fullWidth>
                    📲 Install App
                  </Button>
                </div>
              )}

              <p className="help-highlight">
                ✨ This app takes <strong>NO space</strong> on your phone!
              </p>

              {isIOS && (
                <div className="help-platform">
                  <h3>📱 iPhone/iPad</h3>
                  <ol>
                    <li>Tap the <strong>Share</strong> button 📤 at the bottom</li>
                    <li>Scroll down and tap <strong>"Add to Home Screen"</strong></li>
                    <li>Tap <strong>"Add"</strong></li>
                    <li>The app appears on your home screen! 🎉</li>
                  </ol>
                </div>
              )}

              {isAndroid && (
                <div className="help-platform">
                  <h3>📱 Android</h3>
                  <ol>
                    <li>Tap the <strong>3 dots</strong> ⋮ at the top right</li>
                    <li>Select <strong>"Add to Home screen"</strong></li>
                    <li>Tap <strong>"Add"</strong></li>
                    <li>The app appears on your home screen! 🎉</li>
                  </ol>
                </div>
              )}

              {!isIOS && !isAndroid && (
                <div className="help-platform">
                  <h3>💻 Desktop</h3>
                  <ol>
                    <li>Look for the <strong>"Install"</strong> icon ⊕ in the address bar</li>
                    <li>Click <strong>"Install"</strong></li>
                    <li>The app opens in a dedicated window! 🎉</li>
                  </ol>
                </div>
              )}

              <div className="help-info">
                <strong>💡 Why install?</strong>
                <ul>
                  <li>No space used (only a few KB)</li>
                  <li>Works offline after the first visit</li>
                  <li>Quick access from home screen</li>
                  <li>Automatic updates</li>
                </ul>
              </div>
            </div>
          )}
        </Card>

        <Card className="help-section">
          <button
            type="button"
            className="help-section-header"
            onClick={() => toggleHelpSection('security')}
            aria-expanded={openHelpSection === 'security'}
          >
            <span className="help-icon">🔒</span>
            <span className="help-section-title">Security & Privacy</span>
            <span className="help-arrow">{openHelpSection === 'security' ? '▼' : '▶'}</span>
          </button>

          {openHelpSection === 'security' && (
            <div className="help-section-content">
              <div className="help-info">
                <h4>✅ How your data is protected</h4>
                <ul>
                  <li><strong>Local storage</strong>: Nothing leaves this device unless you share a card or set up your own storage. Your cards are encrypted first</li>
                  <li><strong>Mandatory encryption</strong>: All cards are encrypted on your device with XChaCha20-Poly1305 under a random 256-bit key, itself protected by a key derived from your password with Argon2id (64 MiB, 3 passes), via pqbox. Backups and share links are encrypted the same way. Vaults, backups and links of earlier versions still open, and a vault moves to this format the first time it is unlocked</li>
                  <li><strong>Password never stored</strong>: The key exists only in memory while the vault is unlocked. A forgotten password cannot be recovered: keep a backup</li>
                  <li><strong>No lock (optional)</strong>: The app opens straight away; the key is kept on this device, so anyone holding it could read your cards. Add a password or Touch ID / Face ID at any time</li>
                  <li><strong>No password (optional)</strong>: A vault created with Touch ID / Face ID has a random key that only its passkey opens. Add a password in Settings as a fallback; backups then get a password of their own</li>
                  <li><strong>Biometric unlock (optional)</strong>: A passkey (Touch ID, Face ID, fingerprint) releases the key; it is sealed under a secret only your device's authenticator gives back, after verifying you</li>
                  <li><strong>"Don't ask on this device" (optional)</strong>: The key is kept on this device so the app opens unlocked. Anyone holding your unlocked device could then read your cards. Lock Now turns it off</li>
                  <li><strong>No server</strong>: The app runs entirely on your device</li>
                  <li><strong>No tracking</strong>: No cookies, no analytics</li>
                  <li><strong>Open source</strong>: Code is publicly auditable</li>
                </ul>
              </div>
            </div>
          )}
        </Card>

        <Card className="help-section">
          <button
            type="button"
            className="help-section-header"
            onClick={() => toggleHelpSection('faq')}
            aria-expanded={openHelpSection === 'faq'}
          >
            <span className="help-icon">❓</span>
            <span className="help-section-title">FAQ</span>
            <span className="help-arrow">{openHelpSection === 'faq' ? '▼' : '▶'}</span>
          </button>

          {openHelpSection === 'faq' && (
            <div className="help-section-content">
              <div className="help-faq">
                <h4>Does the app take up space on my phone?</h4>
                <p>No! Only a few KB for your card data. The app itself stays cached on the web and takes virtually no storage.</p>
              </div>

              <div className="help-faq">
                <h4>Does it work offline?</h4>
                <p>Yes! After your first visit, the app works 100% offline. Your cards are always accessible, even without Internet.</p>
              </div>

              <div className="help-faq">
                <h4>How do I share cards with family or switch phones?</h4>
                <p>Open a card, tap <strong>Share Card</strong>, and you'll get a secure URL and password. Share them separately (URL by link, password by text). The recipient opens the URL and enters the password to import the card.</p>
              </div>

              <div className="help-faq">
                <h4>What's the difference between Share and Export Backup?</h4>
                <p><strong>Share</strong> creates a temporary encrypted URL for specific cards (great for quick sharing). <strong>Export Backup</strong> saves all your cards in a file for safekeeping or phone transfers.</p>
              </div>

              <div className="help-faq">
                <h4>Which barcode formats are supported?</h4>
                <p>Almost all formats: QR Code, EAN-13/8, UPC-A/E, CODE-128/39, ITF-14, Codabar, Data Matrix, and more.</p>
              </div>

              <div className="help-faq">
                <h4>Can I use tags to organize my cards?</h4>
                <p>Yes! Tags help you categorize cards (e.g., "Grocery", "Retail", "Gas"). Add tags when creating or editing a card.</p>
              </div>

              <div className="help-faq">
                <h4>How do I delete the app and all data?</h4>
                <p>Go to <strong>Settings</strong> → <strong>Reset All Data</strong>. For complete removal, also uninstall the app: long-press the icon and tap "Uninstall" or "Remove".</p>
              </div>
            </div>
          )}
        </Card>

        {/* Version info */}
        <div className="settings-version">
          <p className="settings-version-text">
            Version {APP_VERSION} ·{' '}
            <a href="/about/" target="_blank" rel="noreferrer">About</a>
          </p>
        </div>
      </div>

      <Modal
        isOpen={showResetModal}
        onClose={closeResetModal}
        title="Reset All Data"
        footer={
          <>
            <Button variant="secondary" onClick={closeResetModal} disabled={isResetting}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={handleReset}
              loading={isResetting}
              disabled={!isEraseConfirmed(resetConfirmation) || !fileChecked}
            >
              Reset Everything
            </Button>
          </>
        }
      >
        <p>
          This deletes every card and setting on this device. It cannot be undone, and you will need to
          go through the setup process again.
        </p>
        <p>
          {isSynced
            ? 'The copy on your own storage is not deleted, but this device forgets how to open it. Copy its setup code first, or export a backup: nothing else brings your cards back.'
            : 'Export a backup first: it is the only way to get your cards back.'}
        </p>
        {isSynced && (
          <p className={latest === 'unsent' ? 'form-error' : undefined} role="status" data-testid="reset-latest">
            {latest === 'sending' && 'Sending your latest changes to it…'}
            {latest === 'sent' && 'It has your latest changes.'}
            {latest === 'unsent' &&
              'Your latest changes could not be sent to it: export a backup, or they are lost with this device.'}
            {latest === 'paused' && 'Automatic sync is off: it may not have your latest changes.'}
          </p>
        )}
        {isSynced && latest === 'paused' && (
          <Button variant="secondary" fullWidth onClick={() => void sendLatest()} disabled={isResetting}>
            Sync Now
          </Button>
        )}
        <Button variant="secondary" fullWidth onClick={handleExport} disabled={isResetting} data-testid="reset-backup">
          Export a Backup First
        </Button>
        {unreadableCount > 0 && (
          <>
            <p className="form-error" role="alert" data-testid="reset-unreadable">
              {unreadableMessage(unreadableCount)}
              {noLock ? '' : ' An encrypted copy holds the records as they are stored: it can be restored when setting up the app, and opens with your password or passkey.'}
            </p>
            {!noLock && (
              <Button
                variant="secondary"
                fullWidth
                onClick={handleSaveCopy}
                disabled={isResetting}
                data-testid="reset-encrypted-copy"
              >
                Save an Encrypted Copy
              </Button>
            )}
          </>
        )}
        {messageBlock}
        <EraseConfirm
          value={resetConfirmation}
          onChange={setResetConfirmation}
          fileChecked={fileChecked}
          onFileCheckedChange={setFileChecked}
          disabled={isResetting}
        />
      </Modal>

      <Modal
        isOpen={catimaFile !== null}
        onClose={closeCatimaPasswordModal}
        title="Catima Export Password"
        footer={
          <>
            <Button variant="secondary" onClick={closeCatimaPasswordModal} disabled={isImportingCatima}>
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="catima-password-form"
              loading={isImportingCatima}
              disabled={!catimaPassword}
            >
              Import
            </Button>
          </>
        }
      >
        <form id="catima-password-form" onSubmit={handleCatimaPasswordSubmit}>
          <p>This export is password-protected. Enter the password you chose in Catima.</p>
          <Input
            type="password"
            label="Password"
            value={catimaPassword}
            onChange={e => {
              setCatimaPassword(e.target.value)
              setCatimaPasswordError(undefined)
            }}
            error={catimaPasswordError}
            autoFocus
            fullWidth
          />
        </form>
      </Modal>

      <Modal
        isOpen={backupFile !== null}
        onClose={closeBackupPasswordModal}
        title="Backup Password"
        footer={
          <>
            <Button variant="secondary" onClick={closeBackupPasswordModal} disabled={isImportingBackup}>
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="backup-password-form"
              loading={isImportingBackup}
              disabled={!backupPassword}
            >
              Import
            </Button>
          </>
        }
      >
        <form id="backup-password-form" onSubmit={handleBackupPasswordSubmit}>
          <p>This backup was encrypted with another master password. Enter that password.</p>
          <Input
            type="password"
            label="Password"
            value={backupPassword}
            onChange={e => {
              setBackupPassword(e.target.value)
              setBackupPasswordError(undefined)
            }}
            error={backupPasswordError}
            autoFocus
            fullWidth
          />
        </form>
      </Modal>

      <Modal
        isOpen={showPasskeyModal}
        onClose={closePasskeyModal}
        title="Biometric Unlock"
        footer={
          <>
            <Button variant="secondary" onClick={closePasskeyModal} disabled={isEnablingPasskey}>
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="passkey-password-form"
              loading={isEnablingPasskey}
              disabled={!passkeyPassword}
            >
              Continue
            </Button>
          </>
        }
      >
        <form id="passkey-password-form" onSubmit={handlePasskeySubmit}>
          <p>
            Enter your password, then confirm with Touch ID, Face ID or your fingerprint. A passkey is saved
            in your device's password manager.
          </p>
          <Input
            type="password"
            label="Password"
            value={passkeyPassword}
            onChange={e => {
              setPasskeyPassword(e.target.value)
              setPasskeyPasswordError(undefined)
            }}
            error={passkeyPasswordError}
            autoComplete="current-password"
            autoFocus
            fullWidth
          />
        </form>
      </Modal>

      <Modal
        isOpen={showRememberModal}
        onClose={() => setShowRememberModal(false)}
        title="Don't Ask on This Device?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowRememberModal(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => handleRememberDevice(true)}>
              Don't Ask
            </Button>
          </>
        }
      >
        <p>
          The app will open without a password or biometrics on this device. To do so, the key that
          decrypts your cards is kept on the device.
        </p>
        <p>
          Anyone who can use this device could then read your cards. Lock Now in Settings turns this off.
        </p>
      </Modal>

      <Modal
        isOpen={showPasswordModal}
        onClose={closePasswordModal}
        title={vaultHasPassword ? 'Change Password' : 'Set a Password'}
        footer={
          <>
            <Button variant="secondary" onClick={closePasswordModal} disabled={isSavingPassword}>
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="vault-password-form"
              loading={isSavingPassword}
              disabled={!newPassword || (needsCurrentPassword && !currentPassword)}
            >
              Save
            </Button>
          </>
        }
      >
        <form id="vault-password-form" onSubmit={handlePasswordSubmit} className="settings-actions">
          {passkeyEnabled && <p>Touch ID / Face ID will confirm the change.</p>}
          {needsCurrentPassword && (
            <Input
              type="password"
              label="Current Password"
              value={currentPassword}
              onChange={e => {
                setCurrentPassword(e.target.value)
                setPasswordError(undefined)
              }}
              autoComplete="current-password"
              autoFocus
              fullWidth
            />
          )}
          <Input
            type="password"
            label="New Password"
            value={newPassword}
            onChange={e => {
              setNewPassword(e.target.value)
              setPasswordError(undefined)
            }}
            autoComplete="new-password"
            autoFocus={!needsCurrentPassword}
            fullWidth
          />
          <Input
            type="password"
            label="Confirm New Password"
            value={confirmNewPassword}
            onChange={e => {
              setConfirmNewPassword(e.target.value)
              setPasswordError(undefined)
            }}
            error={passwordError}
            autoComplete="new-password"
            fullWidth
          />
        </form>
      </Modal>

      <Modal
        isOpen={showExportModal}
        onClose={closeExportModal}
        title="Backup Password"
        footer={
          <>
            <Button variant="secondary" onClick={closeExportModal} disabled={isExporting}>
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="export-password-form"
              loading={isExporting}
              disabled={!exportPassword}
            >
              Export
            </Button>
          </>
        }
      >
        <form id="export-password-form" onSubmit={handleExportPasswordSubmit} className="settings-actions">
          <p>
            {vaultHasPassword
              ? 'Unlock with your password once to protect backups with it. Until then, choose a password for this backup. You will need it to import the file.'
              : 'This vault has no password: choose one for this backup. You will need it to import the file.'}
          </p>
          <Input
            type="password"
            label="Backup Password"
            value={exportPassword}
            onChange={e => {
              setExportPassword(e.target.value)
              setExportPasswordError(undefined)
            }}
            autoComplete="new-password"
            autoFocus
            fullWidth
          />
          <Input
            type="password"
            label="Confirm Backup Password"
            value={confirmExportPassword}
            onChange={e => {
              setConfirmExportPassword(e.target.value)
              setExportPasswordError(undefined)
            }}
            error={exportPasswordError}
            autoComplete="new-password"
            fullWidth
          />
        </form>
      </Modal>

      <ShareURLModal
        isOpen={shareUrl !== null}
        onClose={() => setShareUrl(null)}
        url={shareUrl?.url || ''}
        password={shareUrl?.password || ''}
      />

    </div>
  )
}
