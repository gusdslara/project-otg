import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { ProgressBar, ProgressRing } from './Progress'

const progress = { percent: 45.2, done: 3, total: 7, label: 'Rodando os testes' }

it('barra: role progressbar com o valor, o texto e a tarefa atual à vista', () => {
  render(<ProgressBar progress={progress} label="Progresso do card 5" tone="ok" />)
  const bar = screen.getByRole('progressbar', { name: 'Progresso do card 5' })
  expect(bar).toHaveAttribute('aria-valuenow', '45')
  expect(bar).toHaveAttribute('aria-valuemin', '0')
  expect(bar).toHaveAttribute('aria-valuemax', '100')
  expect(bar).toHaveAttribute('aria-valuetext', '45% · 3 de 7 · Rodando os testes')
  expect(bar.dataset.tone).toBe('ok')
  expect((bar.firstElementChild as HTMLElement).style.width).toBe('45%')
  expect(screen.getByText('45% · 3 de 7')).toBeVisible()
  expect(screen.getByText('Rodando os testes')).toBeVisible()
})
it('sem percentual não inventa número: fica em espera, sem aria-valuenow', () => {
  render(<><ProgressBar progress={{ percent: null, done: 0, total: 0, label: '' }} /><ProgressRing progress={null} label="Anel" /></>)
  for (const bar of screen.getAllByRole('progressbar')) {
    expect(bar).not.toHaveAttribute('aria-valuenow')
    expect(bar).toHaveAttribute('aria-valuetext', 'Sem estimativa ainda')
    expect(bar.textContent).toBe('')
  }
})
it('sem percentual e sem ninguém trabalhando (waiting false), a barra e o anel ficam vazios e parados', () => {
  const { container, rerender } = render(<><ProgressBar progress={null} bare /><ProgressRing progress={null} /></>)
  expect(container.querySelector('.animate-sweep')).not.toBeNull()
  expect(container.querySelector('svg')).toHaveClass('animate-spin')
  rerender(<><ProgressBar progress={null} bare waiting={false} /><ProgressRing progress={null} waiting={false} /></>)
  expect(container.querySelector('.animate-sweep')).toBeNull()
  expect(container.querySelector('svg')).not.toHaveClass('animate-spin')
  expect(container.querySelectorAll('circle')).toHaveLength(1)
  for (const bar of screen.getAllByRole('progressbar')) expect(bar).toHaveAttribute('aria-valuetext', 'Sem estimativa ainda')
})
it('barra sozinha para o tile, sem textos em volta', () => {
  const { container } = render(<ProgressBar progress={progress} bare className="w-full" />)
  expect(container.firstElementChild).toBe(screen.getByRole('progressbar'))
  expect(container.textContent).toBe('')
})
it('anel: role progressbar, número no centro e arco proporcional', () => {
  render(<><ProgressRing progress={{ ...progress, percent: 100 }} label="Cheio" /><ProgressRing progress={{ ...progress, percent: 0 }} label="Vazio" /></>)
  const [full, empty] = [screen.getByRole('progressbar', { name: 'Cheio' }), screen.getByRole('progressbar', { name: 'Vazio' })]
  expect(full).toHaveAttribute('aria-valuenow', '100')
  expect(full).toHaveTextContent('100')
  const offset = (node: HTMLElement) => Number(node.querySelectorAll('circle')[1]!.getAttribute('stroke-dashoffset'))
  expect(offset(full)).toBeCloseTo(0)
  expect(offset(empty)).toBeCloseTo(2 * Math.PI * 15.5)
})
