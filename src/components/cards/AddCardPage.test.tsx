import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AddCardPage } from './AddCardPage'

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

function open() {
  const onAdd = vi.fn(async () => {})
  render(<AddCardPage onBack={vi.fn()} onAdd={onAdd} onNavigateHome={vi.fn()} />)
  type('Card Name', 'Museum')
  return onAdd
}

const add = () => fireEvent.click(screen.getByRole('button', { name: 'Add Card' }))

describe('AddCardPage: a number typed with spaces', () => {
  it.each(['CODE_128', 'CODE_39', 'QR_CODE', 'PDF_417'])('is kept as typed in %s, chosen by hand', async format => {
    const onAdd = open()
    type('Barcode Format', format)
    type('Barcode Data', '1234 5678')
    expect(screen.getByLabelText('Barcode Data')).toHaveValue('1234 5678')
    add()
    await waitFor(() => expect(onAdd).toHaveBeenCalledOnce())
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ barcodeData: '1234 5678', barcodeFormat: format }))
  })

  it('is read without its groups while the format is guessed, or holds digits only', () => {
    open()
    type('Barcode Data', '4006 3813 3393 1')
    expect(screen.getByLabelText('Barcode Data')).toHaveValue('4006381333931')
    expect(screen.getByLabelText('Barcode Format')).toHaveValue('EAN_13')

    // Typed for a text format, then said to be an EAN-8
    type('Barcode Format', 'CODE_128')
    type('Barcode Data', '9638 5074')
    type('Barcode Format', 'EAN_8')
    expect(screen.getByLabelText('Barcode Data')).toHaveValue('96385074')
  })
})
