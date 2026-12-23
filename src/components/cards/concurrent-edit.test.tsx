/** The edit page over the real vault, while another tab writes the same card. */
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { EditCardPage } from './EditCardPage'
import { useCards } from '../../hooks/useCards'
import * as storage from '../../lib/storage'
import type { LoyaltyCard } from '../../types'

const card: LoyaltyCard = {
  id: 'card-1',
  name: 'Bakery',
  storeName: 'Bakery',
  barcodeData: '123456',
  barcodeFormat: 'QR_CODE',
  color: '#00704A',
  notes: 'Old notes',
  tags: ['food'],
  createdAt: 1000,
  updatedAt: 1000,
}

function EditPage({ onBack }: { onBack: () => void }) {
  const { cards, updateCard } = useCards()
  if (cards.length === 0) return null
  return (
    <>
      <p data-testid="shown">{cards[0].name}</p>
      <EditCardPage card={cards[0]} onBack={onBack} onUpdate={updateCard} />
    </>
  )
}

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Update Card' }))
const stored = async () => (await storage.getAllCards())[0]

describe('a card edited in two tabs', () => {
  const onBack = vi.fn()

  beforeEach(async () => {
    onBack.mockClear()
    await storage.clearAllData()
    await storage.createVaultWithoutLock()
  })

  it('keeps what the other tab changed in the other fields', async () => {
    await storage.saveCard(card)
    render(<EditPage onBack={onBack} />)
    await screen.findByLabelText('Card Name')
    await storage.saveCard({ ...card, notes: 'PIN 1234', updatedAt: 2000 })

    type('Card Name', 'My bakery')
    save()
    await waitFor(() => expect(onBack).toHaveBeenCalledOnce())
    expect(await stored()).toMatchObject({ name: 'My bakery', notes: 'PIN 1234', tags: ['food'] })
  })

  it('the same field changed in both: says so and writes nothing, then saving again replaces it', async () => {
    await storage.saveCard(card)
    render(<EditPage onBack={onBack} />)
    await screen.findByLabelText('Card Name')
    await storage.saveCard({ ...card, notes: 'PIN 1234', color: '#112233', updatedAt: 2000 })

    type('Notes (optional)', 'PIN 9999')
    save()
    expect(await screen.findByRole('alert')).toHaveTextContent('It now has Notes: “PIN 1234”.')
    expect(screen.getByLabelText('Notes (optional)')).toHaveValue('PIN 9999')
    expect(onBack).not.toHaveBeenCalled()
    expect(await stored()).toMatchObject({ notes: 'PIN 1234' })

    save()
    await waitFor(() => expect(onBack).toHaveBeenCalledOnce())
    expect(await stored()).toMatchObject({ notes: 'PIN 9999', color: '#112233' })
  })

  it('a number and its barcode format changed apart are never mixed', async () => {
    await storage.saveCard(card)
    render(<EditPage onBack={onBack} />)
    await screen.findByLabelText('Card Name')
    await storage.saveCard({ ...card, barcodeData: '12345678', barcodeFormat: 'EAN_8', updatedAt: 2000 })

    type('Barcode Data', 'ABC')
    save()
    expect(await screen.findByRole('alert')).toHaveTextContent('Barcode Data: “12345678”, Barcode Format: “EAN_8”')
    expect(await stored()).toMatchObject({ barcodeData: '12345678', barcodeFormat: 'EAN_8' })
  })

  it('an edit of a card dated in the future (another clock) is what the next launch shows', async () => {
    const future = Date.now() + 86_400_000
    await storage.saveCard({ ...card, updatedAt: future })
    render(<EditPage onBack={onBack} />)
    await screen.findByLabelText('Card Name')

    type('Card Name', 'My bakery')
    save()
    await waitFor(() => expect(onBack).toHaveBeenCalledOnce())
    expect(screen.getByTestId('shown')).toHaveTextContent('My bakery')
    const after = await stored()
    expect(after.name).toBe('My bakery')
    expect(after.updatedAt).toBeGreaterThan(future)
  })
})
