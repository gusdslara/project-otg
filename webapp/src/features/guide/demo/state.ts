import { createStore } from '@/lib/store'

/** Verdadeiro enquanto a tela mostra as máquinas de exemplo do tutorial, e não as da pessoa. Quem avisa o lado de fora (o selo do app) consulta aqui. */
export const example = createStore(false)
/** A credencial das máquinas de exemplo. Nenhum servidor a conhece: o que a leva é respondido nesta página (answer.ts). */
export const EXAMPLE_TOKEN = 'exemplo-do-tutorial'
