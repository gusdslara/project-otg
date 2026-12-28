import { useEffect, useRef } from 'react'

/**
 * O foco inicial de uma pergunta que pode abrir por cima de um painel lateral de tela cheia. O autoFocus sozinho não basta: o painel
 * ainda prende o foco quando a pergunta monta, puxa-o de volta, e ela começaria em "Fechar". Um instante depois quem prende é ela.
 */
export function useFirstFocus<T extends HTMLElement>(wanted = true) {
  const ref = useRef<T>(null)
  useEffect(() => { if (!wanted) return; const timer = setTimeout(() => ref.current?.focus()); return () => clearTimeout(timer) }, [wanted])
  return ref
}
