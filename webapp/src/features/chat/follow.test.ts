import { expect, it } from 'vitest'
import { followsEnd } from './follow'

const box = (scrollTop: number, scrollHeight = 2000, clientHeight = 600) => ({ scrollTop, scrollHeight, clientHeight })

it('continua no fim quando uma imagem carrega e o conteúdo cresce sem ninguém rolar', () => {
  // Estava no fim (1400 de 2000); a imagem somou 377 px e o evento de rolagem chegou com a mesma posição.
  expect(followsEnd(true, 1400, box(1400, 2377))).toBe(true)
})
it('quem sobe para ler deixa de acompanhar; quem volta ao fim acompanha de novo', () => {
  expect(followsEnd(true, 1400, box(900))).toBe(false)
  expect(followsEnd(false, 900, box(1000))).toBe(false)
  expect(followsEnd(false, 1000, box(1390))).toBe(true)
})
it('subir só um pouco, ainda perto do fim, não solta', () => {
  expect(followsEnd(true, 1400, box(1320))).toBe(true)
})
