import { useLayoutEffect, useRef } from 'react'

const positions = new Map<string, number>()
/** Guarda e devolve a rolagem de uma tela: voltar de uma conversa cai no mesmo ponto da lista. */
export function useScrollMemory<T extends HTMLElement>(key: string) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    element.scrollTop = positions.get(key) ?? 0
    const save = () => { positions.set(key, element.scrollTop) }
    element.addEventListener('scroll', save, { passive: true })
    return () => element.removeEventListener('scroll', save)
  }, [key])
  return ref
}
