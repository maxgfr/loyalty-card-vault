import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { UnlockPage } from './UnlockPage'
import * as storage from '../../lib/storage'
import * as passkey from '../../lib/passkey'
import * as appUpdate from '../../lib/app-update'

vi.mock('../../lib/storage', async importOriginal => {
  const actual = await importOriginal<typeof import('../../lib/storage')>()
  return {
    ...actual,
    clearAllData: vi.fn(async () => {}),
    enablePasskeyUnlock: vi.fn(async () => {}),
    exportEncryptedCopy: vi.fn(async () => ({ blob: new Blob(['{}']), skipped: 0 })),
    getPasskeyPlace: vi.fn(async () => 'here'),
    hasPasskeyUnlock: vi.fn(async () => false),
    hasPassword: vi.fn(async () => true),
    isVaultFormatSupported: vi.fn(async () => true),
    unlockVault: vi.fn(async () => {}),
    unlockWithPasskey: vi.fn(async () => {}),
  }
})
vi.mock('../../lib/app-update', () => ({ updateApp: vi.fn(), reloadIfReplaced: vi.fn(() => false) }))
vi.mock('../../lib/backup', () => ({ downloadBackup: vi.fn() }))
vi.mock('../../lib/passkey', async importOriginal => ({
  ...(await importOriginal<typeof import('../../lib/passkey')>()),
  isPasskeyAvailable: vi.fn(async () => true),
  openFormerAddress: vi.fn(),
}))

describe('UnlockPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(storage.isVaultFormatSupported).mockResolvedValue(true)
    vi.mocked(storage.hasPassword).mockResolvedValue(true)
    vi.mocked(storage.hasPasskeyUnlock).mockResolvedValue(false)
  })

  it('a vault of a newer version: asks to update the app, and offers no erase', async () => {
    vi.mocked(storage.isVaultFormatSupported).mockResolvedValue(false)
    render(<UnlockPage onUnlock={vi.fn()} onErased={vi.fn()} />)

    expect(await screen.findByText(/This vault was made by a newer version/)).toBeInTheDocument()
    expect(screen.getByText(/your\s+cards are kept on this device/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Update the App' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /erase|reset|forgot/i })).not.toBeInTheDocument()
    expect(storage.unlockWithPasskey).not.toHaveBeenCalled()
  })

  it('a password refused as from a newer version shows the same screen', async () => {
    vi.mocked(storage.unlockVault).mockRejectedValueOnce(new storage.UnsupportedVaultError())
    const { container } = render(<UnlockPage onUnlock={vi.fn()} onErased={vi.fn()} />)

    await screen.findByTestId('unlock-form')
    fireEvent.change(container.querySelector('input[type="password"]')!, { target: { value: 'Secret123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }))
    expect(await screen.findByTestId('vault-newer-version')).toBeInTheDocument()
  })

  it('a password that fails because the app was updated under the page reloads it', async () => {
    vi.mocked(storage.unlockVault).mockRejectedValue(new Error('Failed to fetch dynamically imported module'))
    vi.mocked(appUpdate.reloadIfReplaced).mockReturnValueOnce(true)
    const { container } = render(<UnlockPage onUnlock={vi.fn()} onErased={vi.fn()} />)
    await screen.findByTestId('unlock-form')
    const unlock = () => {
      fireEvent.change(container.querySelector('input[type="password"]')!, { target: { value: 'Secret123' } })
      fireEvent.click(screen.getByRole('button', { name: 'Unlock' }))
    }
    unlock()
    await waitFor(() => expect(appUpdate.reloadIfReplaced).toHaveBeenCalledOnce())
    expect(screen.queryByText(/Could not open the vault/)).not.toBeInTheDocument()

    // Not updated: a failure is said
    unlock()
    expect(await screen.findByText(/Could not open the vault/)).toBeInTheDocument()

    // A wrong password is one, updated or not
    vi.mocked(storage.unlockVault).mockRejectedValue(new storage.WrongPasswordError())
    unlock()
    expect(await screen.findByText('Wrong password')).toBeInTheDocument()
    expect(appUpdate.reloadIfReplaced).toHaveBeenCalledTimes(2)
  })

  it('so does a passkey, unless its prompt was dismissed', async () => {
    vi.mocked(storage.hasPasskeyUnlock).mockResolvedValue(true)
    vi.mocked(storage.unlockWithPasskey).mockRejectedValueOnce(new passkey.PasskeyCancelledError())
    render(<UnlockPage onUnlock={vi.fn()} onErased={vi.fn()} promptPasskey={false} />)
    const button = await screen.findByTestId('passkey-unlock')
    fireEvent.click(button)
    await waitFor(() => expect(button).toBeEnabled())
    expect(appUpdate.reloadIfReplaced).not.toHaveBeenCalled()

    vi.mocked(storage.unlockWithPasskey).mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module'))
    vi.mocked(appUpdate.reloadIfReplaced).mockReturnValueOnce(true)
    fireEvent.click(button)
    await waitFor(() => expect(appUpdate.reloadIfReplaced).toHaveBeenCalledOnce())
    expect(screen.queryByText(/Biometric unlock failed/)).not.toBeInTheDocument()
  })

  it('erasing needs the word typed, and offers an encrypted copy first', async () => {
    const onErased = vi.fn()
    render(<UnlockPage onUnlock={vi.fn()} onErased={onErased} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Forgot your password?' }))
    const erase = screen.getByRole('button', { name: 'Erase All Cards' })
    expect(erase).toBeDisabled()
    fireEvent.click(erase)
    expect(storage.clearAllData).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Save an Encrypted Copy' }))
    await waitFor(() => expect(storage.exportEncryptedCopy).toHaveBeenCalledOnce())

    await screen.findByTestId('encrypted-copy-started')

    fireEvent.click(screen.getByTestId('erase-file-checked'))
    fireEvent.change(screen.getByTestId('erase-confirm'), { target: { value: 'delete' } })
    expect(erase).toBeDisabled()
    fireEvent.change(screen.getByTestId('erase-confirm'), { target: { value: ' erase ' } })
    expect(erase).toBeEnabled()
    fireEvent.click(erase)
    await waitFor(() => expect(onErased).toHaveBeenCalledOnce())
    expect(storage.clearAllData).toHaveBeenCalledOnce()
  })

  it('erasing forgets the tag the list was filtered by, which was not encrypted', async () => {
    localStorage.setItem('loyalty-card-vault:selected-tag', 'Pharmacy')
    localStorage.setItem('another-app:key', 'kept')
    const onErased = vi.fn()
    render(<UnlockPage onUnlock={vi.fn()} onErased={onErased} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Forgot your password?' }))
    fireEvent.click(screen.getByTestId('save-encrypted-copy'))
    await screen.findByRole('button', { name: 'Save the Encrypted Copy Again' })
    fireEvent.click(screen.getByTestId('erase-file-checked'))
    fireEvent.change(screen.getByTestId('erase-confirm'), { target: { value: 'erase' } })
    fireEvent.click(screen.getByRole('button', { name: 'Erase All Cards' }))
    await waitFor(() => expect(onErased).toHaveBeenCalledOnce())
    expect(localStorage.getItem('loyalty-card-vault:selected-tag')).toBeNull()
    expect(localStorage.getItem('another-app:key')).toBe('kept')
  })

  it('never says that the copy is saved, and does not erase until the file is said to be checked', async () => {
    render(<UnlockPage onUnlock={vi.fn()} onErased={vi.fn()} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Forgot your password?' }))
    const erase = screen.getByRole('button', { name: 'Erase All Cards' })
    // Ticked too early: the download asked for afterwards may be cancelled
    fireEvent.click(screen.getByTestId('erase-file-checked'))
    fireEvent.click(screen.getByRole('button', { name: 'Save an Encrypted Copy' }))
    expect(await screen.findByTestId('encrypted-copy-started')).toHaveTextContent(
      'Download started. The app cannot see whether the file was saved'
    )
    expect(screen.queryByText(/Copy Saved/)).not.toBeInTheDocument()

    fireEvent.change(screen.getByTestId('erase-confirm'), { target: { value: 'ERASE' } })
    expect(erase).toBeDisabled()
    fireEvent.click(erase)
    expect(storage.clearAllData).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('erase-file-checked'))
    expect(erase).toBeEnabled()
  })

  it('tells how many records the encrypted copy could not hold', async () => {
    vi.mocked(storage.exportEncryptedCopy).mockResolvedValueOnce({ blob: new Blob(['{}']), skipped: 2 })
    render(<UnlockPage onUnlock={vi.fn()} onErased={vi.fn()} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Forgot your password?' }))
    expect(screen.queryByTestId('encrypted-copy-skipped')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save an Encrypted Copy' }))
    expect(await screen.findByTestId('encrypted-copy-skipped')).toHaveTextContent(
      '2 records could not be put in the copy: erasing deletes them for good.'
    )
  })

  describe('a vault copied from the former address, with its passkey only', () => {
    const address = { ask: vi.fn(), close: vi.fn() }
    const former = () => screen.findByRole('button', { name: 'Unlock with My maxgfr.github.io Passkey' })

    beforeEach(() => {
      vi.mocked(storage.hasPassword).mockResolvedValue(false)
      vi.mocked(storage.hasPasskeyUnlock).mockResolvedValue(true)
      vi.mocked(storage.getPasskeyPlace).mockResolvedValue('unknown')
      vi.mocked(passkey.openFormerAddress).mockReturnValue(address)
    })

    it('asks for nothing by itself, and opens the window of that address in the click', async () => {
      const onUnlock = vi.fn()
      render(<UnlockPage onUnlock={onUnlock} onErased={vi.fn()} />)
      const button = await former()
      expect(storage.unlockWithPasskey).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: 'I Made My Passkey at This Address' })).toBeInTheDocument()

      fireEvent.click(button)
      // Nothing awaited since the click: the browser would block it
      expect(passkey.openFormerAddress).toHaveBeenCalledOnce()
      fireEvent.click(await screen.findByRole('button', { name: 'Make a Passkey for This Address' }))
      await waitFor(() => expect(onUnlock).toHaveBeenCalledOnce())
      expect(storage.unlockWithPasskey).toHaveBeenCalledWith(address.ask)
      expect(address.close).toHaveBeenCalledOnce()
      expect(storage.enablePasskeyUnlock).toHaveBeenCalledOnce()
    })

    it('opens without a new passkey when it is declined or not made', async () => {
      vi.mocked(storage.getPasskeyPlace).mockResolvedValue('former')
      vi.mocked(storage.enablePasskeyUnlock).mockRejectedValueOnce(new passkey.PasskeyCancelledError())
      const onUnlock = vi.fn()
      render(<UnlockPage onUnlock={onUnlock} onErased={vi.fn()} />)
      fireEvent.click(await former())
      expect(screen.queryByTestId('passkey-unlock')).not.toBeInTheDocument()
      fireEvent.click(await screen.findByRole('button', { name: 'Make a Passkey for This Address' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('The one you have still works')
      expect(onUnlock).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'Not Now' }))
      expect(onUnlock).toHaveBeenCalledOnce()
    })

    it('says so when the window is blocked, and stays locked', async () => {
      vi.mocked(passkey.openFormerAddress).mockImplementation(() => {
        throw new passkey.PopupBlockedError()
      })
      const onUnlock = vi.fn()
      render(<UnlockPage onUnlock={onUnlock} onErased={vi.fn()} />)
      fireEvent.click(await former())
      expect(await screen.findByRole('alert')).toHaveTextContent('The browser blocked the window of maxgfr.github.io')
      expect(onUnlock).not.toHaveBeenCalled()
    })
  })
})
