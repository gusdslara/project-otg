import { afterEach, expect, it, vi } from 'vitest'
import { goBack } from './nav'

afterEach(() => { window.history.replaceState(null, '', '#/') })

it('quem abriu a tela direto por um link troca a tela atual pelo destino, sem empilhar: o próximo Voltar não cai nela de novo', () => {
  window.history.replaceState({ idx: 0 }, '', '#/s/casa/s1')
  const entries = window.history.length
  goBack('/sessoes')
  expect(location.hash).toBe('#/sessoes')
  expect(window.history.length).toBe(entries)
})
it('com telas do console para trás, volta uma', () => {
  window.history.replaceState({ idx: 2 }, '', '#/s/casa/s1')
  const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
  goBack('/sessoes')
  expect(back).toHaveBeenCalledOnce()
  expect(location.hash).toBe('#/s/casa/s1')
})
