import { screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { session } from '@/test/helpers'
import { mount } from '@/test/render'
import type { Row } from '@/live/hooks'
import type { Session } from '@/lib/types'
import { SessionRow } from './SessionRow'

const row = (change: Partial<Session>): Row => ({ ...session({ title: 'Fila editável', ...change }), pc: 'casa', pcName: 'Casa' })
const tests = { state: 'failed', total: 131, passed: 127, failed: 4, skipped: 0, failures: [], summary: '', source: 'agent', at: 1 } as unknown as Session['tests']

it('mostra o estado com ícone e nome, o que a IA faz, o progresso e os testes', () => {
  mount(<SessionRow row={row({ situation: 'working', situationText: 'Rodando os testes', progress: { percent: 60, done: 2, total: 4, label: 'Rodando os testes' }, tests, cardRef: { id: 'c5', number: 5, title: 'Fila' } })} />)
  const link = screen.getByRole('link', { name: /Fila editável/ })
  expect(link).toHaveTextContent('Trabalhando · Rodando os testes · #5')
  expect(link.closest('[data-situation]')).toHaveAttribute('data-situation', 'working')
  expect(screen.getByRole('progressbar', { name: 'Progresso de Fila editável' })).toHaveAttribute('aria-valuenow', '60')
  expect(link).toHaveTextContent('60%')
  expect(link).toHaveTextContent('4 de 131 falharam')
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
