import { useState, useEffect, useId } from 'react'
import type { LoyaltyCard, BarcodeFormat } from '../../types'
import { Input } from '../ui/Input'
import { Button } from '../ui/Button'
import { ColorPicker } from '../ui/ColorPicker'
import { TagInput } from '../ui/TagInput'
import { CardBarcode } from './CardBarcode'
import { Card } from '../ui/Card'
import { validateCard, barcodeDataValidators } from '../../lib/validation'
import { formatForTyped, generateColorFromString } from '../../lib/smart-detection'
import { getTagSuggestions, suggestTagsForStore } from '../../lib/tag-categories'
import { suggestStores, findStoreByName, getPresetColors, type StoreConfig } from '../../lib/stores'
import { z } from 'zod'
import './CardForm.css'

interface CardFormProps {
  initialData?: Partial<LoyaltyCard>
  /** A card not saved yet, even with some data (scanned) */
  isNew?: boolean
  onSubmit: (data: Omit<LoyaltyCard, 'id' | 'createdAt' | 'updatedAt'>) => void | Promise<void>
  onCancel: () => void
  /** Why the last save failed: said next to the button */
  saveError?: string | null
}

const MAX_TAGS = 10

/** Fields whose problem is shown right under them; any other goes above the buttons. */
const FIELDS_WITH_ERROR = ['name', 'barcodeData']

/** A number copied from a card as printed, in groups: a barcode holds its digits only. */
function withoutGroups(typed: string): string {
  const digits = typed.replace(/\s/g, '')
  return /^\d{8,}$/.test(digits) ? digits : typed
}

/** Formats that hold digits only, or have no use for a space; the others hold any text as it is. */
const FORMATS_WITHOUT_SPACES: BarcodeFormat[] = ['EAN_13', 'EAN_8', 'UPC_A', 'UPC_E', 'ITF', 'CODABAR']

const BARCODE_FORMATS: BarcodeFormat[] = [
  'QR_CODE',
  'EAN_13',
  'EAN_8',
  'CODE_128',
  'CODE_39',
  'UPC_A',
  'UPC_E',
  'ITF',
  'CODABAR',
  'DATA_MATRIX',
  'AZTEC',
  'PDF_417',
  'CODE_93',
]

const PRESET_COLORS = getPresetColors()

export function CardForm({ initialData, isNew = !initialData, onSubmit, onCancel, saveError }: CardFormProps) {
  const id = useId()
  const [formData, setFormData] = useState({
    name: initialData?.name || '',
    storeName: initialData?.storeName || '',
    barcodeData: initialData?.barcodeData || '',
    barcodeFormat: initialData?.barcodeFormat || ('QR_CODE' as BarcodeFormat),
    color: initialData?.color || PRESET_COLORS[0],
    notes: initialData?.notes || '',
    tags: initialData?.tags || [],
  })

  const [errors, setErrors] = useState<Record<string, string>>({})
  const [storeSuggestions, setStoreSuggestions] = useState<StoreConfig[]>([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [selectedSuggestionIndex, setSelectedSuggestionIndex] = useState(-1)
  const [tagSuggestions, setTagSuggestions] = useState<string[]>(getTagSuggestions())
  const [hasAutoFilledStore, setHasAutoFilledStore] = useState(false)
  // Once chosen (or read by the scanner), the format and the color are no longer guessed
  const [formatChosen, setFormatChosen] = useState(Boolean(initialData))
  const [colorChosen, setColorChosen] = useState(!isNew)
  const [isSaving, setIsSaving] = useState(false)

  // In a text format chosen by hand, a space may be part of the code: what is typed stays as it is
  const typedAs = (typed: string, format: BarcodeFormat, chosen: boolean): string =>
    initialData || (chosen && !FORMATS_WITHOUT_SPACES.includes(format)) ? typed : withoutGroups(typed)

  // Auto-detect barcode format
  useEffect(() => {
    if (formData.barcodeData && !formatChosen) {
      const detectedFormat = formatForTyped(formData.barcodeData)
      if (detectedFormat && detectedFormat !== formData.barcodeFormat) {
        setFormData(prev => ({ ...prev, barcodeFormat: detectedFormat }))
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData.barcodeData, formatChosen])

  // Real-time barcode validation
  useEffect(() => {
    if (formData.barcodeData) {
      const validator = barcodeDataValidators[formData.barcodeFormat]
      if (validator) {
        const result = validator.safeParse(formData.barcodeData)
        if (!result.success) {
          setErrors(prev => ({ ...prev, barcodeData: result.error.issues[0].message }))
        } else {
          setErrors(prev => {
            const newErrors = { ...prev }
            delete newErrors.barcodeData
            return newErrors
          })
        }
      }
    }
     
  }, [formData.barcodeData, formData.barcodeFormat])

  // Store name suggestions (based on unified name field)
  useEffect(() => {
    if (formData.name && formData.name.length >= 2) {
      const suggestions = suggestStores(formData.name)
      setStoreSuggestions(suggestions)
      setSelectedSuggestionIndex(-1)
    } else {
      setStoreSuggestions([])
      setSelectedSuggestionIndex(-1)
    }
  }, [formData.name])

  // Auto-select color based on card name
  useEffect(() => {
    if (formData.name && !colorChosen && !hasAutoFilledStore) {
      const store = findStoreByName(formData.name)
      if (store && store.color && store.color !== formData.color) {
        setFormData(prev => ({ ...prev, color: store.color }))
      } else if (!store && formData.name.length > 2) {
        const generatedColor = generateColorFromString(formData.name)
        setFormData(prev => ({ ...prev, color: generatedColor }))
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData.name, colorChosen, hasAutoFilledStore])

  // Auto-suggest tags based on card name
  useEffect(() => {
    if (formData.name && formData.name.length > 2 && isNew && !hasAutoFilledStore) {
      const autoTags = suggestTagsForStore(formData.name)
      if (autoTags.length > 0) {
        // Merge auto-suggested tags with existing tag suggestions
        const allSuggestions = [...new Set([...autoTags, ...getTagSuggestions()])]
        setTagSuggestions(allSuggestions)
      }
    }
  }, [formData.name, isNew, hasAutoFilledStore])

  // Handle store selection with auto-fill: it completes what is there, it never replaces it
  const handleStoreSelect = (store: StoreConfig) => {
    setHasAutoFilledStore(true)
    setFormData(prev => ({
      ...prev,
      name: store.name,
      storeName: store.name,
      color: colorChosen ? prev.color : store.color,
      tags: isNew ? [...new Set([...prev.tags, ...(store.defaultTags ?? [])])].slice(0, MAX_TAGS) : prev.tags,
      notes: prev.notes || (isNew ? (store.defaultNotes ?? '') : ''),
    }))
    setShowSuggestions(false)
    setSelectedSuggestionIndex(-1)

    // Update tag suggestions with store-specific tags
    if (store.defaultTags && store.defaultTags.length > 0) {
      const allSuggestions = [...new Set([...store.defaultTags, ...getTagSuggestions()])]
      setTagSuggestions(allSuggestions)
    }
  }

  // Handle keyboard navigation in suggestions
  const handleNameKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!showSuggestions || storeSuggestions.length === 0) return

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        setSelectedSuggestionIndex(prev =>
          prev < storeSuggestions.length - 1 ? prev + 1 : prev
        )
        break
      case 'ArrowUp':
        e.preventDefault()
        setSelectedSuggestionIndex(prev => (prev > 0 ? prev - 1 : -1))
        break
      case 'Enter':
        e.preventDefault()
        if (selectedSuggestionIndex >= 0) {
          handleStoreSelect(storeSuggestions[selectedSuggestionIndex])
        }
        break
      case 'Escape':
        e.preventDefault()
        setShowSuggestions(false)
        setSelectedSuggestionIndex(-1)
        break
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    // A second tap while the first is being saved would add the card twice
    if (isSaving) return

    try {
      const validatedData = validateCard(formData)
      setIsSaving(true)
      await onSubmit(validatedData)
      setIsSaving(false)
    } catch (error) {
      if (error instanceof z.ZodError) {
        const fieldErrors: Record<string, string> = {}
        error.issues.forEach(issue => {
          const field = issue.path[0] as string
          fieldErrors[field] = issue.message
        })
        setErrors(fieldErrors)
      } else if (error instanceof Error) {
        setErrors({ form: error.message })
      }
      setIsSaving(false)
    }
  }

  return (
    <form className="card-form" onSubmit={handleSubmit}>
      <div className="form-field-with-suggestions">
        <Input
          label="Card Name"
          value={formData.name}
          onChange={(e) => {
            setFormData({ ...formData, name: e.target.value, storeName: e.target.value })
            setShowSuggestions(true)
            setHasAutoFilledStore(false)
          }}
          onKeyDown={handleNameKeyDown}
          onFocus={() => setShowSuggestions(true)}
          onBlur={() => setTimeout(() => setShowSuggestions(false), 200)}
          error={errors.name}
          placeholder="e.g., Starbucks, Carrefour..."
          fullWidth
          required
        />
        {showSuggestions && storeSuggestions.length > 0 && (
          <div className="store-suggestions">
            {storeSuggestions.map((store, index) => (
              <button
                key={store.name}
                type="button"
                className={`store-suggestion-item ${
                  index === selectedSuggestionIndex ? 'store-suggestion-item--selected' : ''
                }`}
                onClick={() => handleStoreSelect(store)}
              >
                <span className="store-suggestion-name">{store.name}</span>
                {store.defaultTags && store.defaultTags.length > 0 && (
                  <span className="store-suggestion-tags">
                    {store.defaultTags.slice(0, 2).join(', ')}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      <Input
        label="Barcode Data"
        value={formData.barcodeData}
        onChange={(e) =>
          setFormData({ ...formData, barcodeData: typedAs(e.target.value, formData.barcodeFormat, formatChosen) })
        }
        error={errors.barcodeData}
        fullWidth
        required
      />

      <div className="form-field">
        <label className="form-label" htmlFor={`${id}-format`}>Barcode Format</label>
        <select
          id={`${id}-format`}
          className="form-select"
          value={formData.barcodeFormat}
          onChange={(e) => {
            setFormatChosen(true)
            const barcodeFormat = e.target.value as BarcodeFormat
            setFormData({
              ...formData,
              barcodeFormat,
              barcodeData: typedAs(formData.barcodeData, barcodeFormat, true),
            })
          }}
        >
          {BARCODE_FORMATS.map(format => (
            <option key={format} value={format}>
              {format.replace('_', ' ')}
            </option>
          ))}
        </select>
      </div>

      <TagInput
        label="Tags (optional)"
        value={formData.tags}
        onChange={(tags) => setFormData({ ...formData, tags })}
        suggestions={tagSuggestions}
        placeholder="Add a tag..."
        maxTags={MAX_TAGS}
      />

      <ColorPicker
        label="Card Color"
        value={formData.color}
        onChange={(color) => {
          setColorChosen(true)
          setFormData({ ...formData, color })
        }}
        presetColors={PRESET_COLORS}
        compact
      />

      <div className="form-field">
        <label className="form-label" htmlFor={`${id}-notes`}>Notes (optional)</label>
        <textarea
          id={`${id}-notes`}
          className="form-textarea"
          value={formData.notes}
          onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
          rows={3}
          maxLength={500}
        />
      </div>

      {formData.barcodeData && !errors.barcodeData && (
        <div className="barcode-preview-section">
          <span className="form-label">Barcode Preview</span>
          <Card className="barcode-preview-card">
            <CardBarcode
              data={formData.barcodeData}
              format={formData.barcodeFormat}
              scale={2}
            />
            <p className="barcode-preview-hint">Preview of how your barcode will look</p>
          </Card>
        </div>
      )}

      {Object.entries(errors)
        .filter(([field]) => !FIELDS_WITH_ERROR.includes(field))
        .map(([field, message]) => (
          <p key={field} className="form-error" role="alert">{message}</p>
        ))}
      {saveError && <p className="add-card-error" role="alert">{saveError}</p>}

      <div className="form-actions">
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={isSaving}>
          {isNew ? 'Add' : 'Update'} Card
        </Button>
      </div>
    </form>
  )
}
