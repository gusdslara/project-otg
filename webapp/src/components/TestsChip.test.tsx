import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { setLanguage } from '@/lib/i18n'
import type { TestReport } from '@/lib/types'
import { TestsChip } from './TestsChip'

const report = (change: Partial<TestReport>): TestReport => ({ state: 'passed', total: 128, passed: 128, failed: 0, skipped: 0, failures: [], summary: '128 testes passaram em 41 s', command: 'bun test', startedAt: 1, at: 2, durationMs: 41_000, source: 'engine', ...change })

it('rodando, passou e falhou têm texto à vista, ícone e tom próprios', () => {
  render(<><TestsChip tests={report({ state: 'running', total: null, passed: null, failed: null })} /><TestsChip tests={report({})} /><TestsChip tests={report({ state: 'failed', total: 131, passed: 127, failed: 4 })} /></>)
  const chip = (text: string) => screen.getByText(text, { exact: false }).closest('[data-tests]') as HTMLElement
  expect(chip('Testes rodando').dataset.tone).toBe('busy')
  expect(chip('Testes rodando').querySelector('svg')).toHaveClass('animate-spin')
  expect(chip('128 passaram').dataset.tone).toBe('ok')
  expect(chip('4 de 131 falharam').dataset.tone).toBe('danger')
  expect(chip('4 de 131 falharam').querySelector('svg')).not.toHaveClass('animate-spin')
  expect(chip('4 de 131 falharam')).toHaveTextContent('Testes falharam: 4 de 131 falharam')
})
it('com detalhes mostra as falhas, o resumo, o comando e de onde veio o resultado', () => {
  render(<TestsChip details tests={report({ state: 'failed', total: 131, passed: 127, failed: 4, skipped: 2, failures: ['relay reconecta (timeout)', 'fila mantém a ordem'], summary: '4 de 131 falharam: relay reconecta (timeout)', source: 'agent' })} />)
  expect(screen.getByRole('list', { name: 'Testes que falharam' })).toHaveTextContent('relay reconecta (timeout)fila mantém a ordem')
  expect(screen.getByText('4 de 131 falharam: relay reconecta (timeout)')).toBeVisible()
  expect(screen.getByText('Visto na conversa · 41 s · 2 pulados')).toBeVisible()
  expect(screen.getByText('bun test')).toBeVisible()
})
it('resultado que ficou da tentativa anterior aparece apagado e dito como tal, nunca como o de agora', () => {
  const old = report({ state: 'failed', total: 131, passed: 127, failed: 4, previous: true })
  const { unmount } = render(<><TestsChip tests={old} /><TestsChip tests={old} short /></>)
  const [full, short] = [...document.querySelectorAll<HTMLElement>('[data-tests]')]
  expect(full).toHaveTextContent('4 de 131 falharam')
  expect(full!.dataset.tone).toBe('muted')
  expect(full).toHaveAttribute('data-previous')
  // O aviso fica à vista logo abaixo do selo, fora dele: o selo continua cabendo no card estreito do quadro.
  expect(full!.parentElement).toHaveTextContent('4 de 131 falharamda tentativa anterior')
  expect(full).not.toHaveTextContent('tentativa anterior')
  expect(short).toHaveTextContent('4 falharam')
  expect(short!.parentElement).toHaveTextContent('4 falharamda tentativa anterior')
  unmount()
  const detailed = render(<TestsChip details tests={old} />)
  expect(screen.getByText('Da tentativa anterior · Rodado pelo motor · 41 s')).toBeVisible()
  detailed.unmount()
  render(<TestsChip tests={report({ state: 'failed', total: 131, passed: 127, failed: 4, previous: false })} />)
  expect(document.querySelector('[data-tests]')).not.toHaveAttribute('data-previous')
  expect(document.querySelector<HTMLElement>('[data-tests]')!.dataset.tone).toBe('danger')
})
it('relay antigo manda só estado e resumo: mostra o rótulo; sem testes não desenha nada', () => {
  const { container } = render(<><TestsChip tests={{ state: 'passed', summary: '64 testes passaram' }} /><TestsChip tests={null} /><TestsChip tests={undefined} /></>)
  expect(screen.getByText('Testes passaram')).toBeVisible()
  expect(container.querySelectorAll('[data-tests]')).toHaveLength(1)
})
it('em inglês, o resumo que o servidor escreveu aparece em inglês', async () => {
  await setLanguage('en', false)
  try {
    render(<TestsChip details tests={report({ state: 'failed', total: 131, passed: 127, failed: 4, summary: '4 de 131 testes falharam.' })} />)
    expect(screen.getByText('4 of 131 tests failed.')).toBeVisible()
  } finally { await setLanguage('pt-BR', false) }
})
