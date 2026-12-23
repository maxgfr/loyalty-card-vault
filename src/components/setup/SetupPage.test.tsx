import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { SetupPage } from './SetupPage'
import { isPasskeyAvailable } from '../../lib/passkey'

vi.mock('../../lib/passkey', async importOriginal => ({
  ...(await importOriginal<typeof import('../../lib/passkey')>()),
  isPasskeyAvailable: vi.fn(async () => false),
}))

const setup = (fromShareLink?: boolean) =>
  render(
    <SetupPage plainCardCount={0} fromShareLink={fromShareLink} onComplete={vi.fn()} onRestored={vi.fn()} />,
  )

describe('SetupPage', () => {
  beforeEach(() => {
    vi.mocked(isPasskeyAvailable).mockResolvedValue(false)
  })

  it('opened with a share link: says that cards are waiting, on both first screens', async () => {
    vi.mocked(isPasskeyAvailable).mockResolvedValue(true)
    setup(true)
    await screen.findByTestId('setup-choice')
    expect(screen.getByText(/Someone shared loyalty cards with you/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Use a Password Instead' }))
    expect(screen.getByTestId('setup-form')).toBeInTheDocument()
    expect(screen.getByText(/Someone shared loyalty cards with you/)).toBeInTheDocument()
  })

  it('opened on its own: no word about shared cards', async () => {
    setup()
    await screen.findByTestId('setup-form')
    expect(screen.queryByTestId('setup-share')).not.toBeInTheDocument()
  })
})
