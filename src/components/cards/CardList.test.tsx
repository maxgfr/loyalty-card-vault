import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { CardList } from './CardList'
import type { LoyaltyCard } from '../../types'

// Mock CSS imports
vi.mock('./CardList.css', () => ({}))
vi.mock('./CardItem.css', () => ({}))
vi.mock('../layout/Header.css', () => ({}))
vi.mock('../ui/Input.css', () => ({}))

describe('CardList', () => {
  const mockCards: LoyaltyCard[] = [
    {
      id: 'card-1',
      name: 'Starbucks Rewards',
      storeName: 'Starbucks',
      barcodeData: '123456',
      barcodeFormat: 'QR_CODE',
      color: '#00704A',
      tags: ['coffee', 'food'],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    },
    {
      id: 'card-2',
      name: 'Target Circle',
      storeName: 'Target',
      barcodeData: '789012',
      barcodeFormat: 'EAN_13',
      color: '#CC0000',
      tags: ['retail'],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    },
  ]

  const mockOnCardClick = vi.fn()
  const noTag = { selectedTag: null, onSelectTag: vi.fn() }

  it('renders empty state when no cards', () => {
    render(<CardList {...noTag} cards={[]} onCardClick={mockOnCardClick} />)

    expect(screen.getByText('No cards yet')).toBeInTheDocument()
    expect(screen.getByText('Add your first card to get started')).toBeInTheDocument()
  })

  it('renders cards with names', () => {
    render(<CardList {...noTag} cards={mockCards} onCardClick={mockOnCardClick} />)

    expect(screen.getByText('Starbucks Rewards')).toBeInTheDocument()
    expect(screen.getByText('Target Circle')).toBeInTheDocument()
  })

  it('renders header with title and card count', () => {
    render(<CardList {...noTag} cards={mockCards} onCardClick={mockOnCardClick} />)

    expect(screen.getByText('Loyalty Vault Card')).toBeInTheDocument()
    expect(screen.getByText('2 cards')).toBeInTheDocument()
  })

  describe('selected tag', () => {
    it('filters the list, and is chosen, or not any more, through the app', () => {
      const onSelectTag = vi.fn()
      render(<CardList cards={mockCards} onCardClick={mockOnCardClick} selectedTag="retail" onSelectTag={onSelectTag} />)

      expect(screen.getByRole('button', { name: 'retail' })).toHaveClass('card-list-tag--active')
      expect(screen.getByText('Target Circle')).toBeInTheDocument()
      expect(screen.queryByText('Starbucks Rewards')).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'All' }))
      fireEvent.click(screen.getByRole('button', { name: 'retail' }))
      expect(onSelectTag.mock.calls).toEqual([[null], ['retail']])
    })

    it('falls back to All when no card has the tag any more', () => {
      render(<CardList {...noTag} cards={mockCards} onCardClick={mockOnCardClick} selectedTag="gone" />)

      expect(screen.getByRole('button', { name: 'All' })).toHaveClass('card-list-tag--active')
      expect(screen.getByText('Starbucks Rewards')).toBeInTheDocument()
      expect(screen.getByText('Target Circle')).toBeInTheDocument()
    })

    it('keeps the tag while cards are still loading', () => {
      const props = { ...noTag, onCardClick: mockOnCardClick, selectedTag: 'retail' }
      const { rerender } = render(<CardList {...props} cards={[]} />)
      rerender(<CardList {...props} cards={mockCards} />)

      expect(props.onSelectTag).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: 'retail' })).toHaveClass('card-list-tag--active')
    })
  })

  it('finds a card whatever the accents, and with the space a phone keyboard adds', () => {
    const cards = [{ ...mockCards[0], name: 'Café Crème', storeName: undefined }, mockCards[1]]
    render(<CardList {...noTag} cards={cards} onCardClick={mockOnCardClick} />)
    fireEvent.change(screen.getByPlaceholderText('Search cards...'), { target: { value: 'cafe creme ' } })
    expect(screen.getByText('Café Crème')).toBeInTheDocument()
    expect(screen.queryByText('Target Circle')).not.toBeInTheDocument()
  })
})
