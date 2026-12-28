import { createStore, saved, useStore } from './store'

/** Escolhas deste navegador, que valem em todas as telas. */
export interface Prefs {
  /** Troca todos os logos por ícones de interface, de uma vez. */
  neutral: boolean
  /** Esconde o IP em todos os selos; copiar continua levando o endereço inteiro. */
  hideAddresses: boolean
  /** Atalhos de uma letra só (N, / e ?). Ctrl K vale sempre. */
  letters: boolean
}
const KEY = 'otg-prefs'
const initial: Prefs = { neutral: false, hideAddresses: false, letters: true }
function read(): Prefs {
  try {
    const kept = JSON.parse(saved.get(KEY) ?? '{}') as Partial<Prefs>
    return Object.fromEntries(Object.entries(initial).map(([key, value]) => [key, typeof kept[key as keyof Prefs] === 'boolean' ? kept[key as keyof Prefs] : value])) as unknown as Prefs
  } catch { return initial }
}
export const prefs = createStore<Prefs>(read())
export const usePrefs = () => useStore(prefs)
export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]) {
  prefs.set(current => ({ ...current, [key]: value }))
  saved.set(KEY, JSON.stringify(prefs.get()))
}
