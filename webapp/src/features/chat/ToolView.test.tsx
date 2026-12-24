import { screen } from '@testing-library/react'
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
