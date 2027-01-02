import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { clearAgentCache, detectAgents, relist, stopWatchingModels, watchModels, type AgentCapability } from '../../src/agents.ts'
import type { Data } from '../../src/common.ts'
import { keepListsIn } from '../../src/model-lists.ts'
import { hostApp, until } from '../host-app.ts'

/** A Claude Code that answers with these models, or with nothing. */
const fake: Data = { models: undefined, asked: 0 }
;(globalThis as Data).fakeModels = fake
registerHooks({ resolve: (name, context, next) => name !== '@anthropic-ai/claude-agent-sdk' ? next(name, context) : { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(`
  const fake = globalThis.fakeModels
  export const query = () => { fake.asked++; return { close() {}, setModel: async () => {}, getContextUsage: async () => ({ model: 'claude-opus-5-6', rawMaxTokens: 1000 }),
    supportedModels: async () => { if (!fake.models) throw new Error('ocupado'); return fake.models } } }`) } })

const LIST = 'gemini-x-high\\tGemini X (High)\\ngemini-x-low\\tGemini X (Low)\\n'
/** What "agy models" does is in the file "modo": lista, vazia or falha. Each question leaves a line in "perguntas". */
const agy = `D=$(dirname "$0"); [ "$1" = models ] || { echo 1.6; exit 0; }
echo x >> "$D/perguntas"
case "$(cat "$D/modo")" in lista) printf '${LIST}';; falha) echo "Error: network" >&2; exit 1;; esac`
const of = (list: AgentCapability[], id: string) => list.find(item => item.id === id)!
const ids = (item: AgentCapability) => item.models.map(model => model.id)

async function machine(programs: Record<string, string>, work: (dir: string, restart: () => void, mode: (name: string) => void) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), 'otg-modelos-')), { PATH, HOME, CODEX_HOME } = process.env
  for (const [name, body] of Object.entries(programs)) { writeFileSync(join(dir, name), '#!/bin/sh\n' + body + '\n'); chmodSync(join(dir, name), 0o755) }
  Object.assign(process.env, { PATH: dir + ':/usr/bin:/bin', HOME: dir })
  delete process.env.CODEX_HOME
  const restart = () => { clearAgentCache(); keepListsIn(join(dir, 'modelos.json')) }
  restart()
  try { await work(dir, restart, name => writeFileSync(join(dir, 'modo'), name)) } finally {
    Object.assign(process.env, { PATH, HOME, ...(CODEX_HOME ? { CODEX_HOME } : {}) })
    clearAgentCache()
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
}

test('quem nunca disse a lista vem com os modelos conhecidos, e diz que são eles', () => machine({ claude: 'echo 2.1', agy }, async (_dir, _restart, mode) => {
  mode('falha')
  fake.models = undefined
  for (const id of ['claude', 'antigravity']) {
    const found = of(await detectAgents(), id)
    assert.ok(found.models.length > 1, id + ' não se reduz ao Padrão')
    assert.equal(found.listing.from, 'known')
    assert.match(String(found.modelsReason), /quais modelos/)
  }
  const after = await relist('antigravity')
  assert.deepEqual([after.from, after.asking, after.error], ['known', false, 'O agente não conseguiu dizer quais modelos tem.'])
  const claude = await relist('claude')
  assert.deepEqual([claude.from, claude.error], ['known', 'O agente não conseguiu dizer quais modelos tem.'])
}))

test('a lista boa fica depois de uma falha, de uma resposta vazia e de o serviço reiniciar', () => machine({ claude: 'echo 2.1', agy }, async (dir, restart, mode) => {
  mode('lista')
  fake.models = [{ value: 'default', resolvedModel: 'claude-opus-5-6' }, { value: 'opus', displayName: 'Opus 5.6', resolvedModel: 'claude-opus-5-6' }]
  await detectAgents()
  assert.deepEqual([(await relist('antigravity')).from, (await relist('claude')).from], ['agent', 'agent'])
  const good = await detectAgents()
  assert.deepEqual([ids(of(good, 'antigravity')), ids(of(good, 'claude'))], [['default', 'gemini-x'], ['default', 'opus']])

  for (const name of ['falha', 'vazia']) {
    mode(name)
    fake.models = name === 'falha' ? undefined : []
    await relist('antigravity'); await relist('claude')
    const kept = await detectAgents()
    assert.deepEqual([ids(of(kept, 'antigravity')), ids(of(kept, 'claude'))], [['default', 'gemini-x'], ['default', 'opus']], name)
    assert.ok(of(kept, 'antigravity').listing.error && of(kept, 'claude').listing.error, 'a falha é dita: ' + name)
  }

  restart()
  const first = await detectAgents()
  for (const id of ['claude', 'antigravity']) assert.deepEqual([of(first, id).listing.from, of(first, id).modelsReason], ['saved', null], id + ' já na primeira resposta')
  assert.deepEqual([ids(of(first, 'antigravity')), ids(of(first, 'claude'))], [['default', 'gemini-x'], ['default', 'opus']])
  await relist('antigravity')
  assert.deepEqual(ids(of(await detectAgents(), 'antigravity')), ['default', 'gemini-x'], 'a falha depois de reiniciar não apaga')

  // A file cut in the middle is only a machine that never asked.
  writeFileSync(join(dir, 'modelos.json'), '{"antigravity":{"at":1,"mod')
  restart()
  assert.equal(of(await detectAgents(), 'antigravity').listing.from, 'known')
}))

test('a máquina pergunta de novo sozinha até o agente responder', () => machine({ agy }, async (dir, _restart, mode) => {
  mode('falha')
  await watchModels()
  assert.equal(of(await detectAgents(), 'antigravity').listing.from, 'known')
  const before = readFileSync(join(dir, 'perguntas'), 'utf8').length
  mode('lista')
  await until(async () => of(await detectAgents(), 'antigravity').listing.from === 'agent', 15_000)
  assert.ok(readFileSync(join(dir, 'perguntas'), 'utf8').length > before)
  assert.ok(existsSync(join(dir, 'modelos.json')), 'a lista foi para o disco')
  stopWatchingModels()
}))

test('o Codex que não responde mais continua com a conta e os modelos de antes, também depois de reiniciar', () => {
  const codex = `[ "$1" = --version ] && { echo 1; exit 0; }
exec ${process.execPath} "$(dirname "$0")/servidor.cjs"`
  return machine({ codex }, async (dir, restart) => {
    const serve = (body: string) => writeFileSync(join(dir, 'servidor.cjs'), `require('node:readline').createInterface({ input: process.stdin }).on('line', line => { const m = JSON.parse(line); const reply = result => console.log(JSON.stringify({ id: m.id, result })); ${body} })`)
    serve(`if (m.id === undefined) return; if (m.method === 'account/read') reply({ account: { type: 'x' } }); else if (m.method === 'model/list') reply({ data: [{ model: 'gpt-x', displayName: 'GPT X', supportedReasoningEfforts: [{ reasoningEffort: 'low' }] }] }); else reply({ exitCode: 1 })`)
    assert.deepEqual(ids(of(await detectAgents(), 'codex')), ['default', 'gpt-x'])
    serve('process.exit(3)')
    restart()
    const after = of(await detectAgents(true), 'codex')
    assert.deepEqual([ids(after), after.listing.from], [['default', 'gpt-x'], 'saved'])
    assert.ok(after.listing.error)
  })
})

test('a tela pede para tentar de novo, e a resposta diz de onde veio a lista', async () => {
  const app = hostApp()
  try {
    const { status, body } = await app.call('POST', 'agents', { action: 'models', agent: 'antigravity' })
    assert.equal(status, 200)
    assert.equal(body.agent, 'antigravity')
    assert.ok(['agent', 'known'].includes(body.listing.from) && body.listing.asking === false)
    assert.equal((await app.call('POST', 'agents', { action: 'models', agent: 'outro' })).status, 400)
  } finally { app.close(); clearAgentCache() }
})

test('o serviço iniciado por SSH usa o login do Antigravity feito na tela', () => machine({
  // Like the real one: in an SSH session it looks for the login in another place, and does not find it.
  agy: '[ "$1" = models ] || { echo 1.6; exit 0; }; [ -z "$SSH_CONNECTION$SSH_CLIENT$SSH_TTY" ] || { echo "Error: Please sign in to view available models." >&2; exit 1; }; printf "gemini-x-high\\tGemini X (High)\\n"',
}, async () => {
  const marks = { SSH_CONNECTION: '192.0.2.1 50000 192.0.2.2 22', SSH_CLIENT: '192.0.2.1 50000 22', SSH_TTY: '/dev/pts/9' }, before = Object.keys(marks).map(key => [key, process.env[key]] as const)
  Object.assign(process.env, marks)
  try {
    assert.equal((await relist('antigravity')).from, 'agent')
    const agy = of(await detectAgents(true), 'antigravity')
    assert.deepEqual([agy.capabilities.ready, ids(agy)], [true, ['default', 'gemini-x']])
  } finally { for (const [key, value] of before) if (value === undefined) delete process.env[key]; else process.env[key] = value }
}))
