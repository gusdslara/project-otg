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
it('abre no lugar a conta por modelo e por pedido', async () => {
  const tokens = { input: 10, cacheRead: 1000, cacheWrite: 200, output: 50, calls: 1 }, none = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, calls: 0 }, opus = { model: 'claude-opus-5-6', label: null }
  const request = vi.spyOn(api, 'request').mockResolvedValue({ usage: {}, used: null, turnsTotal: 1, models: [{ ...opus, tokens }], turns: [{ at: Date.now(), models: [{ ...opus, effort: 'high' }], tokens, helpers: none }] } as never)
  mount(<UsageMeter model="Opus 5.6" usage={{ contextTokens: 420_000, contextWindow: 1_000_000 }} device={{ id: 'casa', name: 'Casa', prefix: '', token: 't' }} session="s1" />)
  expect(screen.getByRole('button')).toHaveTextContent('42%')
  expect(request).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button'))
  expect(await screen.findByText('Por pedido (1)')).toBeVisible()
  expect(screen.getAllByText('entrada 1,2 mil, saída 50').length).toBe(2)
  expect(request.mock.calls[0]![1]).toBe('sessions/s1?usage=1')
})
