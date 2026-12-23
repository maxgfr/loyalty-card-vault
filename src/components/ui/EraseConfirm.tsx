import { Input } from './Input'
import { ERASE_WORD } from './eraseConfirmation'
import './EraseConfirm.css'

interface EraseConfirmProps {
  value: string
  onChange: (value: string) => void
  /** Whether the person says the file is there, or not needed */
  fileChecked: boolean
  onFileCheckedChange: (checked: boolean) => void
  disabled?: boolean
}

/**
 * "Type ERASE to confirm", and the file checked: the erase button stays disabled until both are done.
 * The app does not know whether a download was saved, so it asks.
 */
export function EraseConfirm({ value, onChange, fileChecked, onFileCheckedChange, disabled }: EraseConfirmProps) {
  return (
    <>
      <label className="erase-confirm-file">
        <input
          type="checkbox"
          checked={fileChecked}
          onChange={e => onFileCheckedChange(e.target.checked)}
          disabled={disabled}
          data-testid="erase-file-checked"
        />
        <span>I have checked that the file with my cards is saved, or I no longer need them</span>
      </label>
      <Input
        label={`Type ${ERASE_WORD} to confirm`}
        value={value}
        onChange={e => onChange(e.target.value)}
        autoComplete="off"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        disabled={disabled}
        fullWidth
        data-testid="erase-confirm"
      />
    </>
  )
}
