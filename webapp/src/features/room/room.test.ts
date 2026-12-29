import { describe, expect, it } from 'vitest'
import { session } from '@/test/helpers'
import type { Session } from '@/lib/types'
import type { Row } from '@/live/hooks'
import { lookOf, roomOf, since, workedOn, type Window } from './room'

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
