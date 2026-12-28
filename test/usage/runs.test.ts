import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { hostApp, until } from '../host-app.ts'
import { codexLines, jsonl } from './samples.ts'

const HISTORY = '00000000-0000-4000-8000-00000000000a'
/** A Codex that keeps the model of the conversation when it is not told another one, as the real one does. "espera" keeps the turn open until the file "pode" appears. */
const codex = (path: string) => `const fs = require('node:fs'), send = m => console.log(JSON.stringify(m));
const read = (name, other) => { try { return JSON.parse(fs.readFileSync(${JSON.stringify(path)} + '/' + name, 'utf8')) } catch { return other } };
const levels = list => list.map(reasoningEffort => ({ reasoningEffort }));
const MODELS = [['gpt-a', ['low', 'medium', 'high']], ['gpt-b', ['low', 'high']], ['gpt-c', ['low', 'medium', 'high']], ['sem-esforco', []]];
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const m = JSON.parse(line), p = m.params, ok = result => send({ id: m.id, result });
  if (m.method === 'initialize') ok({});
  if (m.method === 'account/read') ok({ account: { type: 'chatgpt' } });
  if (m.method === 'model/list') ok({ data: MODELS.map(([model, list], at) => ({ id: model, model, displayName: model.toUpperCase(), supportedReasoningEfforts: levels(list), isDefault: at === 0 })) });
  if (m.method === 'config/read') ok({ config: read('codex-config.json', {}) });
  if (m.method === 'command/exec') ok({ exitCode: 1, stdout: '', stderr: '' });
  if (m.method === 'thread/start') ok({ thread: { id: 'thr-1' } });
  if (m.method === 'thread/resume') ok({ thread: { id: p.threadId } });
  if (m.method !== 'turn/start') return;
  const kept = read('codex-thread.json', ['gpt-a', null]), now = [p.model ?? kept[0], p.effort ?? kept[1]];
  fs.writeFileSync(${JSON.stringify(join(path, 'codex-thread.json'))}, JSON.stringify(now));
  fs.appendFileSync(${JSON.stringify(join(path, 'codex-turns'))}, JSON.stringify(now) + '\\n');
  ok({});
  const text = p.input[0].text;
  if (text.includes('contexto')) send({ method: 'thread/tokenUsage/updated', params: { tokenUsage: { last: { totalTokens: 160000 } } } });
  const end = () => { send({ method: 'item/completed', params: { item: { type: 'agentMessage', text: 'Feito.' } } }); send({ method: 'turn/completed', params: { turn: { status: 'completed' } } }) };
  if (!text.includes('espera')) return end();
  const timer = setInterval(() => { if (fs.existsSync(${JSON.stringify(join(path, 'pode'))})) { clearInterval(timer); end() } }, 15);
});`
const app = (more: Data = {}, before: (path: string) => void = () => {}) => hostApp({ config: more, before(path) {
  writeFileSync(join(path, 'codex.cjs'), codex(path))
  writeFileSync(join(path, 'codex'), '#!/bin/sh\n[ "$1" = --version ] && { echo codex-cli 1.0.0; exit 0; }\nexec "' + process.execPath + '" "' + join(path, 'codex.cjs') + '" "$@"\n', { mode: 0o700 })
  before(path)
} })
type App = ReturnType<typeof app>
const turns = (a: App) => existsSync(join(a.path, 'codex-turns')) ? readFileSync(join(a.path, 'codex-turns'), 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
const start = async (a: App, body: Data) => {
  // The screens always ask for the lists first.
  await a.call('GET', 'inventory')
  return String((await a.call('POST', 'start', { project: 'otg', agent: 'codex', text: 'um', ...body })).body.session.id)
}
const say = async (a: App, session: string, body: Data) => (await a.call('POST', 'message', { session, text: 'mais', ...body }))
const detail = async (a: App, id: string) => (await a.call('GET', 'sessions/' + id, {}, { query: { full: '1' } })).body

test('Padrão em uma conversa que já existe chega ao Codex com o nome do modelo, e o da configuração vence o recomendado', async () => {
  const a = app()
  try {
    const id = await start(a, { model: 'gpt-b', effort: 'high' })
    await a.line(id, 'done')
    assert.deepEqual((await say(a, id, { model: 'default', effort: 'low' })).body.session.model, 'gpt-a')
    await a.line(id, 'done')
    writeFileSync(join(a.path, 'codex-config.json'), JSON.stringify({ model: 'gpt-c' }))
    await say(a, id, { model: 'default', effort: 'low' })
    await a.line(id, 'done')
    assert.deepEqual(turns(a), [['gpt-b', 'high'], ['gpt-a', 'low'], ['gpt-c', 'low']])
  } finally { a.close() }
})

test('a lista diz o que é o Padrão do Codex, com os esforços dele, e o projeto que escolhe o próprio modelo é marcado', async () => {
  const a = app({}, path => {
    writeFileSync(join(path, 'codex-config.json'), JSON.stringify({ model: 'gpt-b', model_reasoning_effort: 'low' }))
    mkdirSync(join(path, 'projeto', '.claude'), { recursive: true })
    writeFileSync(join(path, 'projeto', '.claude', 'settings.json'), '{"permissions":{}}')
  })
  try {
    const { agents, projects } = (await a.call('GET', 'inventory')).body
    assert.deepEqual(agents.find((item: Data) => item.id === 'codex').models[0], { id: 'default', label: 'Padrão', resolved: 'gpt-b', efforts: ['low', 'high'], defaultEffort: 'low' })
    assert.equal('ownDefault' in projects[0], false)
    writeFileSync(join(a.project, '.claude', 'settings.local.json'), '{"model": "haiku"}')
    assert.deepEqual((await a.call('GET', 'inventory')).body.projects[0].ownDefault, ['claude'])
  } finally { a.close() }
})

test('Padrão sem um nome conhecido é recusado com o motivo, em vez de seguir calado com o modelo de antes', async () => {
  const a = app()
  try {
    const id = await start(a, { agent: 'antigravity', model: 'neon' })
    await a.line(id, 'done')
    const refused = await say(a, id, { model: 'default' })
    assert.deepEqual([refused.status, a.store.get(id).model], [409, 'neon'])
    assert.match(refused.body.error, /modelo padrão/)
  } finally { a.close() }
})

test('cada mensagem da fila sai com o modelo e o esforço com que foi enviada; sem escolha, com os da anterior', async () => {
  const a = app()
  try {
    const id = await start(a, { text: 'um espera', model: 'gpt-a', effort: 'low' })
    await until(() => turns(a).length === 1)
    await say(a, id, { text: 'dois', model: 'gpt-b', effort: 'low' })
    await say(a, id, { text: 'tres', model: 'gpt-c', effort: 'high' })
    await say(a, id, { text: 'quatro' })
    const { queue, session } = await detail(a, id)
    assert.deepEqual(queue.map((item: Data) => item.run), [{ model: 'gpt-b', effort: 'low' }, { model: 'gpt-c', effort: 'high' }, { model: 'gpt-c', effort: 'high' }])
    assert.equal(session.model, 'gpt-a', 'a resposta em andamento segue com o dela')
    writeFileSync(join(a.path, 'pode'), '')
    await until(() => turns(a).length === 4)
    assert.deepEqual(turns(a), [['gpt-a', 'low'], ['gpt-b', 'low'], ['gpt-c', 'high'], ['gpt-c', 'high']])
    await a.line(id, 'done')
  } finally { a.close() }
})

test('modelo sem ajuste de esforço não herda o de antes, e um nível que ele não tem desce para o mais perto', async () => {
  const a = app()
  try {
    const id = await start(a, { model: 'gpt-c', effort: 'medium' })
    await a.line(id, 'done')
    assert.deepEqual((await say(a, id, { model: 'gpt-b' })).body.session.effort, 'low')
    await a.line(id, 'done')
    assert.deepEqual((await say(a, id, { model: 'sem-esforco' })).body.session.effort, null)
    await a.line(id, 'done')
    const other = await start(a, { model: 'sem-esforco', effort: 'high' })
    assert.equal((await a.line(other, 'done')).effort, null)
  } finally { a.close() }
})

test('enquanto a IA responde, o uso do turno anterior não passa por cima do que o histórico diz', async () => {
  const at = Date.now() - 120_000
  const a = app({ usage: true }, path => {
    const folder = join(path, '.codex', 'sessions', '2026', '12', '26')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'rollout-2026-12-26T10-00-00-' + HISTORY + '.jsonl'), jsonl(...codexLines(HISTORY, at, [{ model: 'gpt-b', effort: 'low', last: [149_000, 0, 1000] }])))
  })
  try {
    const { id } = a.store.create('otg', 'codex', 'Conversa', HISTORY)
    a.store.setExecutionOptions(id, 'gpt-b', 'low')
    a.store.patch(id, { usage: JSON.stringify({ contextTokens: 90_000, contextWindow: 1_000_000, inputTokens: 5, costUsd: 2 }) })
    const seen = await until(async () => { const { usage } = await detail(a, id); return usage.contextTokens === 150_000 && usage })
    assert.deepEqual([seen.contextWindow, seen.inputTokens], [272_000, 149_000])
    await say(a, id, { text: 'espera' })
    await until(() => turns(a).length === 1)
    assert.deepEqual((await detail(a, id)).usage, seen, 'nada foi dito ainda neste turno')
    writeFileSync(join(a.path, 'pode'), '')
    await a.line(id, 'done')
    // What the turn does tell is newer than the history.
    writeFileSync(join(a.path, 'codex-turns'), '')
    rmSync(join(a.path, 'pode'))
    await say(a, id, { text: 'contexto espera' })
    const during = await until(async () => { const { usage } = await detail(a, id); return usage.contextTokens === 160_000 && usage })
    assert.deepEqual([during.contextWindow, during.inputTokens, during.costUsd], [272_000, 149_000, 2])
    const told = a.items.findLast(item => item.type === 'usage' && item.session === id)!.usage
    assert.deepEqual([told.contextTokens, told.contextWindow], [160_000, 272_000])
    writeFileSync(join(a.path, 'pode'), '')
    await a.line(id, 'done')
  } finally { a.close() }
})
