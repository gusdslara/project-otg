import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'
import { Dialogs } from '@/features/shell/feedback'
import * as api from '@/lib/api'
import type { Card } from '@/lib/types'
import { keys } from '@/live/live'
import { card } from '@/test/helpers'
import { CardDialog } from './CardDialog'

function open(item: Card) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchInterval: false } } })
  queries.setQueryData(keys.card(item.id), { card: item, events: [] })
  const request = vi.spyOn(api, 'rootRequest').mockResolvedValue({ card: { ...item, column: 'delivered', version: item.version + 1 } } as never)
  render(<QueryClientProvider client={queries}><MemoryRouter><CardDialog id={item.id} projects={[]} onClose={() => {}} /><Dialogs /></MemoryRouter></QueryClientProvider>)
  return { request, actions: within(screen.getByRole('group', { name: 'Ações do card' })) }
}

it.each<[string, string, Partial<Card>, boolean]>([
  ['Pausar', 'pause', { column: 'coding', stage: 'coding', situation: 'working' }, false],
  ['Retomar', 'resume', { column: 'coding', stage: 'coding', flag: 'paused', situation: 'paused' }, false],
  ['Assumir', 'take_over', { column: 'coding', stage: 'coding', situation: 'working', session: { host: 'casa', id: 's1' } }, true],
  ['Tentar de novo', 'retry', { column: 'coding', stage: 'coding', flag: 'failed', situation: 'error' }, false],
  ['Publicar', 'publish', { column: 'review', stage: 'waiting_publish', situation: 'publish', pr: { number: 3, url: 'https://exemplo.com.br/pr/3', state: 'merged' } }, true],
])('%s: o botão do card manda a ação ao relay', async (label, action, change, asks) => {
  const { request, actions } = open(card({ id: 'c5', number: 5, title: 'Corrigir o frete', ...change }))
  await userEvent.click(actions.getByRole('button', { name: label }))
  if (asks) {
    expect(request).not.toHaveBeenCalled()
    await userEvent.click(within(await screen.findByRole('dialog', { name: label + (label === 'Publicar' ? ' agora?' : ' este card?') })).getByRole('button', { name: label }))
  }
  expect(request).toHaveBeenCalledExactlyOnceWith(undefined, 'kanban/cards/c5/action', { action }, {})
})
it('editar o card salva o título e a prioridade novos por cima da versão que foi lida', async () => {
  const { request, actions } = open(card({ id: 'c5', number: 5, title: 'Corrigir o frete', version: 3 }))
  await userEvent.click(actions.getByRole('button', { name: 'Editar' }))
  const form = within(await screen.findByRole('dialog', { name: 'Editar card #5' }))
  const title = form.getByRole('textbox', { name: 'Título' })
  await userEvent.clear(title)
  await userEvent.type(title, 'Corrigir o frete grátis')
  await userEvent.selectOptions(form.getByRole('combobox', { name: 'Prioridade' }), 'Alta')
  await userEvent.click(form.getByRole('button', { name: 'Salvar' }))
  expect(request).toHaveBeenCalledExactlyOnceWith(undefined, 'kanban/cards/c5', expect.objectContaining({ version: 3, title: 'Corrigir o frete grátis', priority: 'high' }), { method: 'PATCH' })
})
it('do card do motor se abre a conversa da IA que o desenvolve', () => {
  const { actions } = open(card({ id: 'c5', number: 5, column: 'coding', stage: 'coding', situation: 'working', session: { host: 'casa', id: 's1' } }))
  expect(actions.getByRole('link', { name: 'Abrir conversa' })).toHaveAttribute('href', '/s/casa/s1')
})