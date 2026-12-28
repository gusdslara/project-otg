import type { OpId } from '@/lib/contract'

/**
 * O que este navegador mandou fazer, para poder repetir: a tarefa que volta do host não traz os parâmetros. Vale para a aba,
 * e nunca guarda segredo (chave e código de instalação saem antes).
 */
export interface Started { pc: string; op: OpId; params: Record<string, unknown> }
const KEY = 'otg-tasks', KEEP = 20
type Kept = [string, Started][]
function read(): Kept { try { return JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as Kept } catch { return [] } }
export function remember(task: string, started: Started) {
  try { sessionStorage.setItem(KEY, JSON.stringify([[task, started], ...read().filter(([id]) => id !== task)].slice(0, KEEP))) } catch { /* sem armazenamento */ }
}
export const startedHere = (task: string): Started | undefined => read().find(([id]) => id === task)?.[1]
