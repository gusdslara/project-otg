import { screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { keys } from '@/live/live'
import { card, session } from '@/test/helpers'
import { mount } from '@/test/render'
import type { Row } from '@/live/hooks'
import type { Board, Card, Session } from '@/lib/types'
import { SessionRow } from './SessionRow'

const row = (change: Partial<Session>): Row => ({ ...session({ title: 'Fila editável', ...change }), pc: 'casa', pcName: 'Casa' })
const board = (cards: Card[]) => (queries: { setQueryData(key: readonly unknown[], data: Board): unknown }) => { queries.setQueryData(keys.board, { cards, projects: [], controls: { paused: false } } as unknown as Board) }
const tests = { state: 'failed', total: 131, passed: 127, failed: 4, skipped: 0, failures: [], summary: '', source: 'agent', at: 1 } as unknown as Session['tests']

it('mostra o estado com ícone e nome, o que a IA faz, o progresso e os testes', () => {
  mount(<SessionRow row={row({ situation: 'working', situationText: 'Rodando os testes', progress: { percent: 60, done: 2, total: 4, label: 'Rodando os testes' }, tests, cardRef: { id: 'c5', number: 5, title: 'Fila' } })} />, '/', board([card({ id: 'c5', number: 5, origin: 'session', session: { host: 'casa', id: 's1' }, progress: { percent: 95, done: 2, total: 4, label: '' } })]))
  const link = screen.getByRole('link', { name: /Fila editável/ })
  expect(link).toHaveTextContent('Trabalhando · Rodando os testes · #5')
  expect(link.closest('[data-situation]')).toHaveAttribute('data-situation', 'working')
  expect(screen.getByRole('progressbar', { name: 'Progresso de Fila editável' })).toHaveAttribute('aria-valuenow', '60')
  expect(link).toHaveTextContent('60%')
  expect(link).toHaveTextContent('2 de 4 tarefas')
  expect(link).toHaveTextContent('4 de 131 falharam')
})
it('conversa de card do motor mostra o percentual do card e as tarefas em palavras, também na lista estreita', () => {
  const talk = row({ situation: 'working', progress: { percent: 50, done: 1, total: 3, label: 'Escrever a migração' }, cardRef: { id: 'c6', number: 6, title: 'Migrar' } })
  const engine = board([card({ id: 'c6', number: 6, origin: 'board', session: { host: 'casa', id: 's1' }, progress: { percent: 22, done: 1, total: 3, label: 'Programando' } })])
  const { unmount } = mount(<SessionRow row={talk} />, '/', engine)
  const bar = screen.getByRole('progressbar', { name: 'Progresso de Fila editável' })
  expect(bar).toHaveAttribute('aria-valuenow', '22')
  expect(bar).toHaveAttribute('aria-valuetext', '22% · 1 de 3 tarefas · Escrever a migração')
  expect(screen.getByRole('link')).toHaveTextContent('22%1 de 3 tarefas')
  expect(screen.getByRole('link')).not.toHaveTextContent('50%')
  unmount()
  mount(<SessionRow row={talk} compact />, '/', engine)
  expect(screen.getByRole('link')).toHaveTextContent('Trabalhando · 22%')
})
it('com card e o quadro ainda por chegar a linha não mostra percentual; quando chega, mostra o do card', async () => {
  const talk = row({ situation: 'working', progress: { percent: 50, done: 1, total: 3, label: '' }, cardRef: { id: 'c6', number: 6, title: 'Migrar' } })
  const { queries } = mount(<SessionRow row={talk} />)
  expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow')
  expect(screen.getByRole('link')).not.toHaveTextContent('%')
  expect(screen.getByRole('link')).toHaveTextContent('1 de 3 tarefas')
  board([card({ id: 'c6', number: 6, origin: 'board', progress: { percent: 22, done: 1, total: 3, label: '' } })])(queries)
  expect(await screen.findByText('22%')).toBeVisible()
})
it('impedida mostra o motivo; com o PC desligado, o que estava em andamento aparece como PC desligado', () => {
  const { unmount } = mount(<SessionRow row={row({ status: 'erro', situation: 'blocked', situationText: 'Limite de uso do Codex atingido. Volta às 18h.' })} />)
  expect(screen.getByRole('link')).toHaveTextContent('Impedida · Limite de uso do Codex atingido. Volta às 18h.')
  unmount()
  mount(<SessionRow row={row({ situation: 'working' })} offline />)
  expect(screen.getByRole('link').closest('[data-situation]')).toHaveAttribute('data-situation', 'offline')
})
it('uma conversa concluída sem lista de tarefas nem testes não ganha barra inventada', () => {
  mount(<SessionRow row={row({ status: 'pronta', situation: 'done', progress: { percent: 100, done: 3, total: 3, label: '' } })} />)
  expect(screen.queryByRole('progressbar')).toBeNull()
})
