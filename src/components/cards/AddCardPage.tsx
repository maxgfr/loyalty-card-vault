import { useState } from 'react'
import { Header } from '../layout/Header'
import { CardForm } from './CardForm'
import { SAVE_FAILED } from './messages'
import type { LoyaltyCard, BarcodeFormat } from '../../types'
import './AddCardPage.css'

interface AddCardPageProps {
  onBack: () => void
  onAdd: (card: Omit<LoyaltyCard, 'id' | 'createdAt' | 'updatedAt'>) => Promise<void>
  onNavigateHome: () => void
  barcodeData?: string
  barcodeFormat?: BarcodeFormat
}

export function AddCardPage({ onBack, onAdd, onNavigateHome, barcodeData, barcodeFormat }: AddCardPageProps) {
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (cardData: Omit<LoyaltyCard, 'id' | 'createdAt' | 'updatedAt'>) => {
    try {
      setError(null)
      await onAdd(cardData)
      onNavigateHome()
    } catch (err) {
      console.error('Failed to save the card:', err)
      setError(SAVE_FAILED)
    }
  }

  // Prepare initial data from scan results
  const initialData = (barcodeData && barcodeFormat) ? {
    name: '',
    storeName: '',
    barcodeData,
    barcodeFormat,
    color: '#6366f1',
    notes: '',
  } : undefined

  return (
    <div className="add-card-page">
      <Header title="Add Card" onBack={onBack} />

      <div className="add-card-content">
        <CardForm onSubmit={handleSubmit} onCancel={onBack} initialData={initialData} saveError={error} isNew />
      </div>
    </div>
  )
}
