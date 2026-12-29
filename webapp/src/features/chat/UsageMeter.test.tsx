import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import * as api from '@/lib/api'
import { mount } from '@/test/render'
import { UsageMeter } from './UsageMeter'

it('custo que o agente não informa (null) aparece como não informado, nunca como zero', () => {
  render(<UsageMeter model="Neon" usage={{ inputTokens: 1200, outputTokens: 300, costUsd: null }} />)
  const button = screen.getByRole('button')
  expect(button).toHaveAccessibleName('Uso: Contexto Não informado, Entrada 1,2 mil tokens, Lido do cache Não informado, Saída 300 tokens, Custo da conversa Não informado')
  expect(button).toHaveTextContent('Uso')
  expect(button).not.toHaveTextContent('US$')
})
it('custo informado aparece em dólar, inclusive zero de verdade; o que falta é dito, linha por linha', () => {
  const { unmount } = render(<UsageMeter model="Opus" usage={{ costUsd: 0 }} />)
  expect(screen.getByRole('button')).toHaveAccessibleName('Uso: Contexto Não informado, Entrada Não informado, Lido do cache Não informado, Saída Não informado, Custo da conversa US$ 0,00')
  unmount()
  render(<UsageMeter model="Opus" />)
  expect(screen.getByRole('button').getAttribute('aria-label')).not.toMatch(/\d/)
})
const device = { id: 'casa', name: 'Casa', prefix: '', token: 't' }
const context = { known: true, total: 100_000, window: 1_000_000, auto: 967_000, chosen: null, can: { now: true, keep: true, off: true, at: { min: 67_000, max: 967_000 } },
  parts: [{ id: 'messages', tokens: 90_000, items: [{ name: 'user', tokens: 10_000 }, { name: 'results', tokens: 60_000 }] }, { id: 'system', tokens: 10_000 }] }
it('abre no lugar a conta por modelo e por pedido; numa máquina antiga, sem o contexto, só ela', async () => {
  const tokens = { input: 10, cacheRead: 1000, cacheWrite: 200, output: 50, calls: 1 }, none = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, calls: 0 }, opus = { model: 'claude-opus-5-6', label: null }
  const request = vi.spyOn(api, 'request').mockResolvedValue({ usage: {}, used: null, turnsTotal: 1, models: [{ ...opus, tokens }], turns: [{ at: Date.now(), models: [{ ...opus, effort: 'high' }], tokens, helpers: none }] } as never)
  mount(<UsageMeter model="Opus 5.6" usage={{ contextTokens: 420_000, contextWindow: 1_000_000 }} device={device} session="s1" write />)
  expect(screen.getByRole('button')).toHaveTextContent('42%')
  expect(request).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button'))
  await userEvent.click(screen.getByText('Uso e custo'))
  expect(await screen.findByText('Por pedido (1)')).toBeVisible()
  expect(screen.getAllByText('entrada 1,2 mil, saída 50').length).toBe(2)
  expect(request.mock.calls.map(call => call[1])).toContain('sessions/s1?usage=1')
  expect(screen.queryByRole('button', { name: 'Compactar agora' })).toBeNull()
})
it('o que sobra da conversa é do agente; quem só lê não compacta', async () => {
  vi.spyOn(api, 'request').mockResolvedValue(context as never)
  mount(<UsageMeter model="Opus 5.6" usage={{ contextTokens: 100_000, contextWindow: 1_000_000 }} device={device} session="s1" />)
  await userEvent.click(screen.getByRole('button'))
  await userEvent.click(await screen.findByText('Conversa'))
  expect(screen.getByText('Avisos do agente e anexos').parentElement).toHaveTextContent('20 mil')
  expect(screen.getByText('Livre').parentElement).toHaveTextContent('900 mil90%')
  expect(screen.queryByRole('button', { name: 'Compactar agora' })).toBeNull()
  expect(screen.queryByRole('radio')).toBeNull()
})
it('compacta com o que guardar, e enquanto compacta ou espera na fila não pede de novo', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue(context as never)
  const { unmount } = mount(<UsageMeter model="Opus 5.6" usage={{ contextTokens: 100_000, contextWindow: 1_000_000 }} device={device} session="s1" write />)
  await userEvent.click(screen.getByRole('button'))
  await userEvent.type(await screen.findByLabelText(/^O que não pode ser esquecido/), ' o prazo ')
  await userEvent.click(screen.getByRole('button', { name: 'Compactar agora' }))
  expect(request).toHaveBeenCalledWith(device, 'session', { session: 's1', action: 'compact', keep: 'o prazo' })
  await userEvent.click(screen.getByRole('radio', { name: 'Nunca' }))
  expect(request).toHaveBeenCalledWith(device, 'session', { session: 's1', action: 'compact-at', at: 'off' })
  unmount()
  mount(<UsageMeter model="Opus 5.6" usage={{ contextTokens: 100_000, contextWindow: 1_000_000 }} device={device} session="s1" write compacting="queued" />)
  await userEvent.click(screen.getByRole('button'))
  expect(await screen.findByRole('button', { name: 'Na fila para compactar' })).toBeDisabled()
})
