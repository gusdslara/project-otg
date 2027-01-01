import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as api from '@/lib/api'
import { keys } from '@/live/live'
import { enter, inventory, leave, online, pc, touchScreen } from '@/test/app'
import { mount } from '@/test/render'
import { StartComposer } from './StartComposer'

beforeEach(() => { touchScreen(); enter(pc()); online() })
afterEach(() => { leave(); vi.unstubAllGlobals() })

it('começa a conversa no projeto, com o agente, o modelo e o esforço escolhidos', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({ session: { id: 'nova' } } as never)
  const onStarted = vi.fn()
  mount(<StartComposer onStarted={onStarted} />, '/', queries => { queries.setQueryData(keys.inventory('casa'), inventory({ agents: [{ id: 'antigravity', name: 'Antigravity', models: [{ id: 'default', label: 'Padrão' }, { id: 'neon', label: 'Neon' }, { id: 'carbon', label: 'Carbon', efforts: ['low', 'high'] }], efforts: ['low', 'medium', 'high'] }], projects: [{ id: 'p1', name: 'Loja' }, { id: 'p2', name: 'Relay' }] })) })
  await userEvent.click(screen.getByRole('combobox', { name: 'Projeto' }))
  await userEvent.click(screen.getByRole('option', { name: 'Relay' }))
  await userEvent.click(screen.getByRole('button', { name: /^Agente: Claude Code\. Modelo: / }))
  await userEvent.click(await screen.findByRole('tab', { name: 'Antigravity' }))
  await userEvent.click(await screen.findByRole('radio', { name: /^Carbon/ }))
  await userEvent.click(await screen.findByRole('radio', { name: 'Low' }))
  // No celular é uma folha de baixo, com o próprio botão para voltar.
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Agente, modelo e esforço' })).getByRole('button', { name: 'Usar esta escolha' }))
  await userEvent.type(screen.getByRole('textbox', { name: 'O que você quer fazer?' }), 'Corrija o frete')
  await userEvent.click(screen.getByRole('button', { name: 'Iniciar conversa' }))
  expect(request).toHaveBeenCalledWith(pc(), 'start', { project: 'p2', agent: 'antigravity', text: 'Corrija o frete', model: 'carbon', effort: 'low' }, { patience: 120_000 })
  expect(onStarted).toHaveBeenCalledWith('casa', 'nova')
})