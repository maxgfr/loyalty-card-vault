import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { SettingsPage } from './SettingsPage'
import * as storage from '../../lib/storage'

vi.mock('../../lib/storage', async importOriginal => ({
  ...(await importOriginal<typeof import('../../lib/storage')>()),
  clearAllData: vi.fn(async () => {}),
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
})
