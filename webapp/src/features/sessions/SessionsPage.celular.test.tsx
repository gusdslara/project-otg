import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { keys } from '@/live/live'
import { enter, inventory, leave, online, pc, touchScreen } from '@/test/app'
import { session } from '@/test/helpers'
import { mount } from '@/test/render'
import { SessionsPage } from './SessionsPage'

const casa = pc(), notebook = pc('notebook', 'Notebook')
beforeEach(() => { touchScreen(); enter(casa, notebook); online() })
afterEach(() => { leave(); vi.unstubAllGlobals() })

it('mostra as conversas de todas as máquinas e agentes, também as abertas direto no terminal', async () => {
  mount(<SessionsPage />, '/sessoes', queries => {
    queries.setQueryData(keys.inventory('casa'), inventory({ sessions: [
      session({ id: 'a', agent: 'claude', title: 'Corrigir o frete', situation: 'working' }),
      session({ id: 'b', agent: 'antigravity', title: 'Relatório de vendas', situation: 'done', status: 'pronta' }),
      session({ id: 'c', agent: 'claude', title: 'Aberta no terminal', external: true, status: 'ativa fora do OTG', live: 'busy', situation: 'working' }),
    ] }))
    queries.setQueryData(keys.inventory('notebook'), inventory({ sessions: [session({ id: 'd', agent: 'codex', title: 'Migrar o cadastro', external: true, status: 'histórico', situation: 'idle' })] }, notebook))
  })
  for (const [title, path] of [['Corrigir o frete', '/s/casa/a'], ['Relatório de vendas', '/s/casa/b'], ['Aberta no terminal', '/s/casa/c'], ['Migrar o cadastro', '/s/notebook/d']] as const) {
    expect(screen.getByRole('link', { name: new RegExp(title) })).toHaveAttribute('href', path)
  }
  expect(screen.getByText('4 conversas · 2 máquinas conectadas')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Filtros' }))
  const sheet = screen.getByRole('dialog', { name: 'Filtros' })
  for (const agent of ['Claude', 'Antigravity', 'Codex']) expect(within(sheet).getByRole('button', { name: agent })).toBeVisible()
  // Um filtro ligado aparece contado no botão, e limpar volta a mostrar tudo.
  await userEvent.click(within(sheet).getByRole('button', { name: 'Codex' }))
  await userEvent.click(within(sheet).getByRole('button', { name: 'Ver conversas' }))
  expect(screen.getByRole('button', { name: 'Filtros: 1 ligado' })).toBeVisible()
  expect(screen.queryByRole('link', { name: /Corrigir o frete/ })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Filtros: 1 ligado' }))
  await userEvent.click(screen.getByRole('button', { name: 'Limpar filtros' }))
  await userEvent.click(screen.getByRole('button', { name: 'Ver conversas' }))
  expect(screen.getByRole('button', { name: 'Filtros' })).toBeVisible()
})