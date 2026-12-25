import { screen, waitFor } from '@testing-library/react'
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
  mount(<StartComposer onStarted={onStarted} />, '/', queries => { queries.setQueryData(keys.inventory('casa'), inventory) })
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Projeto' }), 'Relay')
  await userEvent.click(screen.getByRole('button', { name: /^Agente: / }))
  await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: /^Antigravity/ }))
  await userEvent.click(await screen.findByRole('button', { name: /^Modelo: / }))
  await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Carbon' }))
  await userEvent.click(await screen.findByRole('button', { name: /^Modelo: Carbon/ }))
  await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Low' }))
  await userEvent.type(await screen.findByRole('textbox', { name: 'O que vamos construir agora?' }), 'Crie a página de preços')
  await userEvent.click(screen.getByRole('button', { name: 'Iniciar conversa' }))
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith('casa', 'nova'))
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ id: 'casa' }), 'start', { project: 'p2', agent: 'antigravity', text: 'Crie a página de preços', model: 'carbon', effort: 'low' })
})
