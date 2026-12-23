import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { useCards } from './useCards'
import * as storage from '../lib/storage'
import * as crypto from '../lib/crypto'

vi.mock('../lib/storage')
vi.mock('../lib/crypto')

describe('useCards', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(storage.getSettings).mockResolvedValue({
      useEncryption: false,
      theme: 'auto',
      defaultBarcodeFormat: 'QR_CODE',
    })
    vi.mocked(storage.getAllCards).mockResolvedValue([])
    vi.mocked(crypto.generateId).mockReturnValue('test-id-123')
  })

  it('loads cards on mount', async () => {
    const mockCards = [
      {
        id: '1',
        name: 'Test Card',
        storeName: 'Test Store',
        barcodeData: '123456',
        barcodeFormat: 'QR_CODE' as const,
        color: '#FF5733',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ]

    vi.mocked(storage.getAllCards).mockResolvedValue(mockCards)

    const { result } = renderHook(() => useCards())

    expect(result.current.isLoading).toBe(true)

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
    })

    expect(result.current.cards).toEqual(mockCards)
    expect(result.current.error).toBe(null)
  })

  it('handles loading error', async () => {
    vi.mocked(storage.getAllCards).mockRejectedValue(new Error('Database error'))

    const { result } = renderHook(() => useCards())

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
    })

    expect(result.current.cards).toEqual([])
    expect(result.current.error).toBe('Database error')
  })

  it('adds a new card', async () => {
    vi.mocked(storage.saveCard).mockResolvedValue()
    vi.mocked(storage.getAllCards).mockResolvedValue([])

    const { result } = renderHook(() => useCards())

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
    })

    const newCardData = {
      name: 'New Card',
      storeName: 'New Store',
      barcodeData: '789',
      barcodeFormat: 'QR_CODE' as const,
      color: '#00FF00',
    }

    await act(async () => {
      await result.current.addCard(newCardData)
    })

    expect(storage.saveCard).toHaveBeenCalled()

    await waitFor(() => {
      expect(result.current.cards).toHaveLength(1)
    })
    expect(result.current.cards[0]).toMatchObject(newCardData)
    expect(result.current.cards[0].id).toBe('test-id-123')
  })

  it('updates an existing card', async () => {
    const existingCard = {
      id: 'card-1',
      name: 'Old Name',
      storeName: 'Old Store',
      barcodeData: '123',
      barcodeFormat: 'QR_CODE' as const,
      color: '#FF0000',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }

    vi.mocked(storage.getAllCards).mockResolvedValue([existingCard])
    vi.mocked(storage.editCard).mockResolvedValue({ ...existingCard, name: 'New Name' })

    const { result } = renderHook(() => useCards())

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
    })

    await act(async () => {
      await result.current.updateCard('card-1', { name: 'New Name' })
    })

    expect(storage.editCard).toHaveBeenCalledWith('card-1', { name: 'New Name' }, existingCard)

    await waitFor(() => {
      expect(result.current.cards[0].name).toBe('New Name')
    })
    expect(result.current.cards[0].storeName).toBe('Old Store')
  })

  it('deletes a card', async () => {
    const existingCard = {
      id: 'card-1',
      name: 'Test Card',
      storeName: 'Test Store',
      barcodeData: '123',
      barcodeFormat: 'QR_CODE' as const,
      color: '#FF0000',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }

    vi.mocked(storage.getAllCards).mockResolvedValue([existingCard])
    vi.mocked(storage.deleteCard).mockResolvedValue()

    const { result } = renderHook(() => useCards())

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
    })

    expect(result.current.cards).toHaveLength(1)

    await act(async () => {
      await result.current.deleteCard('card-1')
    })

    expect(storage.deleteCard).toHaveBeenCalledWith('card-1')

    await waitFor(() => {
      expect(result.current.cards).toHaveLength(0)
    })
  })

  it('refreshes cards', async () => {
    const mockCards = [
      {
        id: '1',
        name: 'Test Card',
        storeName: 'Test Store',
        barcodeData: '123',
        barcodeFormat: 'QR_CODE' as const,
        color: '#FF5733',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ]

    vi.mocked(storage.getAllCards).mockResolvedValue([])

    const { result } = renderHook(() => useCards())

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
    })

    expect(result.current.cards).toHaveLength(0)

    vi.mocked(storage.getAllCards).mockResolvedValue(mockCards)

    await act(async () => {
      await result.current.refreshCards()
    })

    await waitFor(() => {
      expect(result.current.cards).toHaveLength(1)
    })
  })

  it('marks a card as used without changing updatedAt', async () => {
    const existingCard = {
      id: 'card-1',
      name: 'Test Card',
      barcodeData: '123',
      barcodeFormat: 'QR_CODE' as const,
      color: '#FF0000',
      createdAt: 1000,
      updatedAt: 1000,
    }

    vi.mocked(storage.getAllCards).mockResolvedValue([existingCard])
    vi.mocked(storage.saveCard).mockResolvedValue()

    const { result } = renderHook(() => useCards())

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
    })

    await act(async () => {
      await result.current.markCardUsed('card-1')
    })

    expect(storage.saveCard).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'card-1', updatedAt: 1000, lastUsedAt: expect.any(Number) })
    )
    expect(result.current.cards[0].lastUsedAt).toBeGreaterThan(1000)
    expect(result.current.cards[0].updatedAt).toBe(1000)
  })

  it('moves the last opened card to the top', async () => {
    const baseCard = {
      barcodeData: '123',
      barcodeFormat: 'QR_CODE' as const,
      color: '#FF0000',
      createdAt: 1000,
    }

    vi.mocked(storage.getAllCards).mockResolvedValue([
      { ...baseCard, id: 'recent', name: 'Recent', updatedAt: 2000 },
      { ...baseCard, id: 'older', name: 'Older', updatedAt: 1000 },
    ])
    vi.mocked(storage.saveCard).mockResolvedValue()

    const { result } = renderHook(() => useCards())

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
    })

    expect(result.current.cards.map(c => c.id)).toEqual(['recent', 'older'])

    await act(async () => {
      await result.current.markCardUsed('older')
    })

    expect(result.current.cards.map(c => c.id)).toEqual(['older', 'recent'])
  })

  it('throws error when updating non-existent card', async () => {
    vi.mocked(storage.getAllCards).mockResolvedValue([])

    const { result } = renderHook(() => useCards())

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
    })

    await expect(result.current.updateCard('non-existent', { name: 'New Name' })).rejects.toThrow(
      'Card not found'
    )
  })
})
