import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import type { Message } from '@/lib/types'
import { mount } from '@/test/render'
import { ToolGroup } from './ToolView'

const device = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }
const tool = (sequence: number, change: Partial<NonNullable<Message['tool']>> = {}, attachments?: Message['attachments']): Message =>
  ({ sequence, role: 'tool', text: 'bun test', attachments, tool: { id: 't' + sequence, name: 'Bash', kind: 'command', title: 'bun test', state: 'running', startedAt: 1, ...change } as Message['tool'] })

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