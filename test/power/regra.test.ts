import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { acts, asleepAt, changed, defaults, dueStart, instant, mayStopAt, midnight, nightOf, wall } from '../../src/power/rule.ts'

const SP = 'America/Sao_Paulo', at = (text: string) => Date.parse(text), NOW = at('2026-12-28T15:00:00Z')
const refused = (text: RegExp) => (error: unknown) => (error as { status?: number }).status === 400 && text.test((error as Error).message)

describe('regra', () => {
  test('nasce em nunca; ligada sem dizer nada só observa, e com a pessoa dizendo para valer, vale na hora', () => {
    for (const production of [false, true]) assert.equal(defaults(production).mode, 'never')
    const dev = changed(undefined, { mode: 'idle', zone: SP }, false, NOW)
    assert.deepEqual([dev.afterMin, dev.warnMin, dev.graceMin, dev.startsPerDay, dev.cards, dev.backForLimit, dev.production], [60, 10, 15, 6, 'ask', false, undefined])
    assert.deepEqual(dev.observing, { until: NOW + 3 * 86_400_000 })
    // Somebody turned the switch on: it is worth from now.
    for (const production of [false, true]) assert.equal(changed(undefined, { mode: 'idle', observe: false }, production, NOW).observing, undefined)
    assert.equal(changed(dev, { observe: false }, false, NOW).observing, undefined)
    assert.deepEqual(changed(dev, { afterMin: 30 }, false, NOW + 5).observing, dev.observing)
    const off = changed(changed(dev, { observe: false }, false, NOW), { mode: 'never' }, false, NOW)
    assert.ok(changed(off, { mode: 'idle' }, false, NOW).observing, 'ligar de novo observa de novo')
  })
  test('os limites de cada tipo de máquina', () => {
    for (const [input, text] of [[{ afterMin: 14 }, /de 15 min a 24 h/], [{ afterMin: 1441 }, /24 h/], [{ warnMin: 4 }, /de 5 a 60/], [{ warnMin: 61 }, /60 min/], [{ afterMin: 20.5 }, /15 min/], [{ afterMin: '60' }, /15 min/], [{ zone: 'Marte/Olimpo' }, /fuso/], [{ startsPerDay: 0 }, /1 a 24/], [{ cards: 'sempre' }, /card/], [{ hours: [{ days: [], from: '22:00', to: '07:00' }] }, /dia da semana/], [{ hours: [{ days: [1], from: '22:00', to: '22:00' }] }, /Horário/], [{ startAt: [{ days: [7], at: '08:00' }] }, /dia da semana/], [{ startAt: [{ days: [1], at: '8h' }] }, /Horário/], [{ observe: 'não' }, /observar/], [{ backForLimit: 1 }, /limite da IA/], [{ mode: 'agora' }, /nunca parar/]] as const) assert.throws(() => changed(undefined, input, false, NOW), refused(text), JSON.stringify(input))
    const hours = [{ days: [1, 2], from: '22:00', to: '07:00' }]
    assert.throws(() => changed(undefined, { mode: 'idle', hours, warnMin: 20 }, true, NOW), refused(/de 30 a 60/))
    assert.throws(() => changed(undefined, { mode: 'idle', hours, afterMin: 45 }, true, NOW), refused(/60 min/))
    const rule = changed(undefined, { mode: 'idle', hours }, true, NOW)
    assert.deepEqual([rule.warnMin, rule.graceMin, rule.production], [30, 30, true])
    // At any time too: whoever typed the name of the machine chose it.
    assert.deepEqual([changed(rule, { hours: null }, true, NOW)].map(({ hours, production }) => [hours, production]), [[undefined, true]])
    // The times of a machine of development do not come along when it becomes one of production.
    assert.deepEqual([changed({ ...defaults(false), afterMin: 15 }, { mode: 'idle', hours }, true, NOW)].map(({ afterMin, warnMin }) => [afterMin, warnMin]), [[60, 30]])
  })
  test('horário no fuso escolhido, também passando da meia-noite', () => {
    assert.deepEqual(wall(at('2026-12-28T02:30:00Z'), SP), { date: '2026-12-27', day: 0, minute: 23 * 60 + 30 })
    const night = { zone: SP, hours: [{ days: [1], from: '22:00', to: '07:00' }] }
    for (const [when, may] of [['2026-12-29T00:59:00Z', false], ['2026-12-29T01:00:00Z', true], ['2026-12-29T09:59:00Z', true], ['2026-12-29T10:00:00Z', false], ['2026-12-28T03:00:00Z', false], ['2026-12-30T02:00:00Z', false]] as const) assert.equal(mayStopAt(night, at(when)), may, when)
    const day = { zone: 'UTC', hours: [{ days: [0, 6], from: '00:00', to: '24:00' }] }
    assert.deepEqual([at('2026-12-27T23:59:00Z'), at('2026-12-28T00:00:00Z')].map(when => mayStopAt(day, when)), [true, false])
    assert.equal(mayStopAt({ zone: 'UTC' }, NOW), true)
    assert.equal(midnight(at('2026-12-28T02:30:00Z'), SP), at('2026-12-28T03:00:00Z'))
  })
  test('o horário de ficar desligada: sozinho ou junto com a falta de uso, de agora ou o próximo, e guardado quando se desliga a chave', () => {
    const sleep = { on: true, days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '07:00', busy: 'wait' }, rule = changed(undefined, { sleep, zone: SP, observe: false }, false, NOW)
    assert.deepEqual([rule.mode, acts(rule), rule.sleep, rule.observing], ['never', true, sleep, undefined])
    assert.deepEqual(nightOf(rule, NOW), { from: at('2026-12-29T03:00:00Z'), to: at('2026-12-29T10:00:00Z') })
    assert.deepEqual(['2026-12-29T02:59:00Z', '2026-12-29T03:00:00Z', '2026-12-29T09:59:00Z', '2026-12-29T10:00:00Z'].map(when => asleepAt(rule, at(when))), [false, true, true, false])
    // Past midnight it is of the day it begins in: Friday 22:00 goes into Saturday, and Saturday does not begin another.
    const friday = { zone: SP, sleep: { ...sleep, days: [5], from: '22:00', to: '06:00' } as never }
    assert.deepEqual(['2026-12-26T01:30:00Z', '2026-12-26T08:59:00Z', '2026-12-26T09:00:00Z', '2026-12-27T01:30:00Z'].map(when => asleepAt(friday, at(when))), [true, true, false, false])
    assert.deepEqual(nightOf(friday, NOW), { from: at('2027-01-02T01:00:00Z'), to: at('2027-01-02T09:00:00Z') })
    const both = changed(rule, { mode: 'idle' }, false, NOW), off = changed(both, { mode: 'never', sleep: { ...sleep, on: false } }, false, NOW)
    assert.deepEqual([both.mode, both.sleep!.on, both.observing, acts(off), off.sleep!.from, nightOf(off, NOW)], ['idle', true, undefined, false, '00:00', undefined])
    for (const [input, text] of [[{ ...sleep, to: '00:00' }, /Horário/], [{ ...sleep, from: '25:00' }, /Horário/], [{ ...sleep, days: [] }, /dia da semana/], [{ ...sleep, busy: 'x' }, /esperar terminar/], [{ ...sleep, on: 1 }, /Horário/], ['x', /Horário/]] as const) assert.throws(() => changed(undefined, { sleep: input }, false, NOW), refused(text), JSON.stringify(input))
  })
  test('a hora de ligar, uma vez por dia escolhido, e na virada do horário de verão', () => {
    const rule = { zone: SP, startAt: [{ days: [1, 2, 3, 4, 5], at: '08:00' }] }
    assert.equal(dueStart(rule, at('2026-12-28T10:59:00Z'), at('2026-12-28T11:00:00Z')), at('2026-12-28T11:00:00Z'))
    assert.equal(dueStart(rule, at('2026-12-28T11:00:00Z'), at('2026-12-28T20:00:00Z')), undefined)
    assert.equal(dueStart(rule, at('2026-12-25T12:00:00Z'), at('2026-12-28T10:00:00Z')), undefined, 'fim de semana')
    // Away for a month: only the last one counts.
    assert.equal(dueStart(rule, at('2026-11-20T12:00:00Z'), at('2026-12-28T12:00:00Z')), at('2026-12-28T11:00:00Z'))
    const away = 'America/New_York'
    assert.equal(instant('2026-03-08', 8 * 60, away), at('2026-03-08T12:00:00Z'))
    assert.equal(instant('2026-03-07', 8 * 60, away), at('2026-03-07T13:00:00Z'))
    // 02:30 does not exist in that night.
    assert.ok([at('2026-03-08T06:30:00Z'), at('2026-03-08T07:30:00Z')].includes(instant('2026-03-08', 150, away)))
  })
})
