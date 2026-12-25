import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import * as api from '@/lib/api'
import type { Message } from '@/lib/types'
import { mount } from '@/test/render'
import { ToolGroup } from './ToolView'

const device = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }
const tool = (sequence: number, change: Partial<NonNullable<Message['tool']>> = {}, attachments?: Message['attachments']): Message =>
  ({ sequence, role: 'tool', text: 'bun test', attachments, tool: { id: 't' + sequence, name: 'Bash', kind: 'command', title: 'bun test', state: 'running', startedAt: 1, ...change } as Message['tool'] })

it('ação em execução de uma conversa que parou aparece como parada, sem girar', () => {
  mount(<ToolGroup messages={[tool(1)]} nested={new Map()} pc="casa" device={device} live={false} />)
  expect(screen.getByLabelText('Parou sem terminar')).toBeVisible()
  expect(screen.queryByLabelText('Em execução')).toBeNull()
})
it('com a IA trabalhando, a mesma ação aparece em execução', () => {
  mount(<ToolGroup messages={[tool(1)]} nested={new Map()} pc="casa" device={device} live />)
  expect(screen.getByLabelText('Em execução')).toBeVisible()
  expect(screen.queryByLabelText('Parou sem terminar')).toBeNull()
})
it('as imagens que as ações produziram ficam à vista como miniaturas, mesmo com o grupo recolhido', () => {
  vi.spyOn(api, 'request').mockResolvedValue({ data: 'AAAA', mime: 'image/png', width: 4, height: 4 })
  const shot = { id: 'u1', name: 'tela-inicial.png', mime: 'image/png', size: 10, kind: 'image' as const }
  mount(<ToolGroup messages={[tool(1, { state: 'done' }), tool(2, { state: 'done' }, [shot])]} nested={new Map()} pc="casa" device={device} live={false} />)
  expect(screen.getByRole('button', { name: /2 ações/ })).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByRole('list', { name: 'Imagens da IA' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Ampliar: tela-inicial.png' })).toBeVisible()
})
it('tocar na ação do plano mostra cada tarefa com o estado dela', async () => {
  const todos = [{ text: 'Ler o carrinho', state: 'completed' as const }, { text: 'Corrigir o frete', state: 'in_progress' as const }, { text: 'Rodar os testes', state: 'pending' as const }]
  mount(<ToolGroup messages={[tool(1, { name: 'TodoWrite', kind: 'plan', title: 'Plano', state: 'done', todos })]} nested={new Map()} pc="casa" device={device} live={false} />)
  await userEvent.click(screen.getByRole('button', { name: /Plano/ }))
  const rows = screen.getAllByRole('listitem').map(item => [item.textContent, item.querySelector('[role=img]')?.getAttribute('aria-label')])
  expect(rows).toEqual([['Ler o carrinho', 'Feito'], ['Corrigir o frete', 'Em andamento'], ['Rodar os testes', 'A fazer']])
})
it('tocar na edição mostra o arquivo mudado, linha por linha', async () => {
  const diff = [{ path: 'src/frete.ts', added: 1, removed: 1, patch: '@@ -1,1 +1,1 @@\n-const taxa = 10\n+const taxa = 12\n' }]
  mount(<ToolGroup messages={[tool(1, { name: 'Edit', kind: 'edit', title: 'Editar frete.ts', state: 'done', diff })]} nested={new Map()} pc="casa" device={device} live={false} />)
  await userEvent.click(screen.getByRole('button', { name: /Editar frete.ts/ }))
  const changes = await screen.findByRole('region', { name: 'Diferenças' })
  expect(screen.getByText('src/frete.ts')).toBeVisible()
  expect(changes).toHaveTextContent('const taxa = 10')
  expect(changes).toHaveTextContent('const taxa = 12')
})
