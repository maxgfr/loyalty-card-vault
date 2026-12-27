import { useEffect, useRef, useState } from 'react'
import { reloadIfReplaced } from '../../lib/app-update'
import { countUnreadableCards } from '../../lib/storage'
import { sync } from '../../lib/sync-switch'
import './SyncPanel.css'

interface SyncPanelProps {
  /** The app's theme; the system's when left out */
  theme?: 'light' | 'dark'
  /** Told whether a storage is connected, each time a sync or a setup ends */
  onSynced: (connected: boolean) => void
}

/** Keeps the cards on a storage of the user's own: localkeep's panel, loaded when this shows. The vault must be open. */
export function SyncPanel({ theme, onSynced }: SyncPanelProps) {
  const parent = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  /** Cards of this device that cannot be read, and that its storage does not get: localkeep does not know of them */
  const [leftOut, setLeftOut] = useState(0)

  useEffect(() => {
    let active = true
    let stop = () => {}
    const show = async () => {
      const { getKeep, mountPanel } = await sync.load()
      const keep = await getKeep()
      if (!active || !parent.current) return
      const unmount = mountPanel(parent.current, keep, { heading: 3, lang: 'en', theme, files: false })
      const leave = keep.subscribe(({ ready, syncing, target }) => {
        if (!ready || syncing) return
        onSynced(target !== undefined)
        countUnreadableCards()
          .then(count => active && setLeftOut(target ? count : 0))
          .catch(() => {}) // Locked meanwhile
      })
      stop = () => {
        unmount()
        leave()
      }
    }
    show().catch(err => {
      console.error('Failed to load the sync:', err)
      if (active && !reloadIfReplaced()) setFailed(true)
    })
    return () => {
      active = false
      stop()
    }
  }, [theme, onSynced])

  return (
    <>
      {failed && <p className="form-error" role="alert">Could not load this part of the app. Please try again.</p>}
      {leftOut > 0 && (
        <p className="form-error" role="status" data-testid="sync-left-out">
          {leftOut === 1 ? '1 card of this device cannot be read: it is' : `${leftOut} cards of this device cannot be read: they are`}{' '}
          left out of the sync.
        </p>
      )}
      <div ref={parent} />
    </>
  )
}
