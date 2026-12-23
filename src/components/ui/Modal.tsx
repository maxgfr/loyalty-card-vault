import { useEffect, useId, useRef, type ReactNode } from 'react'
import './Modal.css'

interface ModalProps {
  isOpen: boolean
  onClose: () => void
  title?: string
  children: ReactNode
  footer?: ReactNode
}

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)'

/** Two dialogs can be open (a backup's password over the reset): keys are for the one on top. */
function isOnTop(dialog: HTMLElement | null): dialog is HTMLElement {
  const open = document.querySelectorAll('.modal')
  return dialog !== null && open[open.length - 1] === dialog
}

export function Modal({ isOpen, onClose, title, children, footer }: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()

  // The keyboard and the screen reader go into the dialog, and back where they were after it
  useEffect(() => {
    if (!isOpen) return
    const dialog = dialogRef.current
    const before = document.activeElement
    if (!dialog || dialog.contains(before)) return
    dialog.focus()
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus()
    }
  }, [isOpen])

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = 'unset'
    }

    return () => {
      document.body.style.overflow = 'unset'
    }
  }, [isOpen])

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const dialog = dialogRef.current
      if (!isOnTop(dialog)) return
      if (e.key === 'Escape') {
        onClose()
      } else if (e.key === 'Tab') {
        const inside = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)]
        const first = inside[0]
        const last = inside[inside.length - 1]
        const at = document.activeElement
        if (e.shiftKey ? at === first || at === dialog : at === last) {
          e.preventDefault()
          ;(e.shiftKey ? last : first)?.focus()
        }
      }
    }

    if (isOpen) {
      window.addEventListener('keydown', handleKey)
    }

    return () => {
      window.removeEventListener('keydown', handleKey)
    }
  }, [isOpen, onClose])

  if (!isOpen) return null

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        {title && (
          <div className="modal-header">
            <h2 className="modal-title" id={titleId}>{title}</h2>
            <button className="modal-close" onClick={onClose} aria-label="Close">
              ×
            </button>
          </div>
        )}
        <div className="modal-content">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  )
}
