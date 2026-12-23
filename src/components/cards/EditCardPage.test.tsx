import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { EditCardPage } from './EditCardPage'
import type { LoyaltyCard } from '../../types'

describe('EditCardPage', () => {
  const card: LoyaltyCard = {
    id: 'card-1',
    name: 'Starbucks Rewards',
    storeName: 'Starbucks',
    barcodeData: '123456',
    barcodeFormat: 'QR_CODE',
    color: '#00704A',
    tags: ['coffee', 'food'],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }

  /** What the form opened with, given along with what it sends */
  const opened = {
    name: 'Starbucks Rewards',
    storeName: 'Starbucks',
    barcodeData: '123456',
    barcodeFormat: 'QR_CODE',
    color: '#00704A',
    notes: '',
    tags: ['coffee', 'food'],
  }

  it('pre-fills the existing tags', () => {
    render(<EditCardPage card={card} onBack={vi.fn()} onUpdate={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Remove coffee' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove food' })).toBeInTheDocument()
  })

  it('keeps the existing tags when saving without changes', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined)
    render(<EditCardPage card={card} onBack={vi.fn()} onUpdate={onUpdate} />)

    fireEvent.click(screen.getByRole('button', { name: 'Update Card' }))

    await waitFor(() => expect(onUpdate).toHaveBeenCalledOnce())
    expect(onUpdate).toHaveBeenCalledWith('card-1', expect.objectContaining({ tags: ['coffee', 'food'] }), opened)
  })

  it('a save that fails keeps the page and what was typed, and says so', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const onBack = vi.fn()
    const onUpdate = vi.fn().mockRejectedValue(new Error('QuotaExceededError'))
    render(<EditCardPage card={card} onBack={onBack} onUpdate={onUpdate} />)

    fireEvent.change(screen.getByLabelText('Notes (optional)'), { target: { value: 'PIN 1234' } })
    fireEvent.click(screen.getByRole('button', { name: 'Update Card' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('What you typed is still here')
    expect(screen.getByLabelText('Notes (optional)')).toHaveValue('PIN 1234')
    expect(onBack).not.toHaveBeenCalled()
  })

  it('choosing a store suggestion does not replace the tags, the notes and the color of the card', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined)
    const mine = { ...card, name: 'My coffee', notes: 'PIN 1234', color: '#123456' }
    render(<EditCardPage card={mine} onBack={vi.fn()} onUpdate={onUpdate} />)

    fireEvent.change(screen.getByLabelText('Card Name'), { target: { value: 'Starbucks' } })
    fireEvent.click(await screen.findByRole('button', { name: /^Starbucks/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Update Card' }))

    await waitFor(() => expect(onUpdate).toHaveBeenCalledOnce())
    expect(onUpdate).toHaveBeenCalledWith(
      'card-1',
      expect.objectContaining({ name: 'Starbucks', tags: ['coffee', 'food'], notes: 'PIN 1234', color: '#123456' }),
      { ...opened, name: 'My coffee', notes: 'PIN 1234', color: '#123456' }
    )
  })

  it('a tag typed but not confirmed is saved', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined)
    render(<EditCardPage card={card} onBack={vi.fn()} onUpdate={onUpdate} />)

    const field = screen.getByLabelText('Tags (optional)')
    fireEvent.change(field, { target: { value: 'holiday' } })
    fireEvent.blur(field)
    fireEvent.click(screen.getByRole('button', { name: 'Update Card' }))

    await waitFor(() => expect(onUpdate).toHaveBeenCalledOnce())
    expect(onUpdate).toHaveBeenCalledWith(
      'card-1',
      expect.objectContaining({ tags: ['coffee', 'food', 'holiday'] }),
      opened
    )
  })
})
