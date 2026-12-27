import { useCallback, useEffect, useState } from 'react'
import { Layout } from './components/layout/Layout'
import { CardList } from './components/cards/CardList'
import { CardDetail } from './components/cards/CardDetail'
import { AddCardPage } from './components/cards/AddCardPage'
import { EditCardPage } from './components/cards/EditCardPage'
import { BarcodeScanner } from './components/scanner/BarcodeScanner'
import { SettingsPage } from './components/settings/SettingsPage'
import { ToastContainer } from './components/ui/Toast'
import { Button } from './components/ui/Button'
import { useHashRouter } from './hooks/useHashRouter'
import { useCards } from './hooks/useCards'
import { SharePage } from './components/share/SharePage'
import { importSharedCards } from './lib/share-import'
import { forgetSiteKeys } from './lib/site-reset'
import { closeSync, sync } from './lib/sync-switch'
import {
  countPlainCards,
  getLastOpenCard,
  getSettings,
  getVaultState,
  lockVault,
  onVaultChange,
  saveLastOpenCard,
  saveSettings,
  VaultChangedError,
  type VaultState,
} from './lib/storage'
import { SetupPage } from './components/setup/SetupPage'
import { UnlockPage } from './components/setup/UnlockPage'
import type { CardEdit, ScanResult, LoyaltyCard } from './types'
import './App.css'
import './index.css'

let toastIdCounter = 0

// Apply theme to document
function applyTheme(theme: 'light' | 'dark' | 'auto') {
  const root = document.documentElement
  root.classList.remove('theme-light', 'theme-dark')

  if (theme !== 'auto') {
    root.classList.add(`theme-${theme}`)
  }
  // For 'auto', let CSS media query handle it
}

function App() {
  const { route, navigate, goBack } = useHashRouter()
  const [vault, setVault] = useState<VaultState | null>(null)
  const [plainCardCount, setPlainCardCount] = useState(0)
  // Locked with "Lock Now": no biometric prompt until asked for
  const [lockedByUser, setLockedByUser] = useState(false)
  const {
    cards,
    isLoading: cardsLoading,
    error: cardsError,
    addCard,
    updateCard,
    deleteCard,
    markCardUsed,
    refreshCards,
  } = useCards(vault === 'unlocked')
  // Launched on the list (the home screen icon, not a share or card link): the card that was open
  // when the app was closed can be reopened.
  const [launchedOnHome] = useState(() => route.page === 'home')
  const [lastCardRestored, setLastCardRestored] = useState(false)
  const [isReady, setIsReady] = useState(false)
  const [startError, setStartError] = useState(false)
  const [toasts, setToasts] = useState<Array<{ id: string; message: string; type?: 'success' | 'error' }>>([])

  const initializeApp = useCallback(async () => {
    // Earlier versions kept the selected tag there, in clear
    forgetSiteKeys()
    try {
      const settings = await getSettings()
      applyTheme(settings.theme)
    } catch {
      // No settings found, create default ones
      await saveSettings({
        useEncryption: true,
        theme: 'auto',
        defaultBarcodeFormat: 'QR_CODE',
      })
      applyTheme('auto')
    } finally {
      try {
        // Another window moving the same vault at the same time (from 1.12) wins: read it again,
        // moved by that window, instead of showing an error
        const state = await getVaultState().catch(err => {
          if (err instanceof VaultChangedError) return getVaultState()
          throw err
        })
        if (state === 'none') setPlainCardCount(await countPlainCards())
        setVault(state)
      } catch (err) {
        // Opening the vault with the key kept on this device failed (e.g. moving it from an earlier
        // version): nothing was changed, and the next launch tries again.
        console.error('Failed to open the vault:', err)
        setStartError(true)
      } finally {
        setIsReady(true)
      }
    }
  }, [])

  useEffect(() => {
    initializeApp()
  }, [initializeApp])

  /** Reads the vault's state again: another tab changed it, or a copy was restored here. */
  const refreshVaultState = useCallback(async () => {
    try {
      const state = await getVaultState()
      setPlainCardCount(state === 'none' ? await countPlainCards() : 0)
      setVault(state)
      // It reads now (another tab opened or moved it): the error of an earlier attempt is gone
      setStartError(false)
    } catch (err) {
      console.error('Failed to read the vault:', err)
      setStartError(true)
    }
  }, [])

  // Another tab gave the vault a new key, erased it or set one up: this tab locks (or opens again
  // with the key kept on this device), so that it never writes under a key the vault no longer uses.
  // The sync stops at once, whatever is on screen: the setup may be connecting the storage.
  const [vaultChanges, setVaultChanges] = useState(0)
  useEffect(
    () =>
      onVaultChange(() => {
        closeSync().catch(() => {})
        void refreshVaultState().then(() => setVaultChanges(count => count + 1))
      }),
    [refreshVaultState]
  )

  // Kept on the user's own storage: nothing is loaded while that is off. It stops with the lock.
  useEffect(() => {
    if (vault !== 'unlocked') return
    if (sync.isSetUp()) {
      sync
        .load()
        .then(({ getKeep }) => getKeep())
        .catch(err => console.error('Failed to load the sync:', err))
    }
    return () => void closeSync().catch(() => {})
  }, [vault, vaultChanges])

  // Once the cards are loaded after the first unlock, reopen the card that was open last time.
  useEffect(() => {
    if (vault !== 'unlocked' || cardsLoading || lastCardRestored) return
    let active = true
    ;(launchedOnHome ? getLastOpenCard() : Promise.resolve(null))
      .then(id => {
        if (active && id && cards.some(c => c.id === id)) navigate({ page: 'card', cardId: id })
      })
      .catch(err => console.error('Failed to read the last opened card:', err))
      .finally(() => {
        if (active) setLastCardRestored(true)
      })
    return () => {
      active = false
    }
  }, [vault, cardsLoading, lastCardRestored, launchedOnHome, cards, navigate])

  // Then keep track of it: a card opened, or the list (other pages keep the card they came from).
  useEffect(() => {
    if (vault !== 'unlocked' || !lastCardRestored) return
    if (route.page !== 'card' && route.page !== 'home') return
    saveLastOpenCard(route.page === 'card' ? route.cardId : null).catch(err =>
      console.error('Failed to remember the open card:', err)
    )
  }, [vault, lastCardRestored, route])

  // The card being edited: another tab, or a sync, may delete it, and what is typed must not go with it. It is
  // forgotten with the form, and with the vault it was in.
  const [edited, setEdited] = useState<LoyaltyCard | undefined>()
  const editing = route.page === 'edit' && vault === 'unlocked' ? cards.find(c => c.id === route.cardId) : undefined
  if (editing && editing !== edited) setEdited(editing)
  if (edited && (vault !== 'unlocked' || route.page !== 'edit')) setEdited(undefined)

  // Read from the cards, or on its way to one: in memory only, and forgotten with the lock
  const [selectedTag, setSelectedTag] = useState<string | null>(null)
  const [scanned, setScanned] = useState<ScanResult | undefined>()
  if (selectedTag !== null && vault !== 'unlocked') setSelectedTag(null)
  if (scanned && (vault !== 'unlocked' || (route.page !== 'scan' && route.page !== 'add'))) setScanned(undefined)
  // For one form only: once that is left, even for another scan, the next card starts empty
  const [lastPage, setLastPage] = useState(route.page)
  if (lastPage !== route.page) {
    setLastPage(route.page)
    if (lastPage === 'add') setScanned(undefined)
  }

  const addToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    const id = `toast-${toastIdCounter++}`
    setToasts(prev => [...prev, { id, message, type }])
  }, [])

  const removeToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id))
  }, [])

  const handleScanResult = useCallback(async (result: ScanResult) => {
    setScanned(result)
    navigate({ page: 'add' })
  }, [navigate])

  const handleImportShared = useCallback(async (sharedCards: LoyaltyCard[]) => {
    try {
      const { imported, skipped } = await importSharedCards(sharedCards)
      await refreshCards()
      const count = `${imported} ${imported === 1 ? 'card' : 'cards'}`
      if (imported === 0) addToast(skipped === 1 ? 'This card is already in your vault' : 'These cards are already in your vault')
      else addToast(skipped > 0 ? `Imported ${count} (${skipped} already in your vault)` : `Imported ${count}`)
      navigate({ page: 'home' })
    } catch (err) {
      console.error('Failed to import shared cards:', err)
      addToast('Failed to import cards: none was added', 'error')
    }
  }, [refreshCards, addToast, navigate])

  const handleUpdateCard = useCallback(async (cardId: string, updates: CardEdit, opened: CardEdit) => {
    // A failure goes to the edit page, which keeps what was typed
    await updateCard(cardId, updates, opened)
    addToast('Card updated successfully')
  }, [updateCard, addToast])

  const handleAddBack = useCallback(async (card: Omit<LoyaltyCard, 'id' | 'createdAt' | 'updatedAt'>) => {
    await addCard(card)
    navigate({ page: 'home' })
  }, [addCard, navigate])

  const handleOpenCard = useCallback((cardId: string) => {
    navigate({ page: 'card', cardId })
    // Failing to record usage only affects ordering, never block opening the card
    markCardUsed(cardId).catch(err => console.error('Failed to record card usage:', err))
  }, [navigate, markCardUsed])

  const handleDeleteCard = useCallback(async (cardId: string) => {
    try {
      await deleteCard(cardId)
      addToast('Card deleted successfully')
      goBack()
    } catch {
      addToast('Failed to delete card', 'error')
    }
  }, [deleteCard, addToast, goBack])

  const handleLock = useCallback(async () => {
    try {
      if (!(await lockVault())) {
        // Its password or passkey was removed in another tab: it opens again with the key kept here
        await refreshVaultState()
        addToast('Not locked: this device holds the only way into the vault. Add a password or a passkey first', 'error')
        navigate({ page: 'home' })
        return
      }
    } catch (err) {
      // The key is forgotten in memory anyway; only "don't ask on this device" may survive.
      console.error('Failed to forget the key kept on this device:', err)
    }
    setLockedByUser(true)
    setVault('locked')
    navigate({ page: 'home' })
  }, [navigate, addToast, refreshVaultState])

  if (startError) {
    return (
      <div className="page-error" role="alert">
        <p>Your cards could not be opened on this launch. Nothing was changed: they are still on this device.</p>
        <Button onClick={() => location.reload()}>Try again</Button>
      </div>
    )
  }

  if (!isReady || vault === null) {
    return (
      <div className="app-loading">
        <div className="spinner" />
      </div>
    )
  }

  if (vault === 'none') {
    return (
      <SetupPage
        key={vaultChanges} // Erased elsewhere while it was being set up: from the start
        plainCardCount={plainCardCount}
        fromShareLink={route.page === 'share'}
        onComplete={() => setVault('unlocked')}
        onRestored={() => void refreshVaultState()}
      />
    )
  }

  if (vault === 'locked') {
    return (
      <UnlockPage
        onUnlock={() => {
          setLockedByUser(false)
          setVault('unlocked')
        }}
        promptPasskey={!lockedByUser}
        onErased={() => {
          setPlainCardCount(0)
          setVault('none')
        }}
      />
    )
  }

  return (
    <>
      <Layout>
        {route.page === 'home' && (cardsError && cards.length === 0 ? (
          <div className="page-error" role="alert">
            <p>Your cards could not be read. Nothing was changed: they are still on this device.</p>
            <Button onClick={() => void refreshCards()}>Try again</Button>
          </div>
        ) : (
          <CardList cards={cards} onCardClick={handleOpenCard} selectedTag={selectedTag} onSelectTag={setSelectedTag} />
        ))}

        {route.page === 'card' && (() => {
          const card = cards.find(c => c.id === route.cardId)
          return card ? (
            <CardDetail
              card={card}
              onBack={goBack}
              onEdit={() => navigate({ page: 'edit', cardId: card.id })}
              onDelete={() => handleDeleteCard(card.id)}
            />
          ) : (
            <div className="page-error">
              <p>Card not found</p>
              <Button onClick={() => navigate({ page: 'home' })}>All cards</Button>
            </div>
          )
        })()}

        {route.page === 'scan' && (
          <BarcodeScanner onScan={handleScanResult} onClose={goBack} />
        )}

        {route.page === 'add' && (
          <AddCardPage
            onBack={goBack}
            onAdd={addCard}
            onNavigateHome={() => navigate({ page: 'home' })}
            barcodeData={scanned?.text ?? route.barcodeData}
            barcodeFormat={scanned?.format ?? route.barcodeFormat}
          />
        )}

        {route.page === 'edit' && (() => {
          const card = cards.find(c => c.id === route.cardId) ?? (edited?.id === route.cardId ? edited : undefined)
          return card ? (
            <EditCardPage
              card={card}
              onBack={goBack}
              onUpdate={handleUpdateCard}
              onAddBack={cards.includes(card) ? undefined : handleAddBack}
            />
          ) : (
            <div className="page-error">
              <p>Card not found</p>
              <Button onClick={() => navigate({ page: 'home' })}>All cards</Button>
            </div>
          )
        })()}

        {route.page === 'settings' && (
          <SettingsPage key={vaultChanges} onBack={goBack} onRefreshCards={refreshCards} onLock={handleLock} />
        )}

        {route.page === 'share' && (
          <SharePage
            encodedData={route.encodedData}
            onBack={goBack}
            onImport={handleImportShared}
          />
        )}
      </Layout>

      <ToastContainer toasts={toasts} onRemove={removeToast} />
    </>
  )
}

export default App
