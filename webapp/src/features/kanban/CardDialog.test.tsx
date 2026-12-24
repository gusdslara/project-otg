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
import { awaitsAnswer } from './model'

function open(item: Card) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchInterval: false } } })
  queries.setQueryData(keys.card(item.id), { card: item, events: [] })
  const request = vi.spyOn(api, 'rootRequest').mockResolvedValue({ card: { ...item, column: 'delivered', version: item.version + 1 } } as never)
  render(<QueryClientProvider client={queries}><MemoryRouter><CardDialog id={item.id} projects={[]} onClose={() => {}} /><Dialogs /></MemoryRouter></QueryClientProvider>)
  return { request, actions: within(screen.getByRole('group', { name: 'Ações do card' })) }
}
const talk = (change: Partial<Card>) => card({ id: 'c18', number: 18, title: 'Formato dos relatórios', origin: 'session', column: 'coding', session: { host: 'casa', id: 's-perg' }, ...change })

it('card de conversa com pergunta da IA em aberto: Concluir perde o destaque e pede confirmação antes de concluir', async () => {
  const asking = talk({ situation: 'question', situationText: 'Pergunta: Formato do relatório?' })
  expect(awaitsAnswer(asking)).toBe(true)
  const { request, actions } = open(asking)
  const conclude = actions.getByRole('button', { name: 'Concluir' })
  expect(conclude).not.toHaveClass('bg-accent')
  await userEvent.click(conclude)
  const confirm = await screen.findByRole('dialog', { name: 'Concluir mesmo assim?' })
  expect(confirm).toHaveTextContent('A IA ainda espera sua resposta nesta conversa. Concluir o card não responde o pedido.')
  await userEvent.click(within(confirm).getByRole('button', { name: 'Cancelar' }))
  expect(request).not.toHaveBeenCalled()
  await userEvent.click(actions.getByRole('button', { name: 'Concluir' }))
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Concluir mesmo assim?' })).getByRole('button', { name: 'Concluir' }))
  expect(request).toHaveBeenCalledWith(undefined, 'kanban/cards/c18/action', { action: 'conclude' }, {})
})
it('sem pedido em aberto, Concluir é a ação em destaque e conclui direto', async () => {
  const done = talk({ situation: 'done' })
  expect(awaitsAnswer(done)).toBe(false)
  const { request, actions } = open(done)
  const conclude = actions.getByRole('button', { name: 'Concluir' })
  expect(conclude).toHaveClass('bg-accent')
  await userEvent.click(conclude)
  expect(request).toHaveBeenCalledWith(undefined, 'kanban/cards/c18/action', { action: 'conclude' }, {})
  expect(screen.queryByRole('dialog', { name: 'Concluir mesmo assim?' })).toBeNull()
})
