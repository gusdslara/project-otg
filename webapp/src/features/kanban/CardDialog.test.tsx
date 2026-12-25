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
  // Confirmado aqui, vai com force: sem ele o servidor responderia 409 e a pergunta apareceria duas vezes.
  expect(request).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledWith(undefined, 'kanban/cards/c18/action', { action: 'conclude', force: true }, {})
})
it('o servidor recusa concluir por um pedido que a tela não via (409 com force): a recusa vira a pergunta, e confirmar envia force', async () => {
  const { request, actions } = open(talk({ situation: 'done' }))
  const refusal = 'A conversa ainda espera a resposta de uma pergunta. Responda antes, ou confirme para concluir mesmo assim.'
  request.mockRejectedValueOnce(new api.ApiError(refusal, 409, { error: refusal, force: true }))
  await userEvent.click(actions.getByRole('button', { name: 'Concluir' }))
  const confirm = await screen.findByRole('dialog', { name: 'Concluir mesmo assim?' })
  expect(confirm).toHaveTextContent(refusal)
  expect(request).toHaveBeenCalledTimes(1)
  await userEvent.click(within(confirm).getByRole('button', { name: 'Concluir' }))
  expect(request).toHaveBeenCalledTimes(2)
  expect(request).toHaveBeenLastCalledWith(undefined, 'kanban/cards/c18/action', { action: 'conclude', force: true }, {})
})
it('recusado pelo servidor e cancelado pelo dono: nada mais é enviado', async () => {
  const { request, actions } = open(talk({ situation: 'done' }))
  request.mockRejectedValueOnce(new api.ApiError('A conversa ainda espera uma permissão. Responda antes, ou confirme para concluir mesmo assim.', 409, { force: true }))
  await userEvent.click(actions.getByRole('button', { name: 'Concluir' }))
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Concluir mesmo assim?' })).getByRole('button', { name: 'Cancelar' }))
  expect(request).toHaveBeenCalledTimes(1)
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
