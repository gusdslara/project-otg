import { useSyncExternalStore } from 'react'

/** Acompanha uma media query. Onde ela não existe (testes), vale o que foi passado em fallback. */
export function useMedia(query: string, fallback = true): boolean {
  return useSyncExternalStore(
    listener => { const media = window.matchMedia?.(query); media?.addEventListener('change', listener); return () => media?.removeEventListener('change', listener) },
    () => window.matchMedia?.(query).matches ?? fallback,
  )
}
/** Daqui para cima há barra lateral; abaixo, o topo fixo e a barra de baixo. */
export const WIDE = '(min-width: 1024px)'
