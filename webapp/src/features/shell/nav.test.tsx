import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { goBack, useAddressParams } from './nav'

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
it('duas mudanças seguidas no endereço se somam: abrir "Novo card" logo depois de escolher o projeto não desfaz a escolha', () => {
  const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={['/kanban?situacao=needs']}>{children}</MemoryRouter>
  const { result } = renderHook(() => ({ address: useAddressParams(), search: useLocation().search }), { wrapper })
  act(() => { const [, change] = result.current.address; change('projeto', 'p1'); change('novo', '1') })
  expect(result.current.search).toBe('?situacao=needs&projeto=p1&novo=1')
  act(() => { const [, change] = result.current.address; change('situacao', null); change('novo', null) })
  expect(result.current.search).toBe('?projeto=p1')
})
