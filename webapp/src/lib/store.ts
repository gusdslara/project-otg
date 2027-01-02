import { useSyncExternalStore } from 'react'

export interface Store<T> {
  get(): T
  set(next: T | ((current: T) => T)): void
  subscribe(listener: () => void): () => void
}

export function createStore<T>(initial: T): Store<T> {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set(next) {
      const resolved = typeof next === 'function' ? (next as (current: T) => T)(value) : next
      if (Object.is(resolved, value)) return
      value = resolved
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
}

export const useStore = <T,>(store: Store<T>): T => useSyncExternalStore(store.subscribe, store.get, store.get)

/** Com as máquinas de exemplo do tutorial na tela, nada do que ela guardaria sozinha (a última máquina vista, um rascunho) fica neste navegador. */
let held = false
export const holdStorage = (on: boolean) => { held = on }
/** localStorage/sessionStorage podem estar bloqueados; a tela funciona sem eles. */
export const saved = {
  get(key: string): string | null { try { return localStorage.getItem(key) } catch { return null } },
  set(key: string, value: string) { if (held) return; try { localStorage.setItem(key, value) } catch { /* sem armazenamento */ } },
  remove(key: string) { if (held) return; try { localStorage.removeItem(key) } catch { /* sem armazenamento */ } },
}
/**
 * Rascunhos. O da mensagem de uma conversa (otg-draft/<pc>/<conversa>) é durável: fica no localStorage, sobrevive a fechar
 * a aba ou o navegador, e some ao enviar e ao sair da conta. Os outros (card, comentário, conversa nova) valem só para a aba.
 * Todos são de uma pessoa: quem entra depois dela neste navegador não os encontra.
 * O app Android guarda uma cópia do sessionStorage e a devolve ao abrir; por isso o rascunho durável nunca fica lá:
 * um que venha de lá (cópia antiga do app) é mudado para o localStorage na primeira leitura, e enviar apaga dos dois lados.
 */
const DURABLE = 'otg-draft/'
const durable = (key: string) => key.startsWith(DURABLE)
const OWNER = 'otg-drafts-of'
/** Na aba, tudo o que é do OTG foi escrito ou aberto por quem estava nela. No navegador ficam também tema, idioma e larguras, que não são de ninguém. */
const wipe = (store: Storage) => { for (const key of Object.keys(store)) if (store === sessionStorage ? key.startsWith('otg-') : durable(key) || key === OWNER) store.removeItem(key) }
export const drafts = {
  get(key: string): string {
    try {
      if (!durable(key)) return sessionStorage.getItem(key) ?? ''
      const old = sessionStorage.getItem(key)
      if (old !== null) { sessionStorage.removeItem(key); if (localStorage.getItem(key) === null) localStorage.setItem(key, old) }
      return localStorage.getItem(key) ?? ''
    } catch { return '' }
  },
  set(key: string, value: string) {
    if (held) return
    try {
      const store = durable(key) ? localStorage : sessionStorage
      if (value) store.setItem(key, value); else store.removeItem(key)
      if (durable(key)) sessionStorage.removeItem(key)
    } catch { /* sem armazenamento */ }
  },
  /** Ao sair da conta: nada do que foi escrito fica para quem usar o navegador depois. */
  clear() { try { wipe(localStorage); wipe(sessionStorage) } catch { /* sem armazenamento */ } },
  /** Quem entrou. Verdadeiro: havia rascunhos de outra pessoa, como quando o login dela venceu, e eles foram apagados. */
  own(person: string): boolean {
    let others = false
    try {
      for (const store of [localStorage, sessionStorage]) {
        const before = store.getItem(OWNER)
        if (before !== null && before !== person) { others = true; wipe(store) }
        store.setItem(OWNER, person)
      }
    } catch { /* sem armazenamento */ }
    return others
  },
}
