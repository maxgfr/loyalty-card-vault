import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react'
import App from './App'
import * as storage from './lib/storage'
import type { LoyaltyCard, ScanResult } from './types'

const vaultChange = vi.hoisted(() => ({ listener: null as null | (() => void) }))

vi.mock('./lib/storage', async importOriginal => {
  const actual = await importOriginal<typeof import('./lib/storage')>()
  return {
    ...actual,
    countPlainCards: vi.fn(async () => 0),
    getAllCards: vi.fn(async () => []),
    getLastOpenCard: vi.fn(async () => null),
    getSettings: vi.fn(async () => ({ useEncryption: true, theme: 'auto', defaultBarcodeFormat: 'QR_CODE' })),
    getVaultState: vi.fn(),
    hasPasskeyUnlock: vi.fn(async () => false),
    hasPassword: vi.fn(async () => false),
    isVaultFormatSupported: vi.fn(async () => true),
    lockVault: vi.fn(async () => true),
    onVaultChange: vi.fn((listener: () => void) => {
      vaultChange.listener = listener
      return () => {}
    }),
    saveLastOpenCard: vi.fn(async () => {}),
  }
})

// No camera in jsdom
vi.mock('./components/scanner/BarcodeScanner', () => ({
  BarcodeScanner: ({ onScan }: { onScan: (result: ScanResult) => void }) => (
    <button onClick={() => onScan({ text: '4006381333931', format: 'EAN_13', timestamp: 1 })}>Point at a Card</button>
  ),
}))

vi.mock('./components/settings/SettingsPage', () => ({
  SettingsPage: ({ onLock }: { onLock: () => void }) => <button onClick={onLock}>Lock Now</button>,
}))

const START_ERROR = /could not be opened on this launch/

describe('App start', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vaultChange.listener = null
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('leaves the start error once another tab opened the vault and it reads as open', async () => {
    vi.mocked(storage.getVaultState).mockRejectedValueOnce(new Error('pqbox failed to load'))
    render(<App />)
    expect(await screen.findByText(START_ERROR)).toBeInTheDocument()

    vi.mocked(storage.getVaultState).mockResolvedValue('unlocked')
    await act(async () => vaultChange.listener?.())
    await waitFor(() => expect(screen.queryByText(START_ERROR)).not.toBeInTheDocument())
    expect(await screen.findByText('No cards yet')).toBeInTheDocument()
  })

  it('a vault moved by another window at the same time: reads it again, without an error', async () => {
    // Two windows moving a 1.12 vault at once: the one that loses sees the vault changed
    vi.mocked(storage.getVaultState)
      .mockRejectedValueOnce(new storage.VaultChangedError())
      .mockResolvedValue('unlocked')
    render(<App />)

    expect(await screen.findByText('No cards yet')).toBeInTheDocument()
    expect(screen.queryByText(START_ERROR)).not.toBeInTheDocument()
    expect(storage.getVaultState).toHaveBeenCalledTimes(2)
  })
})

describe('Lock Now', () => {
  it('on a vault that has no other way in left keeps it open, and never says that it is lost', async () => {
    // Its passkey was removed in another tab, after this page of Settings was opened
    vi.mocked(storage.getVaultState).mockResolvedValue('unlocked')
    vi.mocked(storage.lockVault).mockResolvedValue(false)
    location.hash = '#/settings'
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Lock Now' }))

    expect(await screen.findByText(/Add a password or a passkey/)).toBeInTheDocument()
    expect(await screen.findByText('No cards yet')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /erase|start over|forgot/i })).not.toBeInTheDocument()
  })
})

describe('what is read of the cards', () => {
  const card: LoyaltyCard = {
    id: 'a',
    name: 'Bakery',
    barcodeData: '42',
    barcodeFormat: 'QR_CODE',
    color: '#123456',
    tags: ['health'],
    createdAt: 1,
    updatedAt: 1,
  }
  const lock = async () => {
    vi.mocked(storage.getVaultState).mockResolvedValue('locked')
    await act(async () => vaultChange.listener?.())
    await screen.findByTestId('unlock-form')
  }
  const unlock = async () => {
    vi.mocked(storage.getVaultState).mockResolvedValue('unlocked')
    await act(async () => vaultChange.listener?.())
  }
  beforeEach(() => {
    vi.mocked(storage.getVaultState).mockResolvedValue('unlocked')
    vi.mocked(storage.hasPassword).mockResolvedValue(true)
    vi.mocked(storage.getAllCards).mockResolvedValue([card, { ...card, id: 'b', name: 'Florist', tags: [] }])
  })

  it('a scanned number goes to the form, never to the address, and is gone with the lock', async () => {
    location.hash = '#/scan'
    render(<App />)
    fireEvent.click(await screen.findByText('Point at a Card'))
    expect(await screen.findByDisplayValue('4006381333931')).toBeInTheDocument()
    expect(location.hash).toBe('#/add')
    await lock()
    expect(location.hash).toBe('#/add')
    await unlock()
    expect(await screen.findByText('Barcode Data')).toBeInTheDocument()
    expect(screen.queryByDisplayValue('4006381333931')).not.toBeInTheDocument()
  })

  it('a scan that was canceled is not in the next card, added by hand', async () => {
    location.hash = '#/scan'
    render(<App />)
    fireEvent.click(await screen.findByText('Point at a Card'))
    expect(await screen.findByDisplayValue('4006381333931')).toBeInTheDocument()
    act(() => void (location.hash = '#/scan'))
    await screen.findByText('Point at a Card')
    act(() => void (location.hash = '#/add'))
    expect(await screen.findByText('Barcode Data')).toBeInTheDocument()
    expect(screen.queryByDisplayValue('4006381333931')).not.toBeInTheDocument()
  })

  it('the selected tag stays from one page to another, is written nowhere, and is gone with the lock', async () => {
    // As an earlier version left it
    localStorage.setItem('loyalty-card-vault:selected-tag', 'health')
    location.hash = '#/'
    render(<App />)
    const tag = () => screen.findByRole('button', { name: 'health' })
    expect(await tag()).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(await tag())
    expect(screen.queryByText('Florist')).not.toBeInTheDocument()
    act(() => void (location.hash = '#/settings'))
    await screen.findByRole('button', { name: 'Lock Now' })
    act(() => void (location.hash = '#/'))
    expect(await tag()).toHaveAttribute('aria-pressed', 'true')
    expect(localStorage).toHaveLength(0)
    await lock()
    await unlock()
    expect(await tag()).toHaveAttribute('aria-pressed', 'false')
  })
})
