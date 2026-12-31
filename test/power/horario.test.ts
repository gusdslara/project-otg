import assert from 'node:assert/strict'
import { after, describe, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { fakeCloud } from '../cloud/fake.ts'
import { fastPower, relayIn } from '../cloud/support.ts'
import { skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { MIN, ruleTime, smart, type Smart } from './world.ts'

await startPostgres()
const cloud = await fakeCloud(), clock = fastPower(), time = ruleTime(), home = relayIn()
cloud.use()
after(async () => { time.restore(); clock.restore(); home(); await cloud.close(); await stopCluster() })
const stops = () => cloud.sent(/StopInstances$/), starts = () => cloud.sent(/StartInstances$/)
const talk = (title: string) => ({ kind: 'session' as const, what: { text: 'Conversa “{{title}}”', params: { title } }, project: 'app' })
async function scene(work: (f: Smart) => Promise<void>) {
  const f = await smart(cloud, time)
  try { await work(f) } finally { await cloud.calm(); await f.close(); cloud.machines.length = 0; time.state.jumped = 0 }
}
const now = () => Date.now() + time.state.passed, hour = (at: number) => new Date(at).toISOString().slice(11, 16)
/** Off from two hours from now, for six hours, every day. In the zone, it begins at some minute after 22:00: midnight is in the middle of it. */
function night(busy: 'wait' | 'force') {
  const from = Math.ceil((now() + 120 * MIN) / MIN) * MIN, to = from + 360 * MIN
  const ahead = (22 - new Date(from).getUTCHours() + 36) % 24 - 12, zone = 'Etc/GMT' + (ahead > 0 ? '-' : '+') + Math.abs(ahead), at = (moment: number) => hour(moment + ahead * 60 * MIN)
  return { from, to, zone, sleep: { on: true, days: [0, 1, 2, 3, 4, 5, 6], from: at(from), to: at(to), busy } }
}
/** Until some minutes before or after that moment, in one go. */
async function go(f: Smart, at: number) { time.state.passed += Math.max(0, at - now()); await f.seen() }
const last = async (f: Smart) => (await f.power()).actions[0] as Data

describe('horário de ficar desligada', { skip }, () => {
  test('esperando: fora dele não para por falta de uso; dentro, espera terminar, avisa, para, e nada a liga sozinho até acabar', () => scene(async f => {
    const before = stops(), { from, to, sleep, zone } = night('wait')
    const answer = await f.rule({ sleep, zone, cards: 'schedule', observe: false })
    assert.deepEqual([answer.status, answer.body.rule.mode, answer.body.rule.observing], [200, 'never', undefined])
    await f.seen(); await go(f, from - 15 * MIN)
    // More than an hour with nothing running: only the hour stops this one.
    const idle = await f.phase('idle')
    assert.ok(Math.abs(idle.until - (from - 10 * MIN)) < 2 * MIN)
    f.casa.work(talk('Migrar')); await f.phase('busy')
    await go(f, from + 30 * MIN); await f.pass(12)
    assert.deepEqual([(await f.idle())!.phase, stops() - before, f.vm.state], ['busy', 0, 'running'])
    f.casa.work()
    const warning = await f.phase('warning')
    assert.deepEqual([warning.asleep, warning.why.text], [to, 'Chegou o horário de ela ficar desligada.'])
    assert.ok(f.told.some(({ tag, body }) => tag === 'power-idle:casa' && body === 'Chegou o horário de ela ficar desligada.'))
    await f.pass(11); await f.ended()
    const stop = await last(f)
    assert.deepEqual([stop.action, stop.state, stop.by.kind, stops() - before, f.vm.state], ['stop', 'done', 'schedule', 1, 'stopped'])
    await until(async () => (await f.cycle())?.state === 'stopped', 'o ciclo saber')
    assert.equal((await f.see('casa'))!.power.stoppedBy.kind, 'idle')
    // A card would turn it on, and in this stretch it waits.
    const on = starts()
    f.board.cards.push({ id: 'k1', title: 'Frete', project: '/app', stage: 'todo', claimable: true } as never)
    await go(f, to - 20 * MIN); await f.seen()
    assert.equal(starts() - on, 0)
    await go(f, to + 1 * MIN)
    await until(() => starts() - on === 1, 'ligar quando o horário acabou')
  }))

  test('parando tudo: avisa antes, interrompe na hora o que está rodando, e não derruba de novo quem a ligou no meio dele', () => scene(async f => {
    const before = stops(), { from, sleep, zone } = night('force')
    await f.rule({ sleep, zone, observe: false })
    f.casa.work(talk('Migrar'))
    await f.seen(); await go(f, from - 12 * MIN); await f.phase('busy')
    await go(f, from - 9 * MIN)
    const warning = await f.phase('warning')
    assert.match(warning.why.text, /O que estiver rodando para junto/)
    assert.ok(warning.until >= from)
    assert.equal(stops() - before, 0, 'nada antes da hora')
    await f.pass(11); await f.ended()
    const stop = await last(f)
    assert.deepEqual([stop.state, stop.by.kind, stops() - before, f.vm.state], ['done', 'schedule', 1, 'stopped'])
    assert.equal(f.casa.state.asked.findLast(item => item.action === 'prepare-stop')?.reason, 'person')
    await until(async () => (await f.cycle())?.state === 'stopped', 'o ciclo saber')
    f.casa.work()
    await f.start(); await f.ended()
    f.casa.work(talk('De madrugada')); await f.phase('busy')
    await go(f, now() + 60 * MIN); await f.pass(12)
    assert.deepEqual([(await f.idle())!.phase, stops() - before], ['busy', 1])
    // When that ends, it goes back to being off.
    f.casa.work(); await f.phase('warning'); await f.pass(11)
    await until(() => stops() - before === 2, 'voltar a ficar desligada')
    await f.ended()
  }))

  test('"Hoje não" no aviso vale pelo horário inteiro, também quando ele força, e desligar a chave cancela o aviso', () => scene(async f => {
    const before = stops(), { from, to, sleep, zone } = night('force')
    await f.rule({ sleep, zone, observe: false })
    f.casa.work(talk('Migrar'))
    await f.seen(); await go(f, from - 9 * MIN); await f.phase('warning')
    const held = await f.hold({ action: 'today' })
    assert.equal(held.status, 200)
    assert.ok(held.body.holds[0].until >= to)
    await f.phase('busy')
    await go(f, from + 60 * MIN); await f.pass(12)
    assert.equal(stops() - before, 0)
    await f.hold({ action: 'cancel', id: held.body.holds[0].id }); await f.phase('warning')
    await f.rule({ sleep: { ...sleep, on: false } }); await f.phase('off')
    await f.pass(12)
    assert.deepEqual([stops() - before, f.vm.state], [0, 'running'])
  }))
})
