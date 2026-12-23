import { useState, useEffect, useCallback } from 'react'
import type { Route, BarcodeFormat } from '../types'

/** What an address holds, as written before it was encoded: some messaging apps write a link's `=` as `%3D`. */
function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/**
 * A card's id in an address. An imported card may have any id (`shop/2`, `50%`): it is encoded, and
 * an address of an earlier version, where it was written as it is, still opens the same card.
 */
function cardIdIn(params: string[]): string {
  return decoded(params.join('/'))
}

/**
 * Parse the current hash to a Route object
 */
function parseHash(hash: string): Route {
  const path = hash.replace('#', '')

  if (!path || path === '/') {
    return { page: 'home' }
  }

  // Split path and query parameters
  const [pathPart, queryPart] = path.split('?')
  const segments = pathPart.split('/').filter(Boolean)
  const [page, ...params] = segments

  // Parse query parameters
  const queryParams = new URLSearchParams(queryPart || '')

  switch (page) {
    case 'card':
      return { page: 'card', cardId: cardIdIn(params) }
    case 'scan':
      return { page: 'scan' }
    case 'add': {
      const barcodeData = queryParams.get('barcodeData') || undefined
      const barcodeFormat = queryParams.get('barcodeFormat') as BarcodeFormat || undefined
      return { page: 'add', barcodeData, barcodeFormat }
    }
    case 'edit':
      return { page: 'edit', cardId: cardIdIn(params) }
    case 'settings':
      return { page: 'settings' }
    case 'setup':
      return { page: 'setup' }
    case 'share':
      return { page: 'share', encodedData: decoded(params[0] || '') }
    default:
      return { page: 'home' }
  }
}

/**
 * Convert a Route object to a hash string
 */
function routeToHash(route: Route): string {
  switch (route.page) {
    case 'home':
      return '#/'
    case 'card':
      return `#/card/${encodeURIComponent(route.cardId)}`
    case 'scan':
      return '#/scan'
    case 'add': {
      const params = new URLSearchParams()
      if (route.barcodeData) params.set('barcodeData', route.barcodeData)
      if (route.barcodeFormat) params.set('barcodeFormat', route.barcodeFormat)
      const query = params.toString()
      return query ? `#/add?${query}` : '#/add'
    }
    case 'edit':
      return `#/edit/${encodeURIComponent(route.cardId)}`
    case 'settings':
      return '#/settings'
    case 'setup':
      return '#/setup'
    case 'share':
      return `#/share/${route.encodedData}`
    default:
      return '#/'
  }
}

/**
 * Custom hook for hash-based routing
 */
export function useHashRouter() {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash))

  useEffect(() => {
    const handleHashChange = () => {
      setRoute(parseHash(window.location.hash))
    }

    window.addEventListener('hashchange', handleHashChange)
    return () => window.removeEventListener('hashchange', handleHashChange)
  }, [])

  const navigate = useCallback((newRoute: Route) => {
    const hash = routeToHash(newRoute)
    if (hash === window.location.hash) return
    window.location.hash = hash
    // This entry has one of the app before it: Back can go there
    window.history.replaceState({ fromApp: true }, '')
  }, [])

  const goBack = useCallback(() => {
    if ((window.history.state as { fromApp?: boolean } | null)?.fromApp) {
      window.history.back()
    } else {
      // The app was opened on this page (a share link, a card's address): Back would leave it
      window.location.replace('#/')
    }
  }, [])

  return {
    route,
    navigate,
    goBack,
  }
}
