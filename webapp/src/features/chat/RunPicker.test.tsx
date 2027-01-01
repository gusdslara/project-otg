import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as api from '@/lib/api'
import type { Inventory } from '@/lib/types'
import { keys } from '@/live/live'
import { StartComposer } from '@/features/sessions/StartComposer'
import { enter, inventory, leave, online, pc } from '@/test/app'
import { mount } from '@/test/render'

beforeEach(() => { localStorage.clear(); enter(pc()); online() })
afterEach(() => { leave() })

const ready = { ready: true, reason: null, modes: ['default'], attachments: [], questions: true, plan: true, cards: { coder: true, reviewer: true, reason: null } }
const agy = (change: object = {}) => ({ id: 'antigravity', name: 'Antigravity', available: true, capabilities: ready, efforts: ['low', 'high'], modelsReason: null, listing: { from: 'agent', asking: false, at: 1, error: null },
  models: [{ id: 'default', label: 'Padrão' }, { id: 'neon', label: 'Neon', efforts: ['low', 'high'] }, { id: 'carbon', label: 'Carbon', efforts: ['low', 'high'] }], ...change })
const data = (agent: object): Inventory => inventory({ protocol: 3, projects: [{ id: 'p1', name: 'Loja' }], agents: [agent] } as Partial<Inventory>)
const open = (agent: object = agy()) => mount(<StartComposer agent="antigravity" onStarted={vi.fn()} />, '/', queries => { queries.setQueryData(keys.inventory('casa'), data(agent)) })
const button = () => screen.getByRole('button', { name: /^Agente: / })

it('a próxima abertura vem com o último modelo e esforço do agente, e não sem nada escolhido', async () => {
  const first = open()
  await userEvent.click(button())
  await userEvent.click(screen.getByRole('radio', { name: /^Carbon/ }))
  await userEvent.click(screen.getByRole('radio', { name: 'Low' }))
  first.unmount()
  open()
  expect(button()).toHaveAccessibleName('Agente: Antigravity. Modelo: Carbon, esforço Low')
})
it('com a lista do agente ainda por chegar, o lembrado fica, e a tela diz que a máquina está perguntando', async () => {
  localStorage.setItem('otg-model/antigravity', 'carbon'); localStorage.setItem('otg-effort/antigravity', 'low')
  const { queries } = open(agy({ models: [{ id: 'default', label: 'Padrão' }], modelsReason: 'Perguntando', listing: { from: 'known', asking: true, at: null, error: null } }))
  expect(button()).toHaveAccessibleName('Agente: Antigravity. Modelo: Carbon, esforço Low')
  await userEvent.click(button())
  expect(screen.getByText('Perguntando ao Antigravity quais modelos ele tem…')).toBeVisible()
  expect(screen.getAllByRole('radio', { name: /Gemini/ }).length).toBeGreaterThan(0)
  queries.setQueryData(keys.inventory('casa'), data(agy()))
  await waitFor(() => expect(screen.queryByText(/^Perguntando/)).toBeNull())
  expect(screen.getByRole('radio', { name: /^Carbon/ })).toBeChecked()
})
it('o modelo lembrado que saiu da lista cai no padrão, e a tela diz qual era e com qual vai', () => {
  localStorage.setItem('otg-model/antigravity', 'helium')
  open()
  expect(screen.getByText('Helium não está mais na lista do Antigravity. Esta conversa vai com Padrão.')).toBeVisible()
})
it('a lista que não veio mostra o motivo, e Tentar de novo pergunta ao agente', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({ agent: 'antigravity', listing: {} } as never)
  open(agy({ models: [{ id: 'default', label: 'Padrão' }], modelsReason: 'x', listing: { from: 'known', asking: false, at: null, error: 'O agente demorou demais para responder.' } }))
  await userEvent.click(button())
  const panel = within(screen.getByRole('dialog', { name: 'Agente, modelo e esforço' }))
  expect(panel.getByRole('status')).toHaveTextContent('Antigravity ainda não disse quais modelos tem nesta máquina. Estes são os que o OTG conhece.O agente demorou demais para responder.')
  await userEvent.click(panel.getByRole('button', { name: 'Tentar de novo' }))
  expect(request).toHaveBeenCalledWith(pc(), 'agents', { action: 'models', agent: 'antigravity' }, { patience: 40_000 })
})
it('uma máquina antiga que só manda o Padrão também mostra os modelos conhecidos', async () => {
  open({ id: 'antigravity', name: 'Antigravity', available: true, models: [{ id: 'default', label: 'Padrão' }], efforts: ['low', 'high'] })
  await userEvent.click(button())
  expect(screen.getAllByRole('radio', { name: /Gemini/ }).length).toBeGreaterThan(0)
  expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeVisible()
})
