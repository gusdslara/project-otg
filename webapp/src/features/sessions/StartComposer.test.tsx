import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { access } from '@/features/auth/access'
import * as api from '@/lib/api'
import type { Inventory } from '@/lib/types'
import { keys } from '@/live/live'
import { session } from '@/test/helpers'
import { mount } from '@/test/render'
import { StartComposer } from './StartComposer'

const inventory: Inventory = { machine: { id: 'casa', name: 'Desktop de casa' }, projects: [{ id: 'p1', name: 'Loja' }, { id: 'p2', name: 'Relay' }], pending: [], sessions: [] }
beforeEach(() => { access.set(current => ({ ...current, devices: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }] })) })
afterEach(() => { access.set(current => ({ ...current, devices: [] })) })

it('começa a conversa com o projeto, o agente, o modelo e o esforço escolhidos, e abre a conversa criada', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({ session: session({ id: 'nova' }) } as never)
  const onStarted = vi.fn()
  mount(<StartComposer onStarted={onStarted} />, '/', queries => { queries.setQueryData(keys.inventory('casa'), { ...inventory, agents: [{ id: 'antigravity', name: 'Antigravity', models: [{ id: 'default', label: 'Padrão' }, { id: 'neon', label: 'Neon' }, { id: 'carbon', label: 'Carbon', efforts: ['low', 'high'] }], efforts: ['low', 'medium', 'high'] }] }) })
  await userEvent.click(screen.getByRole('combobox', { name: 'Projeto' }))
  await userEvent.click(screen.getByRole('option', { name: 'Relay' }))
  await userEvent.click(screen.getByRole('button', { name: /^Agente: / }))
  await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: /^Antigravity/ }))
  await userEvent.click(await screen.findByRole('button', { name: /^Modelo: / }))
  // O menu continua aberto, com os esforços que o modelo aceita dentro dele.
  await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: /^Carbon/ }))
  expect(within(screen.getByRole('group', { name: 'Esforço de Carbon' })).getAllByRole('menuitemcheckbox').map(item => item.textContent)).toEqual(['Low', 'High'])
  await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Low' }))
  await userEvent.type(await screen.findByRole('textbox', { name: 'O que você quer fazer?' }), 'Crie a página de preços')
  await userEvent.click(screen.getByRole('button', { name: 'Iniciar conversa' }))
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith('casa', 'nova'))
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ id: 'casa' }), 'start', { project: 'p2', agent: 'antigravity', text: 'Crie a página de preços', model: 'carbon', effort: 'low' }, { patience: 120_000 })
})

it('a pasta raiz vem marcada na lista, explica para que serve e envia o pedido como qualquer projeto', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({ session: session({ id: 'nova' }) } as never)
  const onStarted = vi.fn()
  mount(<StartComposer onStarted={onStarted} />, '/', queries => { queries.setQueryData(keys.inventory('casa'), { ...inventory, projects: [...inventory.projects, { id: 'dev-root', name: 'dev (raiz)', root: true }], agents: [{ id: 'claude', name: 'Claude Code', models: [{ id: 'default', label: 'Padrão' }], efforts: [] }] }) })
  await userEvent.click(screen.getByRole('combobox', { name: 'Projeto' }))
  await userEvent.click(screen.getByRole('option', { name: 'Loja' }))
  expect(screen.queryByText(/^Pasta raiz:/)).toBeNull()
  await userEvent.click(screen.getByRole('combobox', { name: 'Projeto' }))
  const root = screen.getByRole('option', { name: /dev \(raiz\)/ })
  expect(within(root).getByText('Raiz')).toBeVisible()
  expect(within(screen.getByRole('option', { name: 'Loja' })).queryByText('Raiz')).toBeNull()
  await userEvent.click(root)
  expect(screen.getByText(/^Pasta raiz: guarda outros projetos\./)).toBeVisible()
  await userEvent.type(await screen.findByRole('textbox', { name: 'O que você quer fazer?' }), 'Crie um projeto novo chamado agenda')
  await userEvent.click(screen.getByRole('button', { name: 'Iniciar conversa' }))
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith('casa', 'nova'))
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ id: 'casa' }), 'start', expect.objectContaining({ project: 'dev-root', text: 'Crie um projeto novo chamado agenda' }), { patience: 120_000 })
})
