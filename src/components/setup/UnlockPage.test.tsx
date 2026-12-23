import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { UnlockPage } from './UnlockPage'
import * as storage from '../../lib/storage'

vi.mock('../../lib/storage', async importOriginal => {
  const actual = await importOriginal<typeof import('../../lib/storage')>()
  return {
    ...actual,
    clearAllData: vi.fn(async () => {}),
    exportEncryptedCopy: vi.fn(async () => ({ blob: new Blob(['{}']), skipped: 0 })),
    hasPasskeyUnlock: vi.fn(async () => false),
    hasPassword: vi.fn(async () => true),
    isVaultFormatSupported: vi.fn(async () => true),
    unlockVault: vi.fn(async () => {}),
    unlockWithPasskey: vi.fn(async () => {}),
  }
})
vi.mock('../../lib/backup', () => ({ downloadBackup: vi.fn() }))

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
})
