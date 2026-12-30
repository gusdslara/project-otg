import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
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
const checked = { state: 'complete' as const, items: [], at: 1 }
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
  const { request, actions } = open(talk({ situation: 'done', check: checked }))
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
it('pausar no meio da publicação: o aviso do servidor vira a pergunta, e só parar no meio envia force', async () => {
  const { request, actions } = open(card({ id: 'c18', column: 'review', stage: 'publishing', situation: 'working' }))
  const refusal = 'A publicação está no meio e pode ficar pela metade.'
  request.mockRejectedValueOnce(new api.ApiError(refusal, 409, { error: refusal, force: true }))
  await userEvent.click(actions.getByRole('button', { name: 'Pausar' }))
  const confirm = await screen.findByRole('dialog', { name: 'Parar a publicação no meio?' })
  expect(confirm).toHaveTextContent(refusal)
  expect(request).toHaveBeenCalledTimes(1)
  await userEvent.click(within(confirm).getByRole('button', { name: 'Parar no meio' }))
  expect(request).toHaveBeenLastCalledWith(undefined, 'kanban/cards/c18/action', { action: 'pause', force: true }, {})
})
it('recusado pelo servidor e cancelado pelo dono: nada mais é enviado', async () => {
  const { request, actions } = open(talk({ situation: 'done', check: checked }))
  request.mockRejectedValueOnce(new api.ApiError('A conversa ainda espera uma permissão. Responda antes, ou confirme para concluir mesmo assim.', 409, { force: true }))
  await userEvent.click(actions.getByRole('button', { name: 'Concluir' }))
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Concluir mesmo assim?' })).getByRole('button', { name: 'Cancelar' }))
  expect(request).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledWith(undefined, 'kanban/cards/c18/action', { action: 'conclude' }, {})
})
it('sem pedido em aberto, Concluir é a ação em destaque e conclui direto', async () => {
  const done = talk({ situation: 'done', check: checked })
  expect(awaitsAnswer(done)).toBe(false)
  const { request, actions } = open(done)
  const conclude = actions.getByRole('button', { name: 'Concluir' })
  expect(conclude).toHaveClass('bg-accent')
  await userEvent.click(conclude)
  expect(request).toHaveBeenCalledWith(undefined, 'kanban/cards/c18/action', { action: 'conclude' }, {})
  expect(screen.queryByRole('dialog', { name: 'Concluir mesmo assim?' })).toBeNull()
})
it('o card que a IA desenvolve traz Abrir conversa, que leva à conversa dela', () => {
  const { actions } = open(card({ id: 'c5', number: 5, title: 'Fila editável', column: 'coding', stage: 'coding', situation: 'working', session: { host: 'casa', id: 's-fila' } }))
  expect(actions.getByRole('link', { name: 'Abrir conversa' })).toHaveAttribute('href', '/s/casa/s-fila')
})
it('pausar, retomar, tentar de novo, assumir e publicar chegam ao relay como a ação certa; publicar e assumir pedem confirmação', async () => {
  const work = (change: Partial<Card>) => card({ id: 'c5', number: 5, title: 'Fila editável', column: 'coding', stage: 'coding', session: { host: 'casa', id: 's-fila' }, ...change })
  const steps: [Partial<Card>, string, string, string?][] = [
    [{ situation: 'working' }, 'Pausar', 'pause'],
    [{ flag: 'paused', situation: 'paused' }, 'Retomar', 'resume'],
    [{ flag: 'failed', situation: 'error' }, 'Tentar de novo', 'retry'],
    [{ situation: 'working' }, 'Assumir', 'take_over', 'Assumir este card?'],
    [{ column: 'review', stage: 'waiting_publish', situation: 'publish', pr: { number: 3, url: 'https://exemplo.com.br/pr/3', state: 'merged' } }, 'Publicar', 'publish', 'Publicar agora?'],
  ]
  for (const [change, label, action, question] of steps) {
    const { request, actions } = open(work(change))
    request.mockClear()
    await userEvent.click(actions.getByRole('button', { name: label }))
    if (question) {
      const confirm = await screen.findByRole('dialog', { name: question })
      expect(request, label + ' sem confirmar').not.toHaveBeenCalled()
      await userEvent.click(within(confirm).getByRole('button', { name: label }))
    }
    expect(request, label).toHaveBeenCalledWith(undefined, 'kanban/cards/c5/action', { action }, {})
    cleanup()
  }
})

it('a IA parou com coisa em aberto: Concluir não é destaque, mostra o que falta e pede confirmação com o motivo', async () => {
  const { request, actions } = open(talk({ situation: 'blocked', flag: 'needs_you', check: { state: 'pending', items: ['Sem commit em loja: a.ts, b.ts.', 'Fazer o deploy'], at: 1 } }))
  expect(within(actions.getByRole('list', { name: 'O que ficou em aberto' })).getAllByRole('listitem').map(item => item.textContent)).toEqual(['Sem commit em loja: a.ts, b.ts.', 'Fazer o deploy'])
  expect(actions.getByRole('button', { name: 'Concluir' })).not.toHaveClass('bg-accent')
  await userEvent.click(actions.getByRole('button', { name: 'Concluir' }))
  const confirm = await screen.findByRole('dialog', { name: 'Concluir mesmo assim?' })
  expect(confirm).toHaveTextContent('Ainda falta: Sem commit em loja: a.ts, b.ts. Fazer o deploy')
  expect(request).not.toHaveBeenCalled()
  await userEvent.click(within(confirm).getByRole('button', { name: 'Concluir' }))
  expect(request).toHaveBeenCalledWith(undefined, 'kanban/cards/c18/action', { action: 'conclude', force: true }, {})
})
it('conferindo, sem conexão ou numa máquina que não confere, Concluir diz o que não se sabe e conclui com a confirmação', async () => {
  for (const [change, words] of [
    [{ situation: 'working', check: { state: 'checking', items: [], at: 0 } }, 'O OTG ainda confere se a IA terminou tudo.'],
    [{ situation: 'offline' }, 'A máquina está sem conexão, e não dá para saber como a conversa terminou.'],
  ] as [Partial<Card>, string][]) {
    const { request, actions } = open(talk(change))
    await userEvent.click(actions.getByRole('button', { name: 'Concluir' }))
    const confirm = await screen.findByRole('dialog', { name: 'Concluir mesmo assim?' })
    expect(confirm).toHaveTextContent(words)
    await userEvent.click(within(confirm).getByRole('button', { name: 'Concluir' }))
    expect(request).toHaveBeenCalledWith(undefined, 'kanban/cards/c18/action', { action: 'conclude', force: true }, {})
    request.mockClear()
    cleanup()
  }
  const { request, actions } = open(talk({ situation: 'done', column: 'ready' }))
  await userEvent.click(actions.getByRole('button', { name: 'Concluir' }))
  expect(await screen.findByRole('dialog', { name: 'Concluir mesmo assim?' })).toHaveTextContent('Esta máquina não conferiu se a IA terminou tudo.')
  expect(request).not.toHaveBeenCalled()
})
