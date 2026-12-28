import { screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import * as hooks from '@/live/hooks'
import type { Fleet, PendingRow } from '@/live/hooks'
import type { Card } from '@/lib/types'
import { card } from '@/test/helpers'
import { mount } from '@/test/render'
import { CardRequests, CardSummary } from './CardSummary'

const request: PendingRow = { id: 'pd-1', session: 's-perm', pc: 'casa', kind: 'permission', title: 'Executar comando', summary: 'bun run migrate', options: [{ id: 'allow', label: 'Permitir', kind: 'once' }, { id: 'deny', label: 'Negar', kind: 'deny' }] }
const fleet = (offline: string[]): Fleet => ({ devices: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }], inventories: new Map(), offline: new Set(offline), sessions: [], pending: [request], projects: [], loading: false, hidden: 0 })
const asking = card({ id: 'c6', situation: 'permission', flag: 'needs_you', hold: 'pending', session: { host: 'casa', id: 's-perm' } })

it('custo que nenhuma IA informou (null) aparece como não informado, nunca como zero', () => {
  vi.spyOn(hooks, 'useFleet').mockReturnValue(fleet([]))
  const { unmount } = mount(<CardSummary card={card({ costUsd: null, coder: { agent: 'antigravity', model: 'neon', effort: null } })} />)
  expect(screen.getByText('Custo').parentElement).toHaveTextContent('CustoNão informado')
  expect(screen.queryByText(/US\$/)).toBeNull()
  unmount()
  const codex = mount(<CardSummary card={card({ costUsd: null, coder: { agent: 'codex', model: 'gpt', effort: null } })} />)
  expect(screen.getByText('Custo').parentElement).toHaveTextContent('O Codex não informa em dólar')
  codex.unmount()
  mount(<CardSummary card={card({ costUsd: 0 })} />)
  expect(screen.getByText('Custo').parentElement).toHaveTextContent('US$ 0,00')
})
it('documentação: os arquivos, o motivo da dispensa ou o aviso de que falta; sem conferência não aparece nada', () => {
  vi.spyOn(hooks, 'useFleet').mockReturnValue(fleet([]))
  const says = (docs: Card['docs']) => { const { unmount } = mount(<CardSummary card={card({ docs })} />), text = screen.queryByText('Documentação')?.parentElement?.textContent; unmount(); return text }
  expect(says({ state: 'updated', files: ['README.md', 'docs/ia/mapa.md'] })).toBe('DocumentaçãoAtualizadaREADME.mddocs/ia/mapa.md')
  expect(says({ state: 'waived', reason: 'Só mudou o nome de uma variável.' })).toBe('DocumentaçãoDispensada pela IASó mudou o nome de uma variável.')
  expect(says({ state: 'missing' })).toContain('Faltando')
  expect(says(null)).toBeUndefined()
})
it('testes e review que ficaram da tentativa anterior aparecem como da tentativa anterior', () => {
  vi.spyOn(hooks, 'useFleet').mockReturnValue(fleet([]))
  const old = card({ column: 'coding', stage: 'coding', attempt: 2, tests: { state: 'failed', summary: '4 de 131 falharam', previous: true }, review: { state: 'changes_requested', summary: 'Falta tratar o erro de rede.', previous: true } })
  const { unmount } = mount(<CardSummary card={old} />)
  expect(screen.getByText('Testes').parentElement).toHaveTextContent('Testes falharamDa tentativa anterior')
  expect(screen.getByText('Testes').parentElement!.querySelector<HTMLElement>('[data-tests]')!.dataset.tone).toBe('muted')
  const review = screen.getByText('Tentativa anterior: Pediu mudanças')
  expect(review.dataset.tone).toBe('muted')
  unmount()
  mount(<CardSummary card={{ ...old, review: { state: 'changes_requested' } }} />)
  expect(screen.getByText('Pediu mudanças').dataset.tone).toBe('danger')
  expect(screen.queryByText(/Tentativa anterior: Pediu/)).toBeNull()
})
it('no card, com a máquina desligada, o pedido fica sem botões ativos e diz quando dá para responder', () => {
  vi.spyOn(hooks, 'useFleet').mockReturnValue(fleet(['casa']))
  mount(<CardRequests card={asking} />)
  expect(screen.getByRole('button', { name: 'Permitir' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Negar' })).toBeDisabled()
  expect(screen.getByRole('status')).toHaveTextContent('A máquina está sem conexão. Dá para responder quando ela voltar.')
  // Nada promete que a resposta dada agora chega depois: ela não seria nem enviada.
  expect(screen.queryByText(/a resposta só chega quando ele voltar/)).toBeNull()
})
it('com a máquina ligada o pedido do card continua respondível ali mesmo', () => {
  vi.spyOn(hooks, 'useFleet').mockReturnValue(fleet([]))
  mount(<CardRequests card={asking} />)
  expect(screen.getByRole('button', { name: 'Permitir' })).toBeEnabled()
  expect(screen.queryByRole('status')).toBeNull()
})
it('só o card do quadro manda responder no comentário: na conversa, quem responde é o próprio pedido', () => {
  vi.spyOn(hooks, 'useFleet').mockReturnValue(fleet([]))
  const board = mount(<CardSummary card={card({ column: 'coding', stage: 'coding', flag: 'needs_you', hold: 'question', flagReason: 'Qual cor?' })} />)
  expect(screen.getByText(/Responda no comentário abaixo/)).toBeVisible()
  board.unmount()
  mount(<CardSummary card={card({ origin: 'session', column: 'coding', stage: 'coding', flag: 'needs_you', hold: 'question', flagReason: 'Qual cor?' })} />)
  expect(screen.queryByText(/Responda no comentário/)).toBeNull()
})
it('interrompida e sem lista de tarefas, o card não diz "Em andamento"', () => {
  vi.spyOn(hooks, 'useFleet').mockReturnValue(fleet([]))
  const progress = { percent: null, done: 0, total: 0, label: 'Em andamento' }
  const working = mount(<CardSummary card={card({ origin: 'session', column: 'coding', stage: 'coding', situation: 'working', progress })} />)
  expect(screen.getByText('Em andamento')).toBeVisible()
  working.unmount()
  mount(<CardSummary card={card({ origin: 'session', column: 'coding', stage: 'coding', situation: 'interrupted', progress })} />)
  expect(screen.queryByText('Em andamento')).toBeNull()
})
