import assert from 'node:assert/strict'
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, beforeEach, test } from 'node:test'
import { allTokens, type Tokens } from '../../shared/usage.ts'
import { modelName } from '../../src/usage/antigravity.ts'
import { createUsage } from '../../src/usage/index.ts'
import { antigravityLimits, claudeLimits, claudeModels, codexLimits } from '../../src/usage/plan.ts'
import { bytes, claudeAnswer, claudeRequest, codexLines, jsonl } from './samples.ts'

// A minute ago, but never yesterday: in the first minute of the day it is midnight.
const DAY = 86_400_000, today = new Date().setHours(0, 0, 0, 0), noon = Math.max(today, Date.now() - 60_000)
const before = { home: process.env.HOME, claude: process.env.CLAUDE_CONFIG_DIR, codex: process.env.CODEX_HOME }
const homes: string[] = []
let home = ''
beforeEach(() => {
  homes.push(home = mkdtempSync(join(tmpdir(), 'otg-uso-')))
  Object.assign(process.env, { HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), CODEX_HOME: join(home, '.codex') })
})
after(() => {
  for (const [name, value] of Object.entries({ HOME: before.home, CLAUDE_CONFIG_DIR: before.claude, CODEX_HOME: before.codex })) if (value === undefined) delete process.env[name]; else process.env[name] = value
  for (const folder of homes) rmSync(folder, { recursive: true, force: true })
})

const save = (path: string, text: string | Uint8Array) => { const file = join(home, path); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); return file }
const claudeFile = (id: string) => '.claude/projects/-casa-app/' + id + '.jsonl'
async function counted<T>(work: (usage: ReturnType<typeof createUsage>, changed: string[]) => Promise<T> | T): Promise<T> {
  const notes: string[] = [], changed: string[] = []
  const usage = createUsage({ file: join(home, 'usage.db'), note: text => notes.push(text), changed: (agent, session) => changed.push(agent + ':' + session) })
  try { await usage.scan(); const result = await work(usage, changed); assert.deepEqual(notes, []); return result } finally { usage.close() }
}
const month = (usage: ReturnType<typeof createUsage>) => usage.totals(today, today - 6 * DAY, today - 29 * DAY)
const total = (usage: ReturnType<typeof createUsage>) => month(usage).reduce((sum, row) => sum + allTokens(row.month), 0)

test('Claude: a mesma resposta em vários blocos conta uma vez, e o que o Claude Code escreve sozinho não conta', async () => {
  save(claudeFile('a'), jsonl(
    claudeRequest('a', noon), claudeAnswer('a', 'm1', noon + 1, { output: 3 }), claudeAnswer('a', 'm1', noon + 2, { output: 50 }),
    claudeAnswer('a', 'x', noon + 3, { model: '<synthetic>', output: 999 }), claudeAnswer('a', 'm2', noon + 4, { model: 'claude-haiku-5-5', effort: 'low', input: 7, output: 9 })))
  await counted(usage => {
    const rows = month(usage)
    assert.deepEqual(rows.find(row => row.model === 'claude-opus-5-6')?.today, { input: 10, cacheRead: 1000, cacheWrite: 200, output: 50, calls: 1 })
    assert.deepEqual(rows.map(row => row.model).sort(), ['claude-haiku-5-5', 'claude-opus-5-6'])
    const found = usage.summary('claude', 'a')!
    assert.deepEqual([found.used?.model, found.used?.effort], ['claude-haiku-5-5', 'low'], 'vale o da última resposta')
    assert.equal(found.usage.contextWindow, undefined, 'ninguém informou a janela')
    assert.equal(found.usage.costUsd, undefined, 'o histórico não traz custo')
    usage.learn('claude', [['claude-haiku-5-5', 200_000]])
    assert.equal(usage.summary('claude', 'a')!.usage.contextWindow, 200_000)
  })
})

test('Claude: conversa retomada em outro arquivo ou copiada não dobra o uso', async () => {
  const lines = [claudeRequest('a', noon), claudeAnswer('a', 'm1', noon + 1, {}), claudeAnswer('a', 'm2', noon + 2, {})]
  save(claudeFile('a'), jsonl(...lines))
  const alone = await counted(total)
  save(claudeFile('b'), jsonl(...lines.map(line => ({ ...line, sessionId: 'b' })), claudeAnswer('b', 'm3', noon + 5, {})))
  await counted(usage => {
    assert.equal(total(usage), alone / 2 * 3, 'só a resposta nova soma')
    assert.equal(usage.detail('claude', 'b').models[0].tokens.calls, 3, 'a cópia mostra tudo o que há nela')
    assert.equal(usage.detail('claude', 'a').models[0].tokens.calls, 2)
  })
})

test('Claude: o que os ajudantes gastam entra na conversa, sem mudar o modelo nem o contexto dela', async () => {
  save(claudeFile('a'), jsonl(claudeRequest('a', noon), claudeAnswer('a', 'm1', noon + 1, {}), claudeRequest('a', noon + 100), claudeAnswer('a', 'm2', noon + 101, {})))
  save('.claude/projects/-casa-app/a/subagents/agent-1.jsonl', jsonl(claudeAnswer('a', 'h1', noon + 50, { model: 'claude-haiku-5-5', side: true, output: 77 })))
  await counted(usage => {
    const found = usage.summary('claude', 'a')!, { turns, turnsTotal } = usage.detail('claude', 'a')
    assert.equal(found.used?.model, 'claude-opus-5-6')
    assert.equal(found.usage.contextTokens, 1230)
    assert.equal(found.usage.outputTokens, 20 + 20 + 77)
    assert.equal(turnsTotal, 2)
    assert.deepEqual(turns.map(turn => [turn.tokens.calls, turn.helpers.output]), [[1, 0], [1, 77]], 'o mais novo primeiro')
  })
})

test('só o que é novo é lido, e uma linha pela metade espera o resto', async () => {
  const path = save(claudeFile('a'), jsonl(claudeAnswer('a', 'm1', noon, {})))
  await counted(async (usage, changed) => {
    changed.length = 0
    await usage.scan()
    assert.deepEqual(changed, [], 'nada mudou')
    const line = JSON.stringify(claudeAnswer('a', 'm2', noon + 1, {}))
    appendFileSync(path, line.slice(0, 80))
    await usage.scan()
    assert.equal(usage.detail('claude', 'a').models[0].tokens.calls, 1)
    appendFileSync(path, line.slice(80) + '\n')
    await usage.touch('claude', 'a')
    assert.equal(usage.detail('claude', 'a').models[0].tokens.calls, 2)
    assert.equal(usage.summary('claude', 'a')!.usage.outputTokens, 40)
  })
  // Another start goes on from where this one stopped.
  await counted((usage, changed) => { assert.deepEqual(changed, []); assert.equal(usage.detail('claude', 'a').models[0].tokens.calls, 2) })
})

test('o histórico antigo só é lido quando alguém abre a conversa', async () => {
  const path = save(claudeFile('velha'), jsonl(claudeAnswer('velha', 'm1', Date.now() - 60 * DAY, {})))
  utimesSync(path, new Date(Date.now() - 60 * DAY), new Date(Date.now() - 60 * DAY))
  await counted(async usage => {
    assert.equal(usage.summary('claude', 'velha'), null)
    await usage.touch('claude', 'velha')
    assert.equal(usage.summary('claude', 'velha')!.used?.model, 'claude-opus-5-6')
    assert.equal(total(usage), 0, 'fora dos 30 dias')
  })
})

test('um arquivo de contagem ilegível é refeito em vez de derrubar o serviço', async () => {
  save(claudeFile('a'), jsonl(claudeAnswer('a', 'm1', noon, {})))
  save('usage.db', 'isto não é um banco de dados, e tem mais de cem bytes para o SQLite tentar ler o cabeçalho e recusar o arquivo inteiro')
  assert.equal(await counted(total), 1230)
})

const A = '00000000-0000-4000-8000-00000000000a', B = '00000000-0000-4000-8000-00000000000b', C = '00000000-0000-4000-8000-00000000000c'
const rollout = (id: string, at: number) => '.codex/sessions/2026/12/26/rollout-' + new Date(at).toISOString().slice(0, 19).replaceAll(':', '-') + '-' + id + '.jsonl'

test('Codex: a entrada separa o cache, a contagem repetida não soma, e o modelo é o do último turno', async () => {
  save(rollout(A, noon), jsonl(...codexLines(A, noon, [{ model: 'gpt-a', effort: 'low', last: [100, 40, 10] }, { model: 'gpt-b', effort: 'high', last: [200, 150, 20], again: true }])))
  await counted(usage => {
    assert.deepEqual(month(usage).map(row => [row.model, row.today] as const).sort(), [
      ['gpt-a', { input: 60, cacheRead: 40, cacheWrite: 0, output: 10, calls: 1 }], ['gpt-b', { input: 50, cacheRead: 150, cacheWrite: 0, output: 20, calls: 1 }]])
    const { used, usage: sum } = usage.summary('codex', A)!
    assert.deepEqual([used?.model, used?.effort, sum.contextTokens, sum.contextWindow], ['gpt-b', 'high', 220, 272_000])
  })
})

test('Codex: cópia, e cópia da cópia, não dobram o uso, mesmo lidas antes da original', async () => {
  const first = [{ model: 'gpt-a', last: [100, 0, 10] }], old = Date.now() - 50 * DAY
  const original = save(rollout(A, old), jsonl(...codexLines(A, old, first)))
  utimesSync(original, new Date(old), new Date(old))
  // A copy is written again with the time of the copy.
  save(rollout(B, noon), jsonl(...codexLines(B, noon, [...first, { model: 'gpt-a', last: [300, 0, 30] }], A)))
  save(rollout(C, noon + 9), jsonl(...codexLines(C, noon + 9, [...first, { model: 'gpt-a', last: [300, 0, 30] }, { model: 'gpt-a', last: [500, 0, 50] }], B)))
  await counted(usage => {
    assert.equal(total(usage), 330 + 550, 'a parte antiga é de 50 dias atrás, e a do meio conta uma vez')
    assert.equal(usage.detail('codex', C).models[0].tokens.calls, 3)
  })
})

test('Antigravity: modelo, esforço, janela e contagem vêm do banco da conversa', async () => {
  const file = save('.gemini/antigravity-cli/conversations/conv-1.db', ''), db = new DatabaseSync(file)
  db.exec('CREATE TABLE steps (idx INTEGER, step_type INTEGER, metadata BLOB); CREATE TABLE gen_metadata (idx INTEGER, data BLOB)')
  const at = Math.floor(noon / 1000), step = (idx: number, type: number, answer?: string) => db.prepare('INSERT INTO steps VALUES (?, ?, ?)').run(idx, type, bytes([1, [[1, at + idx]]], ...(answer ? [[9, [[11, answer]]] as const] : [])))
  const answer = (idx: number, id: string, label: string) => db.prepare('INSERT INTO gen_metadata VALUES (?, ?)').run(idx, bytes([1, [[4, [[2, 100], [3, 20], [5, 400], [11, id]]], [9, [[10, [[1, 640], [4, 512_000]]]]], [19, 'gemini-x-' + /\((\w+)\)/.exec(label)![1].toLowerCase()], [21, label]]]))
  step(0, 14); step(1, 15, 'r1'); answer(0, 'r1', 'Gemini X (Medium)')
  const summaries = new DatabaseSync(join(home, '.gemini/antigravity-cli/conversation_summaries.db'))
  summaries.exec("CREATE TABLE conversation_summaries (conversation_id TEXT, workspace_uris TEXT); INSERT INTO conversation_summaries VALUES ('conv-1', '[\"file:///casa/app\"]')")
  summaries.close()
  await counted(async usage => {
    const { used, usage: sum } = usage.summary('antigravity', 'conv-1')!
    assert.deepEqual([used?.model, used?.label, used?.effort, sum.contextTokens, sum.contextWindow, sum.inputTokens, sum.cacheReadTokens], ['gemini-x', 'Gemini X', 'medium', 640, 512_000, 500, 400])
    assert.equal(month(usage)[0].cwd, '/casa/app')
    // The record of the answer may come before the step that has its time.
    answer(1, 'r2', 'Gemini X (High)')
    await usage.touch('antigravity', 'conv-1')
    assert.equal(usage.detail('antigravity', 'conv-1').models[0].tokens.calls, 1)
    step(2, 15, 'r2')
    await usage.touch('antigravity', 'conv-1')
    assert.deepEqual([usage.detail('antigravity', 'conv-1').models[0].tokens.calls, usage.summary('antigravity', 'conv-1')!.used?.effort], [2, 'high'])
  })
  db.close()
  copyFileSync(file, join(home, '.gemini/antigravity-cli/conversations/conv-2.db'))
  await counted(usage => assert.equal((month(usage)[0].month as Tokens).calls, 2, 'uma cópia do arquivo não soma de novo'))
})

test('Antigravity: um formato desconhecido não vira número', async () => {
  const db = new DatabaseSync(save('.gemini/antigravity-cli/conversations/conv-1.db', ''))
  db.exec('CREATE TABLE steps (idx INTEGER, step_type INTEGER, metadata BLOB); CREATE TABLE gen_metadata (idx INTEGER, data BLOB)')
  db.prepare('INSERT INTO gen_metadata VALUES (0, ?)').run(new Uint8Array([255, 255, 3, 9]))
  db.close()
  await counted(usage => { assert.equal(usage.summary('antigravity', 'conv-1'), null); assert.deepEqual(month(usage), []) })
  assert.deepEqual(modelName('Gemini Neon (XHigh)'), { label: 'Gemini Neon', effort: 'xhigh' })
  assert.deepEqual(modelName('Orchestrator (Neon)'), { label: 'Orchestrator (Neon)', effort: null })
})

test('limites do plano: só o que cada agente disse, e o motivo quando não disse', () => {
  const at = '2026-12-28T10:00:00Z', time = Date.parse(at)
  assert.deepEqual(claudeLimits({ rate_limits_available: true, rate_limits: { five_hour: { utilization: 12, resets_at: at }, seven_day: { utilization: 47, utilization_precise: 46.7, resets_at: at }, seven_day_opus: null, model_scoped: [{ display_name: 'Fable', utilization: null, resets_at: null }] } }).limits, [
    { id: '5h', window: '5h', used: 12, resetsAt: time }, { id: 'week', window: 'week', used: 46.7, resetsAt: time }, { id: 'week-fable', window: 'week', scope: 'Fable', used: null }])
  for (const answer of [undefined, {}, { rate_limits_available: false, rate_limits: null }, { rate_limits: { five_hour: null } }]) { const plan = claudeLimits(answer); assert.equal(plan.limits, null); assert.ok(plan.why) }
  assert.deepEqual(antigravityLimits(JSON.stringify({ command: { data: { groups: [{ name: 'Gemini Models', buckets: [{ id: 'g5', window: '5h', remaining_fraction: 0.75, reset_time: at }, { id: 'gw', window: 'weekly' }] }] } } })).limits, [
    { id: 'g5', window: '5h', scope: 'Gemini Models', used: 25, resetsAt: time }, { id: 'gw', window: 'week', scope: 'Gemini Models', used: null }])
  assert.equal(antigravityLimits('Please sign in').limits, null)
  assert.deepEqual(codexLimits({ rateLimits: { primary: { usedPercent: 30, windowDurationMins: 300, resetsAt: time / 1000 }, secondary: { usedPercent: 5, windowDurationMins: 10_080, resetsAt: null } } }).limits, [
    { id: 'codex-300', window: '5h', used: 30, resetsAt: time }, { id: 'codex-10080', window: 'week', used: 5 }])
  assert.equal(codexLimits(undefined).limits, null)
})

test('modelos do Claude: os da lista dele, com os esforços de cada um', () => {
  assert.deepEqual(claudeModels([
    { value: 'default', resolvedModel: 'claude-opus-5-6', displayName: 'Default (recommended)', supportsEffort: true, supportedEffortLevels: ['low', 'high'] },
    { value: 'claude-haiku-4-5', displayName: 'Haiku 4.5', overflow: true }, { displayName: 'sem id' }]), [
    { id: 'default', label: 'Padrão', resolved: 'claude-opus-5-6', efforts: ['low', 'high'] }, { id: 'claude-haiku-4-5', label: 'Haiku 4.5', efforts: [], more: true }])
  assert.deepEqual(claudeModels(undefined), [])
})
