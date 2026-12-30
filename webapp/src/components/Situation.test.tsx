import { render, screen } from '@testing-library/react'
import { CircleStop, OctagonAlert } from 'lucide-react'
import { expect, it } from 'vitest'
import table from '../../../shared/situations.json'
import { SituationChip, SituationIcon } from './Situation'

it('todo estado da tabela aparece com ícone, texto e o tom da tabela', () => {
  for (const [id, row] of Object.entries(table.situations)) {
    const { unmount } = render(<SituationChip value={id} />)
    const chip = screen.getByText(row.label).parentElement!
    expect(chip.dataset.tone, id).toBe(row.tone)
    expect(chip.querySelector('svg'), id + ' sem ícone').not.toBeNull()
    expect(chip.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true')
    unmount()
  }
})
it('interrompida e impedida têm ícone próprio, diferente de concluída', () => {
  const classOf = (element: Element) => [...element.classList].find(name => name.startsWith('lucide-') && name !== 'lucide-icon')
  const { container: interrupted } = render(<SituationIcon value="interrupted" />)
  const { container: blocked } = render(<SituationIcon value="blocked" />)
  const { container: done } = render(<SituationIcon value="done" />)
  const { container: wanted } = render(<><CircleStop /><OctagonAlert /></>)
  expect(classOf(interrupted.querySelector('svg')!)).toBe(classOf(wanted.querySelectorAll('svg')[0]!))
  expect(classOf(blocked.querySelector('svg')!)).toBe(classOf(wanted.querySelectorAll('svg')[1]!))
  expect(new Set([interrupted, blocked, done].map(node => classOf(node.querySelector('svg')!))).size).toBe(3)
})
it('o ícone solto tem nome acessível; só "trabalhando" gira', () => {
  render(<><SituationIcon value="permission" /><SituationIcon value="working" /></>)
  expect(screen.getByRole('img', { name: 'Pede permissão' })).not.toHaveClass('animate-spin')
  expect(screen.getByRole('img', { name: 'Em andamento' })).toHaveClass('animate-spin')
})
it('rótulo curto, motivo na dica e valor desconhecido como parada', () => {
  render(<><SituationChip value="permission" short detail="Permissão: bun run migrate" /><SituationChip value="valor-do-futuro" /></>)
  expect(screen.getByText('Permissão').parentElement).toHaveAttribute('title', 'Permissão: bun run migrate')
  expect(screen.getByText('Parada').parentElement!.dataset.situation).toBe('idle')
})
