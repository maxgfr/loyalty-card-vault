import { useEffect } from 'react'

/** A phone forgotten on a card goes dark again after this long. */
export const AWAKE_MS = 3 * 60_000

/**
 * Keeps the screen on while `active`, three minutes at most, so that it does not dim in the queue
 * of a shop. The browser drops the lock when the page is hidden: showing it again takes a new one,
 * for three more minutes. Without support, or when the browser refuses (battery saver), nothing happens.
 */
export function useScreenAwake(active: boolean): void {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    // Counts the requests: the answer to an old one is given back at once
    let turn = 0

    const release = () => {
      turn += 1
      clearTimeout(timer)
      lock?.release().catch(() => {})
      lock = null
    }
    const keep = async () => {
      release()
      if (document.visibilityState !== 'visible') return
      const mine = turn
      try {
        const got = await navigator.wakeLock.request('screen')
        if (mine !== turn) {
          got.release().catch(() => {})
          return
        }
        lock = got
        timer = setTimeout(release, AWAKE_MS)
      } catch {
        // Refused: the screen follows the settings of the device
      }
    }

    void keep()
    document.addEventListener('visibilitychange', keep)
    return () => {
      document.removeEventListener('visibilitychange', keep)
      release()
    }
  }, [active])
}
