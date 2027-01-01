import { expect, it } from 'vitest'
import type { Board, Card, KanbanProject } from '@/lib/types'
import { card } from '@/test/helpers'
import { machine, stopped } from '@/test/machines'
import { standingOf, standings } from './standing'

const project: KanbanProject = { id: 'p1', name: 'Loja', host: 'casa', enabled: true, autoStart: true, available: true }
const casa = machine({ name: 'Casa' }), free = { paused: false }
const now = new Date(2026, 11, 28, 12, 0).getTime()
let number = 0
const of = (change: Partial<Card>) => card({ id: 'c' + ++number, number, project: { id: 'p1', name: 'Loja' }, position: number, ...change })
const say = (cards: Partial<Card>[], change: Partial<KanbanProject> = {}, more: { controls?: Board['controls']; machine?: typeof casa } = {}) => { number = 0; const { pace, text, go } = standingOf({ ...project, ...change }, cards.map(of), more.controls ?? free, more.machine ?? casa, now); return [pace, text, go?.to] }
const queued = { column: 'todo', situation: 'queued' } as const, asks = { column: 'coding', stage: 'coding', flag: 'needs_you' } as const
const settings = '/kanban?projeto=p1&ajustes=p1'

it('andando, com quantos cards, mesmo quando outro espera resposta; uma conversa com card também conta', () => {
  expect(say([{ column: 'coding', situation: 'working' }, { ...asks, hold: 'question', situation: 'question' }])).toEqual(['moving', 'A IA trabalha em 1 card.', undefined])
  expect(say([{ column: 'coding', situation: 'working', origin: 'session' }, { column: 'review', situation: 'working' }])[1]).toBe('A IA trabalha em 2 cards.')
  expect(say([{ column: 'coding', situation: 'working', origin: 'session' }], { enabled: false })).toEqual(['moving', 'A IA trabalha em 1 card. A automação deste projeto está desligada: a IA não pega cards dele.', settings])
})
it('parado diz por quê e leva aonde se resolve: parada geral, máquina, automação e pasta', () => {
  expect(say([queued], {}, { controls: { paused: true } })).toEqual(['stopped', 'A automação está parada em todos os projetos.', '/kanban'])
  expect(say([queued], {}, { machine: machine({ name: 'Casa', state: 'offline' }) })).toEqual(['stopped', 'Casa está sem conexão.', '/maquinas/casa'])
  expect(say([queued], {}, { machine: stopped({ name: 'Casa' }) })[1]).toBe('Casa não está ligada agora.')
  expect(say([queued], { enabled: false })).toEqual(['stopped', 'A automação deste projeto está desligada: a IA não pega cards dele.', settings])
  expect(say([queued], { enabled: false, pausedReason: 'Três cards falharam seguidos.' })[1]).toBe('Três cards falharam seguidos.')
  expect(say([queued], { available: false })[0]).toBe('stopped')
})
it('um pedido aberto segura a fila; uma pergunta que soltou a vez não', () => {
  expect(say([{ ...asks, hold: 'pending', situation: 'permission' }, queued])).toEqual(['you', 'O card #1 espera a sua resposta.', '/kanban/c1'])
  expect(say([{ ...asks, hold: 'question', situation: 'question' }, queued])).toEqual(['line', '1 card na fila: a IA pega sozinha.', undefined])
  expect(say([{ ...asks, hold: 'question', situation: 'question' }, { ...asks, hold: 'question', situation: 'question' }])[1]).toBe('2 cards esperam a sua resposta.')
})
it('no limite de uso diz a hora em que segue; passada a hora, deixa de dizer', () => {
  const at = now + 90 * 60_000
  expect(say([queued, { ...asks, hold: 'quota', situation: 'blocked', retryAt: at }])).toEqual(['line', 'A IA chegou ao limite de uso. A fila continua sozinha às 13:30.', undefined])
  expect(say([queued, { ...asks, hold: 'quota', situation: 'blocked', retryAt: now - 1 }])[1]).toBe('1 card na fila: a IA pega sozinha.')
})
it('o limite achado por um card de outro projeto segura a fila deste, se for da mesma máquina, do mesmo agente e do mesmo modelo', () => {
  const at = now + 90 * 60_000, claude = { agent: 'claude', model: null, effort: null }, here = { id: 'p1', name: 'Loja', host: 'casa' }
  const limited = (change: Partial<Card> = {}) => ({ ...asks, hold: 'quota', situation: 'blocked', retryAt: at, project: { id: 'p2', name: 'Site', host: 'casa' }, coder: claude, reviewer: { agent: 'codex' }, ...change }) as Partial<Card>
  const mine = { ...queued, project: here, coder: claude, reviewer: { agent: 'codex' } } as Partial<Card>
  const holds = 'A IA chegou ao limite de uso. A fila continua sozinha às 13:30.', goes = '1 card na fila: a IA pega sozinha.'
  expect(say([mine, limited()])).toEqual(['line', holds, undefined])
  // Na review quem bateu no limite foi o revisor; e quem espera em Pronto espera o revisor.
  expect(say([{ ...mine, column: 'ready' }, limited({ column: 'review' })])[1]).toBe(holds)
  for (const other of [{ project: { id: 'p2', name: 'Site', host: 'vps' } }, { coder: { agent: 'codex' } }, { coder: { ...claude, model: 'opus' } }, { retryAt: now - 1 }, { column: 'review' }] as Partial<Card>[]) expect(say([mine, limited(other)])[1]).toBe(goes)
  // Um card liberado pela pessoa vai assim mesmo, e outro que usa uma IA livre faz a fila andar.
  expect(say([mine, limited()], { autoStart: false })[1]).toBe(goes)
  expect(say([mine, { ...mine, coder: { agent: 'codex' } }, limited()])[1]).toBe('2 cards na fila: a IA pega o próximo sozinha.')
})
it('sem fila, diz o card que espera a pessoa: decisão, publicar, review, pausa e liberação', () => {
  expect(say([{ column: 'review', situation: 'review' }, { ...asks, situation: 'error' }])).toEqual(['you', 'O card #2 parou e precisa de uma decisão sua.', '/kanban/c2'])
  expect(say([{ column: 'ready', situation: 'review' }, { column: 'review', situation: 'publish' }])[1]).toBe('O card #2 espera você publicar.')
  expect(say([{ column: 'ready', situation: 'review' }])[1]).toBe('O card #1 espera a sua review.')
  expect(say([{ column: 'coding', situation: 'paused' }])[0]).toBe('stopped')
  expect(say([{ column: 'todo', situation: 'idle' }], { autoStart: false })).toEqual(['you', '1 card em A fazer espera você liberar. “Pegar cards sozinha” está desligado.', settings])
})
it('sem card em A fazer diz que a fila acabou, sem inventar trabalho; ideias e cards de conversa não são fila', () => {
  const over = ['over', 'A fila acabou: não há card em A fazer.', '/kanban?projeto=p1&novo=1']
  expect(say([])).toEqual(over)
  expect(say([{ column: 'ideas', situation: 'idle' }, { column: 'delivered', situation: 'delivered' }, { column: 'ready', situation: 'done', origin: 'session' }])).toEqual(over)
  // Sem nada em aberto, a máquina desligada não está segurando ninguém.
  expect(say([], {}, { machine: stopped() })).toEqual(over)
})
it('a lista só tem projeto ligado ou com card do quadro em aberto, e começa pelo que depende de alguém', () => {
  const at = (id: string, change: Partial<KanbanProject> = {}): KanbanProject => ({ ...project, id, name: id, ...change }), on = (id: string, change: Partial<Card>) => of({ project: { id, name: id }, ...change })
  const board: Board = { controls: free, projects: [at('vazio'), at('nunca', { enabled: false }), at('anda'), at('desligado', { enabled: false }), at('espera')],
    cards: [on('anda', { column: 'coding', situation: 'working' }), on('desligado', { column: 'todo', situation: 'paused' }), on('espera', { column: 'ready', situation: 'review' }), on('nunca', { column: 'ready', situation: 'done', origin: 'session' })] }
  expect(standings(board, [casa]).map(item => [item.project.id, item.standing.pace])).toEqual([['desligado', 'stopped'], ['espera', 'you'], ['anda', 'moving'], ['vazio', 'over']])
})
it('fila que só espera outro card diz qual e por quê, e leva a ele; com um livre no meio, ela anda', () => {
  const after = (number: number, change: object = {}) => ({ id: 'c' + number, number, title: 'Login', column: 'coding', situation: 'error', project: null, ...change }) as NonNullable<Card['after']>
  const failed = { ...asks, flag: 'failed', situation: 'error' } as Partial<Card>, chain = [failed, { ...queued, after: after(1) }, { ...queued, after: after(2, { column: 'todo', situation: 'queued' }) }]
  expect(say(chain)).toEqual(['you', '2 cards esperam a vez. Espera o card #1, que falhou.', '/kanban/c1'])
  expect(say([...chain, queued])).toEqual(['line', '4 cards na fila: a IA pega o próximo sozinha.'.replace('4', '3'), undefined])
  expect(say([{ ...queued, after: after(90, { situation: 'paused' }) }])).toEqual(['stopped', '1 card espera a vez. Espera o card #90, que está parado.', '/kanban/c90'])
  // De um projeto que a pessoa não alcança só vem o número: não há aonde levar.
  expect(say([{ ...queued, after: after(90, { situation: 'working', title: null }) }])).toEqual(['line', '1 card espera a vez. Espera o card #90, que está em andamento.', undefined])
})
it('o limite de uso segura quem espera a vez, e não quem a pessoa mandou começar já', () => {
  const limit = { ...asks, hold: 'quota', situation: 'blocked', retryAt: now + 90 * 60_000, project: { id: 'p2', name: 'Site', host: 'casa' }, coder: { agent: 'claude' } } as Partial<Card>, mine = { ...queued, project: { id: 'p1', name: 'Loja', host: 'casa' }, coder: { agent: 'claude' } } as Partial<Card>
  expect(say([{ ...mine, release: 'turn' }, limit], { autoStart: false })[1]).toContain('limite de uso')
  expect(say([{ ...mine, release: 'now' }, limit], { autoStart: true })[1]).toBe('1 card na fila: a IA pega sozinha.')
})
