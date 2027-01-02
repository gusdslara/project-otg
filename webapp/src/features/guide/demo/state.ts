import { createStore } from '@/lib/store'

/** Verdadeiro enquanto a tela mostra as máquinas de exemplo do tutorial, e não as da pessoa. Quem avisa o lado de fora (o selo do app) consulta aqui. */
export const example = createStore(false)
export { EXAMPLE_TOKEN } from '@/lib/wire'
