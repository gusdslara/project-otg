import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { UsageReport, UsageRow } from '../../shared/usage.ts'
import type { Data } from '../../src/common.ts'
import { hostApp, until } from '../host-app.ts'
import { person } from '../people.ts'
import { claudeAnswer, claudeRequest, jsonl } from './samples.ts'

const ID = '10000000-0000-4000-8000-000000000001', now = Date.now() - 120_000
const sum = (rows: UsageRow[]) => rows.reduce((all, row) => all + row.month.output, 0)
/** Two projects with one conversation of Claude Code each, and one in a folder of nobody. */
const app = () => hostApp({ config: { usage: true }, before(path) {
  const save = (folder: string, id: string, lines: object[]) => {
    const cwd = join(path, folder), place = join(path, '.claude', 'projects', cwd.replace(/[^a-z0-9]/gi, '-'))
    mkdirSync(cwd, { recursive: true }); mkdirSync(place, { recursive: true })
    writeFileSync(join(place, id + '.jsonl'), jsonl(...lines.map(line => ({ uuid: id.slice(0, -1) + Math.random().toString(16).slice(2, 3), parentUuid: null, version: '2.1.0', ...line, cwd }))))
  }
  save('projeto', ID, [claudeRequest(ID, now), claudeAnswer(ID, 'm1', now + 1, { output: 1 }), claudeAnswer(ID, 'm2', now + 2, { model: 'claude-fable-5-2', effort: 'xhigh', output: 2 })])
  save('outro', ID.replace(/1$/, '2'), [claudeAnswer(ID.replace(/1$/, '2'), 'm3', now, { output: 10 })])
} })
const report = async (a: ReturnType<typeof hostApp>, extra: Data = {}) => (await a.call('GET', 'sessions/usage', {}, extra)).body as unknown as UsageReport
const read = (a: ReturnType<typeof hostApp>) => until(async () => (await report(a)).reading === null)

test('uso total: a máquina inteira para quem a vê, e só os próprios projetos para os outros', async () => {
  const a = app()
  try {
    await read(a)
    const all = await report(a)
    assert.equal(all.whole, true)
    assert.equal(sum(all.rows), 13)
    assert.deepEqual(all.rows.map(row => row.project).sort(), ['otg', 'otg', '~'])
    const few = await report(a, { principal: person('dev'), token: 'relay' })
    assert.deepEqual([few.whole, sum(few.rows), few.projects.map(item => item.id)], [false, 3, ['otg']])
    for (const agent of few.agents) { assert.equal(agent.limits, null); assert.match(agent.limitsWhy!.text, /conta inteira/) }
    assert.deepEqual((await report(a, { principal: person('dev', { projects: ['nenhum'] }), token: 'relay' })).rows, [])
    assert.equal((await a.call('GET', 'sessions/usage', {}, { principal: person('sales'), token: 'relay' })).status, 403)
  } finally { a.close() }
})

test('conversa do terminal: a linha traz o modelo e o uso de verdade, e continuar por aqui mantém os dois', async () => {
  const a = app()
  try {
    await read(a)
    const row = await until(async () => (await a.call('GET', 'inventory')).body.sessions.find((item: Data) => item.providerId === ID && item.used))
    assert.deepEqual([row.used.model, row.used.effort, row.model], ['claude-fable-5-2', 'xhigh', null])
    assert.deepEqual([row.usage.contextTokens, row.usage.outputTokens, 'costUsd' in row.usage], [1212, 3, false])
    const detail = (await a.call('GET', 'sessions/' + row.id, {}, { query: { usage: '1' } })).body
    assert.deepEqual(detail.models.map((item: Data) => item.model).sort(), ['claude-fable-5-2', 'claude-opus-5-6'])
    assert.deepEqual([detail.turnsTotal, detail.turns[0].models.length], [1, 2])
    const { session } = (await a.call('POST', 'resume', { session: row.id, closedOnPc: true })).body
    assert.deepEqual([session.model, session.effort], ['claude-fable-5-2', 'xhigh'])
  } finally { a.close() }
})

test('conversa geral: o uso não diz de quem é, e outra pessoa com um projeto só não o vê', async () => {
  const a = app()
  try {
    const ana = person('dev', { id: 'ana', can: [...person('dev').can, 'sessions.general'] })
    await a.call('POST', 'start', { kind: 'general', agent: 'antigravity', text: 'oi' }, { principal: ana, token: 'relay' })
    const folder = String(a.store.list().find(row => row.kind === 'general')!.cwd), place = join(a.path, '.claude', 'projects', 'geral')
    mkdirSync(place, { recursive: true })
    writeFileSync(join(place, 'g.jsonl'), jsonl(claudeAnswer('g', 'mg', now, { output: 100, cwd: folder })))
    await read(a)
    const general = (body: UsageReport) => sum(body.rows.filter(row => row.project === 'geral'))
    // The minute between two readings is not waited for: opening the conversations again counts from the beginning.
    a.restart()
    await read(a)
    assert.equal(general(await report(a, { principal: ana, token: 'relay' })), 100)
    assert.equal(general(await report(a, { principal: person('dev', { id: 'bia' }), token: 'relay' })), 0)
    assert.deepEqual((await report(a)).projects.find(item => item.id === 'geral'), { id: 'geral', name: 'Conversa geral' })
  } finally { a.close() }
})
