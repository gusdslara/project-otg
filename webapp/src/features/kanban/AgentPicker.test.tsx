import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { access } from '@/features/auth/access'
import type { AgentPick, Inventory } from '@/lib/types'
import { keys } from '@/live/live'
import { mount } from '@/test/render'
import { AgentPicker, pickBody } from './AgentPicker'

const LEVELS = ['low', 'high'], able = { ready: true, modes: [], attachments: [], questions: true, plan: true, cards: { coder: true, reviewer: true } }
const agents = [
  { id: 'claude', name: 'Claude Code', available: true, efforts: LEVELS, capabilities: able, models: [{ id: 'default', label: 'Padrão', resolved: 'claude-opus-5-6', efforts: LEVELS }, { id: 'claude-opus-5-5', label: 'Opus 5.5', efforts: LEVELS }] },
  { id: 'antigravity', name: 'Antigravity', available: true, efforts: LEVELS, capabilities: able, models: [{ id: 'default', label: 'Padrão' }, { id: 'gemini-4-neon', label: 'Gemini Neon', efforts: LEVELS }] },
]
beforeEach(() => { access.set(current => ({ ...current, devices: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }] })) })
afterEach(() => { access.set(current => ({ ...current, devices: [] })) })
function open(value: AgentPick, known = true) {
  const onChange = vi.fn()
  mount(<AgentPicker label="Quem revisa" role="reviewer" value={value} onChange={onChange} host="casa" />, '/', queries => {
    if (known) queries.setQueryData<Inventory>(keys.inventory('casa'), { machine: { id: 'casa', name: 'Casa' }, agents, projects: [], pending: [], sessions: [] })
  })
  return { onChange, button: screen.getByRole('button', { name: /Modelo: / }) }
}

it('mostra o que está salvo, que é o que o motor usa: sem esforço, é o do agente', async () => {
  const { button, onChange } = open({ agent: 'claude', model: 'claude-opus-5-5', effort: null })
  expect(button).toHaveAccessibleName('Agente: Claude Code. Modelo: Opus 5.5, esforço do agente')
  expect(button).toHaveTextContent('Claude · Opus 5.5 · esforço do agente')
  await userEvent.click(button)
  const efforts = within(screen.getByRole('radiogroup', { name: 'Esforço de Opus 5.5' }))
  expect(efforts.getByRole('radio', { name: 'Do agente' })).toBeChecked()
  await userEvent.click(efforts.getByRole('radio', { name: 'Low' }))
  expect(pickBody(onChange.mock.lastCall![0] as AgentPick)).toEqual({ agent: 'claude', model: 'claude-opus-5-5', effort: 'low' })
})
it('modelo salvo que saiu da lista aparece pelo nome, com o aviso', async () => {
  const { button } = open({ agent: 'antigravity', model: 'neon', effort: 'high' })
  expect(button).toHaveAccessibleName('Agente: Antigravity. Modelo: Neon, esforço High')
  expect(screen.getByText('Neon não está na lista do agente. Vale o que está salvo.')).toBeVisible()
  await userEvent.click(button)
  expect(screen.getAllByRole('radio')[0]).toHaveTextContent(/Neon.*não está na lista do agente/)
})
it('com a lista ainda por chegar, o salvo não vira o padrão', () => {
  expect(open({ agent: 'claude', model: 'claude-haiku-5-5', effort: 'high' }, false).button).toHaveAccessibleName('Agente: Claude Code. Modelo: Haiku 5.5, esforço High')
  expect(screen.queryByText(/não está na lista/)).toBeNull()
})
