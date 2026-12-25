import { screen, waitFor, within } from '@testing-library/react'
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
it('o plano da IA abre com cada tarefa e o estado dela', async () => {
  const todos = [{ text: 'Ler o relay', state: 'completed' as const }, { text: 'Corrigir a fila', state: 'in_progress' as const }, { text: 'Rodar os testes', state: 'pending' as const }]
  mount(<ToolGroup messages={[tool(1, { name: 'TodoWrite', kind: 'plan', title: 'Plano de 3 tarefas', state: 'done', todos })]} nested={new Map()} pc="casa" device={device} live={false} />)
  await userEvent.click(screen.getByRole('button', { name: /Plano de 3 tarefas/ }))
  expect(screen.getAllByRole('listitem').map(item => [within(item).getByRole('img').getAttribute('aria-label'), item.textContent])).toEqual([['Feito', 'Ler o relay'], ['Em andamento', 'Corrigir a fila'], ['A fazer', 'Rodar os testes']])
})
it('a mudança de arquivo abre com o nome do arquivo e as linhas que saíram e entraram', async () => {
  const diff = [{ path: 'src/fila.ts', added: 1, removed: 1, patch: '@@ -1,2 +1,2 @@\n import fila\n-const limite = 1\n+const limite = 20\n' }]
  const { container } = mount(<ToolGroup messages={[tool(1, { name: 'Edit', kind: 'edit', title: 'Editar fila.ts', state: 'done', diff })]} nested={new Map()} pc="casa" device={device} live={false} />)
  await userEvent.click(screen.getByRole('button', { name: /Editar fila.ts/ }))
  expect(await screen.findByText(/src\/fila\.ts/, undefined, { timeout: 5000 })).toBeVisible()
  await waitFor(() => { expect(container).toHaveTextContent('const limite = 1'); expect(container).toHaveTextContent('const limite = 20') })
})
