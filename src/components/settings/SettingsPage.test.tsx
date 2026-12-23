import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { SettingsPage } from './SettingsPage'
import * as storage from '../../lib/storage'
import * as backup from '../../lib/backup'
import * as passkey from '../../lib/passkey'

vi.mock('../../lib/storage', async importOriginal => ({
  ...(await importOriginal<typeof import('../../lib/storage')>()),
  clearAllData: vi.fn(async () => {}),
  countUnreadableCards: vi.fn(async () => 0),
  enablePasskeyUnlock: vi.fn(async () => {}),
  exportEncryptedCopy: vi.fn(async () => ({ blob: new Blob(['{}']), skipped: 0 })),
  getPasskeyPlace: vi.fn(async () => 'here'),
  getSettings: vi.fn(async () => ({ useEncryption: true, theme: 'auto', defaultBarcodeFormat: 'QR_CODE' })),
  hasPasskeyUnlock: vi.fn(async () => false),
  hasPassword: vi.fn(async () => true),
  isDeviceRemembered: vi.fn(async () => false),
  saveLastBackup: vi.fn(async () => {}),
}))
vi.mock('../../lib/backup', async importOriginal => ({
  ...(await importOriginal<typeof import('../../lib/backup')>()),
  downloadBackup: vi.fn(),
  exportBackup: vi.fn(async () => new Blob(['{}'])),
}))
vi.mock('../../lib/passkey', async importOriginal => ({
  ...(await importOriginal<typeof import('../../lib/passkey')>()),
  isPasskeyAvailable: vi.fn(async () => false),
}))

async function openReset() {
  render(<SettingsPage onBack={vi.fn()} onRefreshCards={vi.fn()} onLock={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Reset All Data' }))
  return screen.getByRole('button', { name: 'Reset Everything' })
}

describe('SettingsPage: a backup before a reset', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(storage.countUnreadableCards).mockResolvedValue(0)
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
  })

  it('a download that may have been cancelled does not count as a saved backup', async () => {
    const reset = await openReset()
    fireEvent.click(screen.getByTestId('erase-file-checked'))
    fireEvent.click(screen.getByTestId('reset-backup'))

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Backup download started. The app cannot see whether the file was saved'
    )
    expect(screen.getByTestId('last-backup')).toHaveTextContent('Last backup download started on this device')
    expect(screen.queryByText(/exported successfully/)).not.toBeInTheDocument()

    // The word alone does not erase, nor does a box ticked before the download
    fireEvent.change(screen.getByTestId('erase-confirm'), { target: { value: 'ERASE' } })
    expect(reset).toBeDisabled()
    fireEvent.click(reset)
    expect(storage.clearAllData).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('erase-file-checked'))
    expect(reset).toBeEnabled()
  })

  it('says how many records no backup can hold, before anything is exported or erased', async () => {
    vi.mocked(storage.countUnreadableCards).mockResolvedValue(2)
    await openReset()

    expect(await screen.findByTestId('reset-unreadable')).toHaveTextContent(
      '2 records of this vault cannot be read by this version: a backup leaves them out, and erasing deletes them for good.'
    )
    fireEvent.click(screen.getByTestId('reset-encrypted-copy'))
    await waitFor(() => expect(storage.exportEncryptedCopy).toHaveBeenCalledOnce())
    expect(backup.downloadBackup).toHaveBeenCalledOnce()
  })

  it('an export that leaves records out is not said to be complete', async () => {
    vi.mocked(storage.countUnreadableCards).mockResolvedValue(1)
    render(<SettingsPage onBack={vi.fn()} onRefreshCards={vi.fn()} onLock={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: /Export Backup/ }))

    expect(await screen.findByRole('alert')).toHaveTextContent('not complete. 1 record of this vault cannot be read')
    expect(backup.downloadBackup).toHaveBeenCalledOnce()
  })
})

describe('SettingsPage: a passkey made at the former address', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
  })

  it('can be replaced by one made for this address', async () => {
    vi.mocked(storage.hasPasskeyUnlock).mockResolvedValueOnce(true)
    vi.mocked(storage.hasPassword).mockResolvedValueOnce(false)
    vi.mocked(storage.getPasskeyPlace).mockResolvedValueOnce('former')
    vi.mocked(passkey.isPasskeyAvailable).mockResolvedValueOnce(true)
    render(<SettingsPage onBack={vi.fn()} onRefreshCards={vi.fn()} onLock={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Make a Passkey for This Address' }))

    expect(await screen.findByText('The passkey made for this address now opens your vault.')).toBeInTheDocument()
    expect(storage.enablePasskeyUnlock).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button', { name: 'Make a Passkey for This Address' })).not.toBeInTheDocument()
  })
})
