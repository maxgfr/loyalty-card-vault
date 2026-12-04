import { Input } from './Input'
import { ERASE_WORD } from './eraseConfirmation'

interface EraseConfirmProps {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
}

/** "Type ERASE to confirm": the erase button stays disabled until it is typed. */
export function EraseConfirm({ value, onChange, disabled }: EraseConfirmProps) {
  return (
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
  )
}
