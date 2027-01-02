import { describe, expect, it } from 'vitest'
import { card, session } from '@/test/helpers'
import type { Session } from '@/lib/types'
import type { Row } from '@/live/hooks'
import type { Hold, WorkItem } from '../../../../shared/resources'
import { queueOf } from '../resources/data'
import { agentUse, cardQueue, floorsOf, lookOf, roomOf, since, workedOn, type Window } from './room'

const now = new Date(2026, 10, 20, 15, 0).getTime(), MIN = 60_000
const row = (id: string, change: Partial<Session>): Row => ({ ...session({ project: 'p1', ...change }), id, pc: 'casa', pcName: 'Casa' })
const room = (rows: Row[], window: Window = '2h', offline = false) => roomOf(rows, { pending: new Map(), offline: () => offline, window, now })
const who = (rows: Row[], window?: Window) => { const { desks, resting } = room(rows, window); return { desks: desks.map(item => item.people.map(one => one.row.id)), resting: resting.map(one => one.row.id) } }

describe('quem está no escritório', () => {
  it('quem trabalha está sempre, há quanto tempo for; quem terminou, só no período escolhido', () => {
    const rows = [row('longa', { situation: 'working', situationAt: now - 30 * 3600_000 }), row('agora', { situation: 'done', situationAt: now - 10 * MIN }), row('antes', { situation: 'done', situationAt: now - 90 * MIN }), row('cedo', { situation: 'done', situationAt: now - 6 * 60 * MIN }), row('mes', { situation: 'done', situationAt: now - 30 * 24 * 60 * MIN })]
    expect(who(rows, '30min')).toEqual({ desks: [['longa']], resting: ['agora'] })
    expect(who(rows)).toEqual({ desks: [['longa']], resting: ['agora', 'antes'] })
    expect(who(rows, 'hoje').resting).toEqual(['agora', 'antes', 'cedo'])
    expect(since('hoje', now)).toBe(new Date(2026, 10, 20).getTime())
  })
  it('logo depois da meia-noite, "Hoje" não esconde quem acabou de terminar', () => {
    const midnight = new Date(2026, 10, 20, 0, 5).getTime(), rows = [row('agora', { situation: 'done', situationAt: midnight - 10 * MIN })]
    expect(roomOf(rows, { pending: new Map(), offline: () => false, window: 'hoje', now: midnight }).resting.map(one => one.row.id)).toEqual(['agora'])
  })
  it('quem chama a pessoa espera até um dia; quem só parou segue o período', () => {
    const rows = [row('pede', { situation: 'permission', situationAt: now - 20 * 60 * MIN }), row('esquecida', { situation: 'question', situationAt: now - 25 * 60 * MIN }), row('parou', { situation: 'interrupted', situationAt: now - 5 * MIN }), row('parou-ontem', { situation: 'interrupted', situationAt: now - 20 * 60 * MIN })]
    expect(who(rows).desks).toEqual([['pede', 'parou']])
  })
  it('arquivada, dispensada e a que nunca trabalhou não entram', () => {
    const done = { situation: 'done', situationAt: now - MIN } as const
    expect(who([row('a', { ...done, archived: true }), row('b', { ...done, dismissed: true }), row('c', { situation: 'idle', situationAt: now })])).toEqual({ desks: [], resting: [] })
  })
  it('uma sala por projeto e por máquina, e as gerais na delas; primeiro a que chama a pessoa', () => {
    const working = { situation: 'working', situationAt: now - MIN } as const
    const { desks, working: many, calling } = room([row('1', working), row('6', working), row('7', working), row('2', { ...working, project: 'p2' }), row('3', { situation: 'question', situationAt: now - MIN, project: 'p2' }), row('4', { ...working, kind: 'general', project: 'geral' }), { ...row('5', working), pc: 'note' }])
    expect(desks.map(item => [item.pc, item.project, item.people.map(one => one.row.id)])).toEqual([['casa', 'p2', ['3', '2']], ['casa', 'p1', ['1', '6', '7']], ['note', 'p1', ['5']], ['casa', null, ['4']]])
    expect([many, calling]).toEqual([6, 1])
  })
  it('ninguém troca de mesa só porque a atividade mudou', () => {
    const at = (updated: number) => [row('b', { situation: 'working', askedAt: 5, updated }), row('a', { situation: 'working', askedAt: 9, updated: 100 - updated })]
    expect(who(at(1))).toEqual(who(at(99)))
  })
  it('sem conexão, quem trabalhava para na mesa em vez de seguir digitando', () => {
    const { desks, working, stopped } = room([row('1', { situation: 'working', situationAt: now, updated: now })], '2h', true)
    expect([desks[0]!.people[0]!.pose, working, stopped]).toEqual(['waiting', 0, 1])
  })
  it('a pose diz o estado', () => {
    const pose = (change: Partial<Session>) => { const { desks, resting } = room([row('1', { situationAt: now, ...change })]); return (desks[0]?.people[0] ?? resting[0])?.pose }
    expect([pose({ situation: 'working', activity: { phase: 'tool', since: now } }), pose({ situation: 'working', activity: { phase: 'thinking', since: now } }), pose({ situation: 'error' }), pose({ situation: 'queued' }), pose({ situation: 'done' })]).toEqual(['typing', 'thinking', 'hand', 'waiting', 'resting'])
  })
})

describe('os cubículos', () => {
  const working = { situation: 'working', situationAt: now - MIN } as const, done = { situation: 'done', situationAt: now - 10 * MIN } as const
  const seen = (rows: Row[]) => room(rows).desks.map(item => ({ teams: item.teams.map(team => [team.lead?.row.id ?? null, team.leadId, team.subs.map(one => one.row.id)]), solo: item.solo.map(one => one.row.id), roles: Object.fromEntries(item.people.map(one => [one.row.id, one.role])) }))
  it('a líder e quem ela abriu ficam no mesmo cubículo; quem só está no projeto fica fora dele', () => {
    expect(seen([row('lider', working), row('sub1', { ...working, parent: 'lider' }), row('neta', { ...working, parent: 'sub1' }), row('avulsa', working)])).toEqual([
      { teams: [['lider', 'lider', ['neta', 'sub1']]], solo: ['avulsa'], roles: { lider: 'lead', sub1: 'sub', neta: 'sub', avulsa: 'solo' } }])
  })
  it('a líder que terminou continua no cubículo enquanto alguém dela trabalha, e volta à poltrona quando todos terminam', () => {
    const busy = room([row('lider', done), row('sub', { ...working, parent: 'lider' }), row('outra', done)])
    expect(busy.desks[0]!.teams.map(team => [team.lead?.row.id, team.lead?.pose, team.subs.map(one => one.row.id)])).toEqual([['lider', 'resting', ['sub']]])
    expect(busy.resting.map(one => one.row.id)).toEqual(['outra'])
    const over = room([row('lider', done), row('sub', { ...done, parent: 'lider' })])
    expect([over.desks, over.resting.map(one => one.row.id).sort()]).toEqual([[], ['lider', 'sub']])
  })
  it('sem a líder por perto (arquivada, antiga ou de outro projeto), o cubículo ainda diz de quem é', () => {
    expect(seen([row('sub', { ...working, parent: 'sumiu' }), row('irma', { ...working, parent: 'sumiu' }), row('longe', { ...working, project: 'p2' }), row('de-longe', { ...working, parent: 'longe' })])[0]).toEqual(
      { teams: [[null, 'longe', ['de-longe']], [null, 'sumiu', ['irma', 'sub']]], solo: [], roles: { sub: 'sub', irma: 'sub', 'de-longe': 'sub' } })
  })
  it('um parentesco em círculo não faz equipe, e ninguém some nem aparece duas vezes', () => {
    expect(seen([row('a', { ...working, parent: 'b' }), row('b', { ...working, parent: 'a' })])).toEqual([{ teams: [], solo: ['a', 'b'], roles: { a: 'solo', b: 'solo' } }])
  })
})

it('quanto trabalhou é do último pedido ao fim, e uma conta que não fecha não é dita', () => {
  expect(workedOn({ askedAt: now - 12 * MIN }, now)).toBe(12 * MIN)
  for (const askedAt of [null, undefined, now + 1, now, now - 48 * 60 * MIN]) expect(workedOn({ askedAt }, now)).toBeUndefined()
})
it('a mesma conversa é sempre a mesma pessoa, e as conversas são variadas', () => {
  expect(lookOf('s-1')).toEqual(lookOf('s-1'))
  expect(new Set(Array.from({ length: 60 }, (_, index) => JSON.stringify(lookOf('sessao-' + index)))).size).toBeGreaterThan(45)
})

describe('o escritório por máquina', () => {
  const item = (id: string, change: Partial<WorkItem> = {}): WorkItem => ({ id, title: id, project: 'p1', agent: 'claude', card: false, parent: null, state: 'working', priority: 'normal', own: null, progress: null, since: 1, hold: null, pausing: false, ...change })
  const hold = (at: number, why: Hold['why'] = 'ram'): Hold => ({ why, at, started: true })
  it('cada agente fica na máquina dele, mesmo com o projeto em duas, e a máquina sem ninguém vem depois', () => {
    const rows = [row('a', { situation: 'working' }), { ...row('b', { situation: 'working' }), pc: 'vps', pcName: 'VPS' }, { ...row('c', { situation: 'done', situationAt: now - MIN }), pc: 'vps', pcName: 'VPS' }]
    const floors = floorsOf(room(rows), ['vazia', 'vps', 'casa'])
    expect(floors.map(floor => [floor.pc, floor.desks.flatMap(desks => desks.people.map(one => one.row.id)), floor.resting.map(one => one.row.id), floor.working])).toEqual([['vps', ['b'], ['c'], 1], ['casa', ['a'], [], 1], ['vazia', [], [], 0]])
  })
  it('o uso do projeto soma as conversas dele, com o processador em % da máquina; sem medida não há zero', () => {
    const { projects, sessions } = agentUse([item('a', { ram: 100, cpu: 80 }), item('b', { ram: 50, cpu: 40 }), item('c', { project: null })], { at: 1, load: { one: 1, cores: 8 } })
    expect(projects.get('p1')).toEqual({ ram: 150, cpu: 15 })
    expect(sessions.get('a')).toEqual({ ram: 100, cpu: 10 })
    expect(projects.get('~')).toEqual({})
    expect(agentUse([item('a', { cpu: 80 })], { at: 1 }).projects.get('p1')).toEqual({})
  })
  it('a fila segue a prioridade, quem está perto do fim e quem espera há mais tempo; a pausada por alguém não está nela', () => {
    const items = [item('nova', { hold: hold(9) }), item('noite', { hold: hold(1, 'night'), priority: 'night' }), item('antiga', { hold: hold(2) }), item('fim', { hold: hold(8), progress: 80 }), item('pausada', { hold: hold(1, 'person') }), item('trabalha'), item('agora', { hold: hold(10), priority: 'now' })]
    expect(queueOf(items).map(one => one.id)).toEqual(['agora', 'fim', 'antiga', 'nova', 'noite'])
  })
  it('os cards na fila são os desta máquina, na ordem em que o quadro os entrega', () => {
    const project = { id: 'p1', name: 'OTG', host: 'casa' }, wait = { project, situation: 'queued' as const }
    const cards = [card({ ...wait, id: 'baixo', position: 1, priority: 'low' }), card({ ...wait, id: 'segundo', position: 3 }), card({ ...wait, id: 'primeiro', position: 2 }), card({ ...wait, id: 'review', column: 'review', position: 9 }), card({ ...wait, id: 'conversa', origin: 'session' }), card({ ...wait, id: 'outra', project: { ...project, host: 'vps' } }), card({ ...wait, id: 'parado', situation: 'paused' })]
    expect(cardQueue(cards, 'casa').map(one => one.id)).toEqual(['review', 'primeiro', 'segundo', 'baixo'])
  })
})
