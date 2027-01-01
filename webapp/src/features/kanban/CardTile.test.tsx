import { cleanup, screen, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { Card, TestReport } from '@/lib/types'
import { card } from '@/test/helpers'
import { mount } from '@/test/render'
import { CardTile } from './CardTile'

const tests = (change: Partial<TestReport>): TestReport => ({ state: 'failed', total: 131, passed: 127, failed: 4, skipped: 0, failures: [], summary: '', command: 'bun test', startedAt: 1, at: 2, durationMs: 1000, source: 'engine', ...change })
const tile = (change: Partial<Card>) => { mount(<CardTile card={card({ number: 12, title: 'Fila editável', column: 'coding', stage: 'coding', ...change })} onOpen={() => {}} onMove={() => {}} />); return screen.getByRole('article', { name: '#12 Fila editável' }) }

it('mostra num relance: estado, número, projeto, progresso, tarefa atual, testes e agente', () => {
  const article = tile({ situation: 'working', situationText: 'Executando bun test', now: 'Executando bun test', progress: { percent: 60, done: 2, total: 4, label: 'Rodando os testes' }, tests: tests({}), coder: { agent: 'antigravity' } })
  expect(article.querySelector('[data-situation]')).toHaveAttribute('data-situation', 'working')
  expect(article).toHaveTextContent('Em andamento')
  expect(article).toHaveTextContent('#12')
  expect(article).toHaveTextContent('OTG')
  expect(within(article).getByRole('progressbar', { name: 'Progresso do card 12' })).toHaveAttribute('aria-valuenow', '60')
  expect(article).toHaveTextContent('60%')
  expect(article.querySelector('[data-line]')).toHaveTextContent('Executando bun test')
  // No card estreito do quadro vai a forma curta, que cabe inteira; o total fica na dica.
  expect(article.querySelector('[data-tests]')).toHaveTextContent(/^Testes falharam: 4 falharam$/)
  expect(article.querySelector('[data-tests]')).toHaveAttribute('title', '4 de 131 falharam')
  expect(article).toHaveTextContent('Programa: Antigravity')
  expect(article).not.toHaveTextContent('Conversa')
})
it('parado, a linha é o motivo que o relay deu, e quem precisa do dono ganha destaque', () => {
  const article = tile({ situation: 'permission', situationText: 'A IA pediu permissão para rodar a migration.', now: null, flag: 'needs_you', hold: 'pending', progress: { percent: 22, done: 1, total: 3, label: 'Em andamento' } })
  expect(article.querySelector('[data-line]')).toHaveTextContent('A IA pediu permissão para rodar a migration.')
  expect(article).toHaveClass('border-tone/70')
  expect(article.dataset.tone).toBe('warn')
  expect(article).toHaveTextContent('Permissão')
})
it('sem estimativa não inventa número; ideia e fila não mostram barra', () => {
  const working = tile({ situation: 'working', progress: { percent: null, done: 0, total: 0, label: '' } })
  expect(within(working).getByRole('progressbar')).not.toHaveAttribute('aria-valuenow')
  expect(working).not.toHaveTextContent('%')
  mount(<CardTile card={card({ number: 3, title: 'Ideia', column: 'todo', situation: 'queued', progress: { percent: 0, done: 0, total: 0, label: '' } })} onOpen={() => {}} onMove={() => {}} />)
  expect(within(screen.getByRole('article', { name: '#3 Ideia' })).queryByRole('progressbar')).toBeNull()
})
it('card de conversa leva o selo; o endereço só aparece quando é do card', () => {
  const direct = tile({ origin: 'session', situation: 'done', column: 'ready', url: 'https://projeto.exemplo.com/', environment: 'dev' })
  expect(direct).toHaveTextContent('Conversa')
  expect(direct).toHaveTextContent('dev')
  expect(within(direct).queryByRole('link')).toBeNull()
  mount(<CardTile card={card({ number: 9, title: 'Instalador', column: 'delivered', stage: 'done', situation: 'delivered', url: 'https://projeto.exemplo.com/', deployment: { state: 'published', url: 'https://no-ar.exemplo.com/' }, pr: { number: 38, url: 'https://github.com/x/y/pull/38', state: 'merged' } })} onOpen={() => {}} onMove={() => {}} />)
  const delivered = screen.getByRole('article', { name: '#9 Instalador' })
  expect(within(delivered).getByRole('link', { name: 'no-ar.exemplo.com' })).toHaveAttribute('href', 'https://no-ar.exemplo.com/')
  expect(within(delivered).getByRole('link', { name: 'PR 38' })).toHaveAttribute('rel', 'noopener noreferrer')
  expect(delivered).not.toHaveTextContent('projeto.exemplo.com')
})
it('em review mostra quem revisa', () => {
  expect(tile({ column: 'review', stage: 'reviewing', situation: 'working', coder: { agent: 'claude' }, reviewer: { agent: 'codex' } })).toHaveTextContent('Revisa: Codex')
})
it('no card de conversa: abrir, copiar o SSH e concluir ficam à vista, com nome, e o destaque só vem com a prova', () => {
  const base: Partial<Card> = { origin: 'session', session: { host: 'casa', id: 's1' }, column: 'ready', stage: 'waiting_review', progress: { percent: 95, done: 3, total: 3, label: 'Falta você concluir' } }
  const ready = tile({ ...base, situation: 'done', situationText: 'Pronto', check: { state: 'complete', items: [], at: 1 } })
  expect(within(ready).getByRole('link', { name: 'Abrir conversa' })).toHaveAttribute('href', expect.stringContaining('s1'))
  expect(within(ready).getByRole('button', { name: 'Concluir' })).toHaveClass('bg-accent')
  expect(ready).toHaveTextContent('Conferido: nada ficou em aberto')
  expect(ready).not.toHaveTextContent('95%')
  // Um só lugar para abrir e um só para copiar.
  expect(within(ready).getAllByText(/conversa/i)).toHaveLength(1)
  expect(within(ready).getAllByRole('button', { name: /copi/i })).toHaveLength(1)
  cleanup()
  const open = tile({ ...base, column: 'coding', situation: 'blocked', situationText: 'Sem commit em loja: a.ts.', check: { state: 'pending', items: ['Sem commit em loja: a.ts.', 'b', 'c', 'd'], at: 1 } })
  expect(open).toHaveTextContent('Falta terminar')
  expect(within(open).getAllByRole('listitem')).toHaveLength(3)
  expect(open).toHaveTextContent('e mais 1')
  expect(open).not.toHaveTextContent('Impedida')
  expect(within(open).getByRole('button', { name: 'Concluir' })).not.toHaveClass('bg-accent')
  // Seguir com a IA é dentro da conversa: aqui só se conclui ou se abre.
  expect(within(open).getAllByRole('button', { name: /Concluir|Continuar|Tentar/ })).toHaveLength(1)
})
it('em sequência, diz por qual card espera, o nome dele e por quê; concluído o de antes, a linha some', () => {
  const after = { id: 'c82', number: 82, title: 'Login', column: 'coding' as const, situation: 'error' as const, project: null }, waits = tile({ column: 'todo', situation: 'queued', situationText: 'Espera o card #82, que falhou.', after, release: 'turn' })
  expect(waits.querySelector('[data-after]')).toHaveTextContent('Espera o card #82, que falhou.Login')
  // A frase do relay é a mesma: dita uma vez só.
  expect(waits.textContent!.match(/Espera o card/g)).toHaveLength(1)
  cleanup()
  expect(tile({ column: 'ideas', after: { ...after, title: null, situation: 'working' } }).querySelector('[data-after]')).toHaveTextContent(/^Espera o card #82, que está em andamento\.$/)
  cleanup()
  expect(tile({ column: 'todo', situation: 'queued', after: { ...after, column: 'delivered', situation: 'delivered' } }).querySelector('[data-after]')).toBeNull()
  cleanup()
  // Com a automação desligada o motivo maior é ela: as duas coisas aparecem.
  expect(tile({ column: 'todo', situation: 'paused', situationText: 'A automação deste projeto está desligada.', after })).toHaveTextContent('A automação deste projeto está desligada.')
})
it('card do GitLab mostra o MR com o nome que ele tem lá', () => {
  const url = 'https://git.exemplo.com/time/web/app/-/merge_requests/41'
  expect(within(tile({ pr: { number: 41, url, state: 'open' } })).getByRole('link', { name: 'MR !41' })).toHaveAttribute('href', url)
})
