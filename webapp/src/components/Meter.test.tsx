import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { AlertLimits, Metrics } from '@/lib/contract'
import { setLanguage } from '@/lib/i18n'
import { Meter } from './Meter'

const GB = 1024 ** 3
const limits: AlertLimits = { load: [1, 2], ram: [80, 92], swap: [50, 80], disk: [80, 90] }
const ram = (used: number): Partial<Metrics> => ({ ram: { value: { used: used * GB, total: 10 * GB } } } as unknown as Partial<Metrics>)
const tone = () => screen.getByRole('button').dataset.tone
afterEach(() => setLanguage('pt-BR', false))

it('a cor sai dos limites que a máquina manda, não de um número da tela', () => {
  const { rerender } = render(<Meter kind="ram" metrics={ram(8.5)} limits={limits} />)
  expect(tone()).toBe('warn')
  expect(screen.getByRole('button', { name: 'RAM: 8,5 de 10 GB, 85%, atenção' })).toBeVisible()
  rerender(<Meter kind="ram" metrics={ram(8.5)} limits={{ ...limits, ram: [90, 95] }} />)
  expect(tone()).toBe('muted')
  rerender(<Meter kind="ram" metrics={ram(8.5)} limits={{ ...limits, ram: [50, 60] }} />)
  expect(tone()).toBe('danger')
  rerender(<Meter kind="ram" metrics={ram(9.9)} />)
  expect(tone()).toBe('muted')
})
it('o que a máquina não informa aparece como "–", nunca como zero', () => {
  render(<Meter kind="ram" metrics={{ ram: { unknown: 'Sem permissão.' } } as unknown as Partial<Metrics>} limits={limits} />)
  expect(screen.getByRole('button')).toHaveTextContent('–')
  expect(screen.getByRole('button', { name: 'RAM: não informado' })).toBeVisible()
})
it('no cartão do Painel, embaixo da porcentagem vem a quantidade: quantos núcleos e quantos GB', () => {
  const metrics = { ...ram(8.5), cpu: { value: 24 }, load: { value: { one: 3.3, five: 3, fifteen: 3, cores: 12 } } } as unknown as Partial<Metrics>
  const shows = (kind: 'load' | 'cpu' | 'ram') => { const { container, unmount } = render(<Meter compact kind={kind} metrics={metrics} limits={limits} />); const text = [container.querySelector('strong')?.textContent, container.querySelector('[data-amount]')?.textContent]; unmount(); return text }
  expect([shows('load'), shows('cpu'), shows('ram')]).toEqual([['3,3', 'de 12 núcleos'], ['24%', 'de 12 núcleos'], ['85%', '8,5 de 10 GB']])
  render(<Meter compact kind="cpu" metrics={{ cpu: { value: 24 } } as unknown as Partial<Metrics>} />)
  expect(screen.getByRole('button', { name: 'CPU: 24%' })).toBeVisible()
})
it('sem swap a trilha fica vazia; o que não se sabe não tem trilha, que pareceria zero', () => {
  for (const compact of [true, false]) {
    const { container, unmount } = render(<><Meter compact={compact} kind="swap" metrics={{ swap: { value: { used: 0, total: 0 } } } as unknown as Partial<Metrics>} /><Meter compact={compact} kind="ram" metrics={{}} /></>)
    expect(container.querySelector('[data-measure=swap] .bg-tone')).toHaveStyle({ width: '0%' })
    expect(container.querySelector('[data-measure=ram] .bg-tone')).toBeNull()
    unmount()
  }
})
it('com mais de um disco, o nome falado diz quantos há além do mais cheio', () => {
  const disk = (mount: string, used: number) => ({ mount, used: used * GB, total: 100 * GB })
  render(<Meter compact kind="disk" metrics={{ disks: { value: [disk('/', 20), disk('/dados', 60)] } } as unknown as Partial<Metrics>} />)
  expect(screen.getByRole('button', { name: 'Disco: 60 de 100 GB +1, 60%' })).toBeVisible()
})
it('os números seguem o idioma', async () => {
  await setLanguage('en', false)
  render(<Meter kind="ram" metrics={ram(8.5)} limits={limits} />)
  expect(screen.getByRole('button', { name: 'RAM: 8.5 of 10 GB, 85%, attention' })).toBeVisible()
})
it('nenhuma tela compara uma medida com um número escrito nela', () => {
  const root = join(import.meta.dirname, '..')
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(name => /\.tsx?$/.test(name) && !name.includes('.test.'))
  const found = files.flatMap(name => readFileSync(join(root, name), 'utf8').split('\n').flatMap((line, index) => /\b(ram|swap|disk|disco|load|cpu)\w*\s*(>=?|<=?)\s*0?\.?\d{2,}/i.test(line) ? [name + ':' + (index + 1)] : []))
  expect(found).toEqual([])
})
