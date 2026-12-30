import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import { access } from '@/features/auth/access'
import { CardItem } from '@/features/kanban/CardItem'
import { setLanguage } from '@/lib/i18n'
import { keys } from '@/live/live'
import { card, session } from '@/test/helpers'
import { listMachines, stopped } from '@/test/machines'
import { mount } from '@/test/render'
import type { Row } from '@/live/hooks'
import type { Board, Card, Session } from '@/lib/types'
import { SessionCard } from './SessionCard'

const row = (change: Partial<Session>): Row => ({ ...session({ title: 'Fila editável', ...change }), pc: 'casa', pcName: 'Casa' })
const board = (cards: Card[]) => (queries: { setQueryData(key: readonly unknown[], data: Board): unknown }) => { queries.setQueryData(keys.board, { cards, projects: [], controls: { paused: false } } as unknown as Board) }
const tests = { state: 'failed', total: 131, passed: 127, failed: 4, skipped: 0, failures: [], summary: '', source: 'agent', at: 1 } as unknown as Session['tests']

it('mostra o estado com ícone e nome, o que a IA faz, o card, o progresso e os testes', () => {
  mount(<SessionCard row={row({ situation: 'working', situationText: 'Rodando os testes', branch: 'fila', progress: { percent: 60, done: 2, total: 4, label: 'Rodando os testes' }, tests, cardRef: { id: 'c5', number: 5, title: 'Fila' } })} />, '/', board([card({ id: 'c5', number: 5, origin: 'session', session: { host: 'casa', id: 's1' }, progress: { percent: 95, done: 2, total: 4, label: '' } })]))
  const item = screen.getByRole('article', { name: 'Fila editável' })
  expect(screen.getByRole('link', { name: 'Fila editável' })).toHaveAttribute('href', '/s/casa/s1')
  expect(item).toHaveAttribute('data-situation', 'working')
  expect(within(item).getByText('Em andamento')).toBeVisible()
  expect(item).toHaveTextContent('Rodando os testes')
  expect(item).toHaveTextContent('fila')
  expect(item).toHaveTextContent('#5')
  expect(screen.getByRole('progressbar', { name: 'Progresso de Fila editável' })).toHaveAttribute('aria-valuenow', '60')
  expect(item).toHaveTextContent('60%')
  expect(item).toHaveTextContent('2 de 4 tarefas')
  expect(item).toHaveTextContent('4 de 131 falharam')
})
it('conversa de card do motor mostra o percentual do card e as tarefas em palavras', () => {
  const talk = row({ situation: 'working', progress: { percent: 50, done: 1, total: 3, label: 'Escrever a migração' }, cardRef: { id: 'c6', number: 6, title: 'Migrar' } })
  mount(<SessionCard row={talk} />, '/', board([card({ id: 'c6', number: 6, origin: 'board', session: { host: 'casa', id: 's1' }, progress: { percent: 22, done: 1, total: 3, label: 'Em andamento' } })]))
  const bar = screen.getByRole('progressbar', { name: 'Progresso de Fila editável' })
  expect(bar).toHaveAttribute('aria-valuenow', '22')
  expect(bar).toHaveAttribute('aria-valuetext', '22% · 1 de 3 tarefas · Escrever a migração')
  expect(screen.getByRole('article')).toHaveTextContent('1 de 3 tarefas')
  expect(screen.getByRole('article')).not.toHaveTextContent('50%')
})
it('com card e o quadro ainda por chegar o cartão não mostra percentual; quando chega, mostra o do card', async () => {
  const talk = row({ situation: 'working', progress: { percent: 50, done: 1, total: 3, label: '' }, cardRef: { id: 'c6', number: 6, title: 'Migrar' } })
  const { queries } = mount(<SessionCard row={talk} />)
  expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow')
  expect(screen.getByRole('article')).not.toHaveTextContent('%')
  expect(screen.getByRole('article')).toHaveTextContent('1 de 3 tarefas')
  board([card({ id: 'c6', number: 6, origin: 'board', progress: { percent: 22, done: 1, total: 3, label: '' } })])(queries)
  expect(await screen.findByText('22%')).toBeVisible()
})
it('impedida mostra o motivo; com a máquina desligada, o que estava em andamento aparece sem conexão', () => {
  const { unmount } = mount(<SessionCard row={row({ status: 'erro', situation: 'blocked', situationText: 'Limite de uso do Codex atingido. Volta às 18h.' })} />)
  expect(screen.getByRole('article')).toHaveTextContent('Limite de uso do Codex atingido. Volta às 18h.')
  unmount()
  mount(<SessionCard row={row({ situation: 'working' })} offline />)
  expect(screen.getByRole('article')).toHaveAttribute('data-situation', 'offline')
})
it('com a máquina parada pelo provedor, a conversa espera por ela, no cartão e no menu', async () => {
  access.set(current => ({ ...current, devices: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }] }))
  mount(<SessionCard row={row({ situation: 'working' })} offline />, '/', queries => listMachines(queries, [stopped()]))
  expect(screen.getByRole('article')).toHaveTextContent('Esperando a máquina')
  await userEvent.click(screen.getByRole('button', { name: 'Ações de Fila editável' }))
  expect(await screen.findByRole('menuitem', { name: /^Fixar/ })).toHaveTextContent('parada')
  expect(document.body).not.toHaveTextContent(/sem conexão/i)
  access.set(current => ({ ...current, devices: [] }))
})
it('uma conversa concluída sem lista de tarefas nem testes não ganha barra inventada', () => {
  mount(<SessionCard row={row({ status: 'pronta', situation: 'done', progress: { percent: 100, done: 3, total: 3, label: '' } })} />)
  expect(screen.queryByRole('progressbar')).toBeNull()
})
it('conversa geral diz que é geral no lugar do projeto', () => {
  mount(<SessionCard row={row({ kind: 'general', project: 'geral' })} />)
  expect(screen.getByRole('article')).toHaveTextContent('Conversa geral')
  expect(screen.getByRole('article')).not.toHaveTextContent(/geral.*geral/)
})
it('a linha traz o modelo e o uso de verdade; o que falta é dito, e uma máquina antiga não diz nada', () => {
  const show = (change: Partial<Session>) => { const { unmount } = mount(<SessionCard row={row({ model: null, ...change })} />); const text = document.querySelector('[data-use]')?.textContent ?? null; unmount(); return text }
  const used = { model: 'claude-fable-5-2', label: 'Fable 5.2', effort: 'xhigh', at: 1 }
  expect(show({ used, usage: { contextTokens: 420_000, contextWindow: 1_000_000, inputTokens: 4_120_000, cacheReadTokens: 3_900_000, outputTokens: 18_000, costUsd: 1.84 } })).toBe('Fable 5.2 XHighcontexto 42% de 1 mientrada 4,1 mi, 3,9 mi do cachesaída 18 milUS$ 1,84')
  expect(show({ used: null, usage: undefined })).toBe('Modelo e uso não informados')
  expect(show({ used, usage: { outputTokens: 5 } })).toBe('Fable 5.2 XHighsaída 5')
  expect(show({ used: undefined, usage: undefined })).toBeNull()
})
it('em inglês, a dica do estado também está em inglês, na conversa e no card', async () => {
  await setLanguage('en', false)
  try {
    const { unmount } = mount(<SessionCard row={row({ situation: 'blocked', situationText: 'Limite de uso até 18:00' })} />)
    expect(screen.getByTitle('Usage limit until 18:00')).toBeVisible()
    expect(screen.queryByTitle('Limite de uso até 18:00')).toBeNull()
    unmount()
    mount(<CardItem card={card({ situation: 'working', now: 'Lendo o diff do PR' })} situation="working" />)
    expect(screen.getByText('Reading o diff do PR')).toBeVisible()
  } finally { await setLanguage('pt-BR', false) }
})
