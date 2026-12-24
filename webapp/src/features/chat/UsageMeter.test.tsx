import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { UsageMeter } from './UsageMeter'

it('custo que o agente não informa (null) aparece como não informado, nunca como zero', () => {
  render(<UsageMeter model="Neon" usage={{ inputTokens: 1200, outputTokens: 300, costUsd: null }} />)
  const button = screen.getByRole('button')
  expect(button).toHaveAccessibleName('Uso: Entrada 1,2 mil tokens, Saída 300 tokens, Custo da conversa Não informado')
  expect(button).toHaveTextContent('Uso')
  expect(button).not.toHaveTextContent('US$')
})
it('custo informado aparece em dólar, inclusive zero de verdade; sem o campo, a linha nem aparece', () => {
  const { unmount } = render(<UsageMeter model="Opus" usage={{ costUsd: 0 }} />)
  expect(screen.getByRole('button')).toHaveAccessibleName('Uso: Custo da conversa US$ 0,00')
  unmount()
  render(<UsageMeter model="Opus" usage={{ outputTokens: 300 }} />)
  expect(screen.getByRole('button')).toHaveAccessibleName('Uso: Saída 300 tokens')
})
