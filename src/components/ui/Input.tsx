import { useId, type InputHTMLAttributes } from 'react'
import './Input.css'

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string
  error?: string
  fullWidth?: boolean
}

export function Input({ label, error, fullWidth = false, className = '', ...props }: InputProps) {
  const ownId = useId()
  const id = props.id ?? ownId
  return (
    <div className={`input-wrapper ${fullWidth ? 'input-wrapper--full' : ''}`}>
      {label && <label className="input-label" htmlFor={id}>{label}</label>}
      <input
        className={`input ${error ? 'input--error' : ''} ${className}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        {...props}
        id={id}
      />
      {error && <span className="input-error" id={`${id}-error`}>{error}</span>}
    </div>
  )
}
