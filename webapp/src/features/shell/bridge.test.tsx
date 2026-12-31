import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { OtgNative } from '@/lib/native'
import { handleBack, installBridge } from './bridge'
import { confirmDialog, Dialogs } from './feedback'

beforeEach(() => { window.OtgNative = { session: () => '{}' } as OtgNative; installBridge() })
afterEach(() => { delete window.OtgNative; window.history.replaceState(null, '', '#/') })

it('uma notificação tocada com um diálogo aberto fecha o diálogo antes de abrir a tela', async () => {
  render(<Dialogs />)
  let answer: boolean | undefined
  act(() => { void confirmDialog('Interromper?', 'A IA para agora.').then(value => { answer = value }) })
  expect(await screen.findByRole('dialog', { name: 'Interromper?' })).toBeVisible()
  window.otgOpen!('#/kanban/c1')
  await waitFor(() => expect(location.hash).toBe('#/kanban/c1'))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(answer).toBe(false)
})
it('o Voltar do Android fecha primeiro o diálogo; na tela aberta por um link, troca a tela pela Entrada e depois deixa o app sair', async () => {
  render(<Dialogs />)
  window.history.replaceState({ idx: 0 }, '', '#/sessoes')
  act(() => { void confirmDialog('Sair?', '') })
  await screen.findByRole('dialog')
  const entries = window.history.length
  expect(handleBack()).toBe(true)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(location.hash).toBe('#/sessoes')
  expect(handleBack()).toBe(true)
  expect(location.hash).toBe('#/')
  expect(window.history.length).toBe(entries)
  expect(handleBack()).toBe(false)
})
it('com telas para trás, volta uma', () => {
  window.history.replaceState({ idx: 2 }, '', '#/sessoes')
  const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
  expect(handleBack()).toBe(true)
  expect(back).toHaveBeenCalledOnce()
})
it('a página de entrada que volta para o próprio aparelho vai para quem recebe a volta; num app antigo, só abre', () => {
  // Cada teste instala a ponte outra vez, e um toque chega a todas: aqui importa para onde foi, não quantas vezes.
  const signIn = vi.fn(), openExternal = vi.fn(), entry = 'https://exemplo.com/oauth?redirect_uri=' + encodeURIComponent('http://127.0.0.1:1455/auth/callback') + '&state=e1'
  render(<><a href={entry} target="_blank" rel="noreferrer">entrar</a><a href="https://exemplo.com/outra?redirect_uri=https%3A%2F%2Fexemplo.com" target="_blank" rel="noreferrer">outra</a></>)
  Object.assign(window.OtgNative!, { signIn, openExternal })
  screen.getByText('entrar').click(); screen.getByText('outra').click()
  const sent = (spy: typeof signIn) => [...new Set(spy.mock.calls.flat())]
  expect([sent(signIn), sent(openExternal)]).toEqual([[entry], ['https://exemplo.com/outra?redirect_uri=https%3A%2F%2Fexemplo.com']])
  Object.assign(window.OtgNative!, { signIn: undefined })
  screen.getByText('entrar').click()
  expect(openExternal).toHaveBeenLastCalledWith(entry)
})
