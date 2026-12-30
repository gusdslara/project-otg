import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { ProgressBar, ProgressRing, WorkLine } from './Progress'

const progress = { percent: 45.2, done: 3, total: 7, label: 'Rodando os testes' }

it('barra: role progressbar com o valor, o texto e a tarefa atual à vista', () => {
  render(<ProgressBar progress={progress} label="Progresso do card 5" tone="ok" />)
  const bar = screen.getByRole('progressbar', { name: 'Progresso do card 5' })
  expect(bar).toHaveAttribute('aria-valuenow', '45')
  expect(bar).toHaveAttribute('aria-valuemin', '0')
  expect(bar).toHaveAttribute('aria-valuemax', '100')
  // Só o número: "3 de 7" solto ao lado dele pareceria ser a conta do percentual.
  expect(bar).toHaveAttribute('aria-valuetext', '45% · Rodando os testes')
  expect(bar.dataset.tone).toBe('ok')
  expect((bar.firstElementChild as HTMLElement).style.width).toBe('45%')
  expect(screen.getByText('45%')).toBeVisible()
  expect(screen.queryByText(/3 de 7/)).toBeNull()
  expect(screen.getByText('Rodando os testes')).toBeVisible()
})
it('barra com o texto ao lado dito por quem chama: o percentual do card e as tarefas em palavras', () => {
  render(<ProgressBar progress={{ percent: 22, done: 1, total: 3, label: '' }} label="Progresso da conversa" text="22% do card · 1 de 3 tarefas" />)
  expect(screen.getByRole('progressbar', { name: 'Progresso da conversa' })).toHaveAttribute('aria-valuetext', '22% do card · 1 de 3 tarefas')
  expect(screen.getByText('22% do card · 1 de 3 tarefas')).toBeVisible()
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

it('a linha de andamento tem o spinner enquanto a IA trabalha, o feito e o total, e o total cresce quando a lista cresce', () => {
  const { rerender, container } = render(<WorkLine working progress={{ percent: 50, done: 2, total: 4, label: '' }} label="Progresso de Corrigir o relay" />)
  const line = container.querySelector('[data-workline]')!
  expect(line.querySelector('svg.animate-spin.text-busy')).not.toBeNull()
  expect(line.querySelector('[data-count]')).toHaveTextContent('2/4')
  expect(screen.getByRole('progressbar', { name: 'Progresso de Corrigir o relay' })).toHaveAttribute('aria-valuenow', '50')
  // Apareceram dois bugs: o total sobe e a barra recua.
  rerender(<WorkLine working progress={{ percent: 33, done: 2, total: 6, label: '' }} label="Progresso de Corrigir o relay" />)
  expect(line.querySelector('[data-count]')).toHaveTextContent('2/6')
  expect(line.querySelector('[data-percent]')).toHaveTextContent('33%')
  // Sem lista ainda: nenhum número inventado. Parada: sem spinner.
  rerender(<WorkLine working={false} progress={{ percent: null, done: 0, total: 0, label: '' }} />)
  expect(line.querySelector('svg')).toBeNull()
  expect(line.querySelector('[data-count], [data-percent]')).toBeNull()
})
