import { QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it } from 'vitest'
import { queryClient } from '@/features/auth/access'
import { setLanguage } from '@/lib/i18n'
import { session } from '@/test/helpers'
import type { Fleet } from '@/live/hooks'
import { useInbox } from './useInbox'

afterEach(() => act(() => setLanguage('pt-BR', false)))

it('o idioma que chega depois traduz o que já estava na tela', async () => {
  const at = Date.now(), fleet: Fleet = { devices: [], inventories: new Map(), offline: new Set(), pending: [], projects: [], loading: false, hidden: 0, sessions: [{ ...session({ situation: 'blocked', situationText: 'Limite de uso até 18:00', situationAt: at, updated: at }), pc: 'casa', pcName: 'Casa' }] }
  const { result } = renderHook(() => useInbox(fleet), { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider> })
  const said = () => result.current.needs.map(item => item.kind === 'session' ? item.view.text : '')
  expect(said()).toEqual(['Limite de uso até 18:00'])
  await act(() => setLanguage('en', false))
  expect(said()).toEqual(['Usage limit until 18:00'])
})
