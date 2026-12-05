import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, act } from '@testing-library/react'
import App from './App'
import * as storage from './lib/storage'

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
    onVaultChange: vi.fn((listener: () => void) => {
      vaultChange.listener = listener
      return () => {}
    }),
    saveLastOpenCard: vi.fn(async () => {}),
  }
})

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
