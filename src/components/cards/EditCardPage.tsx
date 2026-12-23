import { useState } from 'react'
import { Header } from '../layout/Header'
import { CardForm } from './CardForm'
import { conflictMessage, SAVE_FAILED } from './messages'
import { CardConflictError } from '../../lib/storage'
import type { CardEdit, LoyaltyCard } from '../../types'
import './AddCardPage.css'

interface EditCardPageProps {
  card: LoyaltyCard
  onBack: () => void
  /** `opened`: the fields as they were when the edit started, to tell what was changed here */
  onUpdate: (id: string, updates: CardEdit, opened: CardEdit) => Promise<void>
}

export function EditCardPage({ card, onBack, onUpdate }: EditCardPageProps) {
  const [error, setError] = useState<string | null>(null)
  // The form keeps what it opened with, even when another tab changes the card
  const [initialData] = useState(() => ({
    name: card.name,
    storeName: card.storeName || '',
    barcodeData: card.barcodeData,
    barcodeFormat: card.barcodeFormat,
    color: card.color,
    notes: card.notes || '',
    tags: card.tags || [],
  }))
  const [opened, setOpened] = useState<CardEdit>(initialData)

  const handleSubmit = async (cardData: Omit<LoyaltyCard, 'id' | 'createdAt' | 'updatedAt'>) => {
    try {
      setError(null)
      await onUpdate(card.id, cardData, opened)
      onBack()
    } catch (err) {
      if (err instanceof CardConflictError) {
        // Shown now: saving again is choosing what is typed here
        setOpened(prev => ({ ...prev, ...err.current }))
        setError(conflictMessage(err.current))
        return
      }
      console.error('Failed to save the card:', err)
      setError(SAVE_FAILED)
    }
  }

  return (
    <div className="add-card-page">
      <Header title="Edit Card" onBack={onBack} />

      <div className="add-card-content">
        <CardForm onSubmit={handleSubmit} onCancel={onBack} initialData={initialData} saveError={error} />
      </div>
    </div>
  )
}
