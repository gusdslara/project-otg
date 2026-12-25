import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as auth from '@/features/auth/access'
import * as api from '@/lib/api'
import { createStore } from '@/lib/store'
import type { Board, Inventory, SessionDetail } from '@/lib/types'
import { keys, type PcStatus } from '@/live/live'
import { card, detail, session } from '@/test/helpers'
import { mount } from '@/test/render'
import { ChatView } from './ChatView'

const device = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }
beforeEach(() => {
  // O jsdom não mede nada: basta existir.
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  auth.access.set(current => ({ ...current, devices: [device] }))
  vi.spyOn(auth, 'liveFor').mockReturnValue({ device, skew: 0, status: createStore<PcStatus>({ link: 'live', lastSync: 1 }) } as never)
})
afterEach(() => { vi.unstubAllGlobals(); auth.access.set(current => ({ ...current, devices: [] })) })

function open(change: Partial<SessionDetail>) {
  const data = detail(change)
  const request = vi.spyOn(api, 'request').mockResolvedValue({} as never)
  mount(<ChatView pc="casa" id="s1" several={false} onClose={() => {}} onReplaced={() => {}} />, '/s/casa/s1', queries => {
    queries.setQueryData<Inventory>(keys.inventory('casa'), { machine: { id: 'casa', name: 'Desktop de casa' }, projects: [{ id: 'p1', name: 'Loja' }], pending: [], sessions: [data.session] })
    queries.setQueryData<Board>(keys.board, { cards: [card({ id: 'c7', number: 7, title: 'Fila editável', origin: 'session', column: 'coding', session: { host: 'casa', id: 's1' } })], projects: [], controls: { paused: false } })
    queries.setQueryData(keys.session('casa', 's1'), data)
  })
  return { request }
}

it('a conversa traz o que o dono e a IA escreveram e o texto que ainda está chegando', () => {
  open({ messages: [{ sequence: 1, role: 'user', text: 'Corrija a fila', at: 1 }, { sequence: 2, role: 'assistant', text: 'Achei o limite errado.', at: 2 }], draft: 'Agora vou rodar os tes' })
  const log = screen.getByRole('log', { name: 'Conversa' })
  for (const text of ['Corrija a fila', 'Achei o limite errado.', 'Agora vou rodar os tes']) expect(within(log).getByText(text)).toBeVisible()
})
it('as ações da IA aparecem na conversa, entre as mensagens, e abrem com a saída', async () => {
  open({ messages: [{ sequence: 1, role: 'user', text: 'Rode os testes', at: 1 }, { sequence: 2, role: 'tool', text: 'bun test', at: 2, tool: { id: 't2', name: 'Bash', kind: 'command', title: 'bun test', state: 'done', input: { command: 'bun test' }, output: '12 passaram' } }, { sequence: 3, role: 'assistant', text: 'Passou tudo.', at: 3 }] })
  const log = within(screen.getByRole('log', { name: 'Conversa' }))
  for (const text of ['Rode os testes', 'Passou tudo.']) expect(log.getByText(text)).toBeVisible()
  await userEvent.click(log.getByRole('button', { name: /bun test/ }))
  expect(log.getByText('12 passaram')).toBeVisible()
})
it('conversa interrompida: o aviso diz o motivo e Continuar manda a IA seguir de onde parou', async () => {
  const { request } = open({ running: false, session: session({ status: 'interrompida', situation: 'interrupted', stoppedBy: 'user' }), messages: [{ sequence: 1, role: 'user', text: 'Corrija a fila', at: 1 }] })
  expect(screen.getByRole('region', { name: 'Interrompida' })).toHaveTextContent('Você interrompeu a IA.')
  await userEvent.click(screen.getByRole('button', { name: 'Continuar' }))
  expect(request).toHaveBeenCalledWith(device, 'message', { session: 's1', text: 'Continue de onde parou.' })
})
it('o andamento da conversa traz o progresso com a tarefa atual, os testes e o card', () => {
  open({ session: session({ situation: 'working', progress: { percent: 50, done: 2, total: 4, label: 'Conferindo a fila' }, cardRef: { id: 'c7', number: 7, title: 'Fila editável' },
    tests: { state: 'failed', total: 12, passed: 11, failed: 1, skipped: 0, failures: ['fila > ordem'], summary: '1 de 12 falhou', command: 'bun test', startedAt: null, at: 1, durationMs: 900, source: 'agent' } }) })
  const region = screen.getByRole('region', { name: 'Andamento' })
  expect(within(region).getByRole('progressbar', { name: 'Progresso da conversa' })).toHaveAttribute('aria-valuenow', '50')
  expect(region).toHaveTextContent('Conferindo a fila')
  expect(region).toHaveTextContent('1 de 12 falhou')
  expect(within(region).getAllByRole('link', { name: 'Abrir o card 7: Fila editável' })[0]).toHaveAttribute('href', '/kanban/c7')
})
