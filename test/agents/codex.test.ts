import assert from 'node:assert/strict'
import { chmodSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { clearAgentCache, detectAgents, limitText, type Extra } from '../../src/agents.ts'
import { codexOutcome, codexTurn, probeCodex } from '../../src/codex.ts'
import type { Data } from '../../src/common.ts'
import { codexTool, plainCommand } from '../../src/messages.ts'
import { temporaryFolder } from '../temporary.ts'

/** A codex whose answers come from `script`, which sees every message and can use send, notice and ask. */
function fakeCodex(script: string) {
  const dir = temporaryFolder('otg-codex-test-'), log = join(dir, 'log')
  writeFileSync(join(dir, 'codex'), `#!${process.execPath}
if (process.argv[2] === '--version') { console.log('codex-cli 9'); process.exit() }
const fs = require('node:fs')
const send = message => console.log(JSON.stringify(message))
const notice = (method, params) => send({ method, params: { threadId: 't', ...params } })
const end = (status = 'completed', error = null) => notice('turn/completed', { turn: { id: 'v', status, error } })
let next = 0; const waiting = new Map()
const ask = (method, params) => new Promise(resolve => { const id = 'r' + ++next; waiting.set(id, resolve); send({ id, method, params: { threadId: 't', ...params } }) })
const say = (text, more = {}) => notice('item/completed', { item: { type: 'agentMessage', id: 'm' + ++next, text, ...more } })
let turns = 0
require('node:readline').createInterface({ input: process.stdin }).on('line', async line => {
  const m = JSON.parse(line)
  fs.appendFileSync(${JSON.stringify(log)}, line + '\\n')
  if (!m.method) return waiting.get(m.id)?.(m.result)
  const reply = result => send({ id: m.id, result })
  const known = { initialize: {}, 'account/read': { account: { type: 'chatgpt' }, requiresOpenaiAuth: true }, 'config/read': { config: { mcp_servers: { pessoal: { url: 'http://x' } } } },
    'thread/start': { thread: { id: 't' }, model: 'padrao', reasoningEffort: 'medium' }, 'thread/resume': { thread: { id: 't' }, model: 'padrao' }, 'turn/start': {} }
  if (m.method === 'turn/start') { turns++; reply({}); notice('turn/started', { turn: { id: 'v' } }) }
  ${script}
  else if (m.method in known && m.method !== 'turn/start') reply(known[m.method])
})`)
  chmodSync(join(dir, 'codex'), 0o755)
  const env = { PATH: dir + ':' + process.env.PATH, HOME: dir }
  return {
    dir, env, sent: (method: string): Data[] => readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)).filter(item => item.method === method).map(item => item.params),
    async turn(extra: Extra = {}, { text = 'oi', thread = null, policy = 'default', signal = new AbortController().signal, ask = async () => ({ option: 'accept' }) }: { text?: string; thread?: string | null; policy?: string; signal?: AbortSignal; ask?: (data: Data) => Promise<Data> } = {}) {
      const seen: Data = { events: [], todos: [], usage: [], outcome: [], titles: [], images: [], updates: [], asked: [] }
      let sequence = 0
      await codexTurn(dir, text, thread, signal, async data => { seen.asked.push(data); return ask(data) }, (role, text) => { seen.events.push([role, text]); return ++sequence }, () => {}, policy, undefined, {
        env, todos: list => seen.todos.push(list), usage: value => seen.usage.push(value), outcome: value => seen.outcome.push(value), onTitle: value => seen.titles.push(value),
        onImages: (id, images) => seen.images.push([id, images.length]), onToolUpdate: (at, tool) => seen.updates.push([at, tool]), ...extra,
      })
      return seen
    },
    close: () => rmSync(dir, { recursive: true, force: true }),
  }
}
const onTurn = (body: string) => `if (m.method === 'turn/start') { ${body} }`

test('modelo, esforço, modo e política vão nos pedidos do Codex', async () => {
  const codex = fakeCodex(onTurn('end()'))
  try {
    await codex.turn({ model: 'gpt-x', effort: 'high', mode: 'plan' })
    const [start] = codex.sent('thread/start'), [turn] = codex.sent('turn/start')
    assert.deepEqual([start.model, start.config.model_reasoning_effort, start.approvalPolicy, start.sandbox], ['gpt-x', 'high', 'on-request', 'workspace-write'])
    assert.deepEqual([turn.model, turn.effort, turn.collaborationMode], ['gpt-x', 'high', { mode: 'plan', settings: { model: 'gpt-x', reasoning_effort: 'high', developer_instructions: null } }])
    await codex.turn({ model: 'gpt-y' }, { thread: 't', policy: 'review' })
    const [resumed] = codex.sent('thread/resume')
    assert.deepEqual([resumed.threadId, resumed.model, resumed.approvalPolicy, codex.sent('turn/start')[1].collaborationMode.mode], ['t', 'gpt-y', 'untrusted', 'default'])
  } finally { codex.close() }
})

test('sem pedir permissão o Codex sai do isolamento, mas nunca em um card', async () => {
  const codex = fakeCodex(onTurn('end()'))
  try {
    await codex.turn({ mode: 'bypassPermissions' })
    await codex.turn({ mode: 'bypassPermissions', policy: 'review' })
    await codex.turn({ mode: 'bypassPermissions', policy: 'build' })
    assert.deepEqual(codex.sent('thread/start').map(item => [item.approvalPolicy, item.sandbox]), [['never', 'danger-full-access'], ['on-request', 'read-only'], ['on-request', 'workspace-write']])
  } finally { codex.close() }
})

test('em card o revisor só lê, o MCP do card entra e os pessoais ficam de fora', async () => {
  const codex = fakeCodex(onTurn('end()'))
  const mcpServers = { otg: { type: 'http', url: 'http://127.0.0.1:1/mcp', headers: { Authorization: 'Bearer x' } } }
  try {
    await codex.turn({ policy: 'review', mcpServers })
    await codex.turn({ policy: 'build', mode: 'auto', mcpServers })
    const [review, build] = codex.sent('thread/start')
    assert.deepEqual([review.sandbox, build.sandbox, build.approvalPolicy], ['read-only', 'workspace-write', 'on-request'])
    assert.deepEqual(review.config.mcp_servers, { pessoal: { enabled: false }, otg: { url: 'http://127.0.0.1:1/mcp', http_headers: { Authorization: 'Bearer x' }, default_tools_approval_mode: 'approve' } })
  } finally { codex.close() }
})

test('plano, uso, título, saída, diff e imagem do Codex aparecem na conversa', async () => {
  const codex = fakeCodex(onTurn(`
    notice('turn/plan/updated', { plan: [{ step: 'Ler', status: 'completed' }, { step: 'Criar', status: 'inProgress' }] })
    notice('thread/name/updated', { threadName: 'Cria a tela de vendas' })
    notice('thread/tokenUsage/updated', { tokenUsage: { total: { totalTokens: 9, inputTokens: 7, outputTokens: 2 }, last: { totalTokens: 5 }, modelContextWindow: 100 } })
    const command = { type: 'commandExecution', id: 'c', command: "/bin/bash -lc 'npm test'", status: 'inProgress' }
    notice('item/started', { item: command }); notice('item/completed', { item: { ...command, status: 'failed', aggregatedOutput: '1 falhou', exitCode: 1 } })
    const change = { type: 'fileChange', id: 'f', status: 'inProgress', changes: [{ path: 'a.ts', kind: { type: 'update' }, diff: '@@ -1 +1 @@\\n-a\\n+b\\n' }] }
    notice('item/started', { item: change }); notice('item/completed', { item: { ...change, status: 'completed' } })
    const print = { type: 'mcpToolCall', id: 'p', server: 'web', tool: 'print', arguments: {}, status: 'inProgress' }
    notice('item/started', { item: print }); notice('item/completed', { item: { ...print, status: 'completed', result: { content: [{ type: 'image', mimeType: 'image/png', data: 'eA==' }] } } })
    notice('item/started', { threadId: 'ajudante', item: { ...command, id: 'x' } })
    say('Pronto.'); end()`))
  try {
    const seen = await codex.turn()
    assert.deepEqual(seen.todos, [[{ text: 'Ler', state: 'completed' }, { text: 'Criar', state: 'in_progress' }]])
    assert.deepEqual(seen.usage, [{ contextTokens: 5, contextWindow: 100, inputTokens: 7, outputTokens: 2 }])
    assert.deepEqual(seen.titles, ['Cria a tela de vendas'])
    assert.deepEqual(seen.events, [['tool', 'Comando: npm test'], ['tool', 'Editar: a.ts'], ['tool', 'print'], ['assistant', 'Pronto.']])
    const tools = seen.updates.map(([, tool]: [number, Data]) => tool)
    assert.deepEqual([tools[0].input, tools[0].output, tools[0].state], ['npm test', '1 falhou', 'error'])
    assert.deepEqual(tools[1].diff, [{ path: 'a.ts', added: 1, removed: 1, patch: '@@ -1 +1 @@\n-a\n+b' }])
    assert.deepEqual(seen.images, [['p', 1]])
    assert.deepEqual(seen.outcome, [{ situation: 'done' }])
    const sql = codexTool({ type: 'fileChange', changes: [{ path: 'a.sql', kind: { type: 'update' }, diff: '--- a.sql\n+++ a.sql\n@@ -1 +0,0 @@\n--- comentário\n' }] }, '', true).diff![0]
    assert.deepEqual([sql.removed, sql.patch], [1, '@@ -1 +0,0 @@\n--- comentário'])
    assert.deepEqual(codexTool({ type: 'fileChange', changes: [{ path: 'n', kind: { type: 'add' }, diff: 'um\n' }] }, '', true).diff, [{ path: 'n', added: 1, removed: 0, patch: '@@ -0,0 +1,1 @@\n+um' }])
  } finally { codex.close() }
})

test('resposta cortada do Codex fica na conversa, e comando recusado não é falha', async () => {
  const codex = fakeCodex(onTurn(`
    const command = { type: 'commandExecution', id: 'c', command: 'npm test', status: 'inProgress' }
    notice('item/started', { item: command }); notice('item/completed', { item: { ...command, status: 'declined' } })
    notice('item/agentMessage/delta', { itemId: 'm', delta: 'A soma é ' }); notice('item/agentMessage/delta', { itemId: 'm', delta: 'qua' }); end('interrupted')`))
  try {
    const seen = await codex.turn()
    assert.deepEqual(seen.events.at(-1), ['assistant', 'A soma é qua'])
    assert.deepEqual([seen.updates[0][1].state, seen.updates[0][1].unfinished], ['error', true])
  } finally { codex.close() }
})

test('permissão mostra o comando sem o shell e a da conversa vale só para ele', async () => {
  const codex = fakeCodex(onTurn(`
    const request = command => ask('item/commandExecution/requestApproval', { itemId: 'c', command })
    notice('item/started', { item: { type: 'fileChange', id: 'f', status: 'inProgress', changes: [{ path: '/p/a.ts', kind: { type: 'add' }, diff: 'x' }] } })
    const given = [await request("/bin/bash -lc 'npm test'"), await request("/bin/bash -lc 'npm test'"), await request("/bin/bash -lc 'rm x'"), await ask('item/fileChange/requestApproval', { itemId: 'f' })]
    say(given.map(item => item.decision).join()); end()`))
  const kept = new Set<string>()
  try {
    const seen = await codex.turn({ grants: { has: key => kept.has(key), add: key => void kept.add(key), list: () => [...kept] } }, { ask: async data => ({ option: data.summary === 'rm x' ? 'decline' : 'acceptForSession' }) })
    assert.deepEqual(seen.asked.map((data: Data) => data.summary), ['npm test', 'rm x', '/p/a.ts'])
    assert.equal(seen.events.at(-1)[1], 'accept,accept,decline,accept')
    assert.deepEqual([...kept], ['codex:cmd:npm test', 'codex:file:/p/a.ts'])
    assert.equal(plainCommand("/bin/bash -lc 'echo '\\''a'\\'''"), "echo 'a'")
    assert.equal(plainCommand('bash script.sh'), 'bash script.sh')
  } finally { codex.close() }
})

test('sair do isolamento é outra permissão: a da conversa não vale para ela', async () => {
  const codex = fakeCodex(onTurn(`
    const request = more => ask('item/commandExecution/requestApproval', { kind: 'command', itemId: 'c', command: "/bin/bash -lc 'npm test'", proposedExecpolicyAmendment: ['npm', 'test'], ...more })
    const given = [await request({}), await request({ approvalId: 'sandbox-retry:1', reason: 'command failed; retry without sandbox?' }), await request({}), await request({ reason: 'Preciso da rede.' }), await request({ kind: 'writeStdin', approvalId: 'x' })]
    say(given.map(item => item.decision).join()); end()`))
  const kept = new Set<string>()
  try {
    const seen = await codex.turn({ grants: { has: key => kept.has(key), add: key => void kept.add(key), list: () => [...kept] } }, { ask: async data => ({ option: /fora/.test(data.title) ? 'decline' : data.options.some((item: Data) => item.id === 'acceptForSession') ? 'acceptForSession' : 'accept' }) })
    assert.deepEqual(seen.asked.map((data: Data) => data.title), ['Codex quer executar um comando', 'O comando falhou no isolamento. Codex quer repetir fora dele', 'Codex quer executar um comando fora do isolamento', 'Codex quer digitar em um comando aberto'])
    assert.equal(seen.events.at(-1)[1], 'accept,decline,accept,decline,accept')
    assert.deepEqual([...kept], ['codex:cmd:npm test'])
    assert.deepEqual(seen.asked.map((data: Data) => [data.tool, data.options.map((item: Data) => item.kind).join()]), [['Comando', 'once,session,always,deny'], ['Comando', 'once,session,always,deny'], ['Comando', 'once,session,always,deny'], ['Terminal', 'once,deny']])
    assert.equal(seen.asked[0].options[2].label, 'Permitir sempre, fora do isolamento: npm test')
  } finally { codex.close() }
})

test('pergunta que não segura o turno espera a resposta e continua a conversa', async () => {
  const codex = fakeCodex(onTurn(`if (turns === 1) { say('Qual banco?', { delivery: 'async', questions: [{ title: 'Qual banco?', options: ['Postgres', 'SQLite'] }] }); end() } else { say('Certo.'); end() }`))
  try {
    const seen = await codex.turn({}, { ask: async data => { await new Promise(resolve => setTimeout(resolve, 100)); return { answers: { [data.questions[0].question]: 'SQLite' } } } })
    assert.deepEqual(seen.asked[0].questions, [{ question: 'Qual banco?', header: '', options: [{ label: 'Postgres', description: '' }, { label: 'SQLite', description: '' }] }])
    assert.equal(codex.sent('turn/start')[1].input[0].text, 'Qual banco?\nSQLite')
    assert.deepEqual([seen.events.at(-1), seen.outcome], [['assistant', 'Certo.'], [{ situation: 'done' }]])
  } finally { codex.close() }
})

test('fim do Codex separa interrupção, limite, login e erro', async () => {
  const failed = (codexErrorInfo: unknown, message = 'x') => ({ status: 'failed', error: { message, codexErrorInfo } }), resetsAt = Math.floor(Date.now() / 1000) + 3600
  assert.deepEqual(codexOutcome(failed('usageLimitExceeded'), { primary: { usedPercent: 100, resetsAt }, secondary: { usedPercent: 40, resetsAt: resetsAt + 9e5 } }), { situation: 'blocked', reason: limitText(resetsAt) })
  assert.match(codexOutcome(failed({ httpConnectionFailed: { httpStatusCode: 401 } })).reason!, /^Login vencido/)
  assert.equal(codexOutcome(failed('contextWindowExceeded')).situation, 'blocked')
  assert.equal(codexOutcome(failed('cyberPolicy')).reason, 'A IA recusou o pedido.')
  assert.equal(codexOutcome({ status: 'interrupted' }).situation, 'interrupted')
  assert.deepEqual(codexOutcome(failed(null, 'Falhou aqui')), { situation: 'error', reason: 'Falhou aqui' })

  const stuck = fakeCodex(`if (m.method === 'turn/start') { notice('item/started', { item: { type: 'commandExecution', id: 'c', command: 'sleep 9', status: 'inProgress' } }) } else if (m.method === 'turn/interrupt') { reply({}); end('interrupted') }`)
  try {
    const cancel = new AbortController()
    const seen = await stuck.turn({ activity: phase => { if (phase === 'tool') cancel.abort() } }, { signal: cancel.signal })
    assert.equal(seen.outcome[0].situation, 'interrupted')
    assert.equal(seen.updates[0][1].state, 'error', 'a ferramenta aberta não fica rodando')
    assert.equal(stuck.sent('turn/interrupt').length, 1)
  } finally { stuck.close() }

  const outside = fakeCodex(`if (m.method === 'account/read') reply({ account: null, requiresOpenaiAuth: true }); else if (m.method === 'turn/start') {}`)
  try { assert.match((await outside.turn()).outcome[0].reason, /Conecte a conta em Ajustes/) } finally { outside.close() }
  const dead = fakeCodex(onTurn('process.exit(3)'))
  try { assert.deepEqual((await dead.turn()).outcome, [{ situation: 'error', reason: 'O Codex parou antes de terminar.' }]) } finally { dead.close() }
})

test('o Codex só pode cuidar de cards depois que o isolamento é provado', async () => {
  const probe = (exec: string) => fakeCodex(`if (m.method === 'model/list') reply({ data: [{ model: 'gpt-x', displayName: 'GPT X', supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'ultra' }] }] })
  else if (m.method === 'command/exec') { const path = require('node:path'), at = m.params.cwd, write = m.params.sandboxPolicy.type === 'workspaceWrite'; ${exec} }`)
  const works = probe("if (write) fs.writeFileSync(path.join(at, 'prova'), ''); reply({ exitCode: 0, stdout: 'ok\\n', stderr: '' })")
  const leaks = probe("fs.writeFileSync(path.join(at, 'prova'), ''); fs.writeFileSync(path.join(at, '../fora'), ''); reply({ exitCode: 0, stdout: 'ok', stderr: '' })")
  const broken = probe("reply({ exitCode: 1, stdout: '', stderr: 'bwrap: Operation not permitted' })")
  const path = process.env.PATH
  try {
    assert.deepEqual(await probeCodex(works.env, true), { signedIn: true, reason: null, sandbox: true, models: [{ id: 'gpt-x', label: 'GPT X', efforts: ['low'] }], efforts: ['low'] })
    assert.equal((await probeCodex(leaks.env, true)).sandbox, false)
    assert.equal((await probeCodex(broken.env, true)).sandbox, false)
    process.env.PATH = broken.env.PATH
    const codex = (await detectAgents(true)).find(item => item.id === 'codex')!
    assert.deepEqual([codex.capabilities.ready, codex.capabilities.cards.coder, codex.capabilities.modes, codex.models.map(item => item.id)], [true, false, ['default', 'plan', 'bypassPermissions'], ['default', 'gpt-x']])
    assert.match(codex.capabilities.cards.reason!, /isolamento/)
  } finally { process.env.PATH = path; clearAgentCache(); for (const item of [works, leaks, broken]) item.close() }
})

test('compactar no Codex é um turno próprio, e o ponto escolhido vai na configuração da conversa', async () => {
  const codex = fakeCodex(`if (m.method === 'thread/compact/start') { reply({}); notice('turn/started', { turn: { id: 'v' } }); const item = { type: 'contextCompaction', id: 'k' }; notice('item/started', { item }); notice('item/completed', { item }); end() } else if (m.method === 'turn/start') end()`)
  try {
    const told: Data[] = [], doing: string[] = []
    const seen = await codex.turn({ compactAt: 90_000, onCompact: value => told.push(value), activity: phase => doing.push(phase) }, { text: '/compact', thread: 't' })
    assert.deepEqual([told, codex.sent('turn/start').length, codex.sent('thread/compact/start')], [[{ auto: false, before: 0 }], 0, [{ threadId: 't' }]])
    assert.ok(doing.includes('compacting'))
    assert.equal(codex.sent('thread/resume')[0]!.config.model_auto_compact_token_limit, 90_000)
    assert.equal(seen.outcome.at(-1).situation, 'done')
  } finally { codex.close() }
})

test('/review usa a revisão do próprio Codex, e o que ela achou entra na conversa', async () => {
  const codex = fakeCodex(`if (m.method === 'review/start') { reply({}); notice('turn/started', { turn: { id: 'v' } }); notice('item/started', { item: { type: 'enteredReviewMode', id: 'k', review: 'mudanças' } }); notice('item/completed', { item: { type: 'exitedReviewMode', id: 'k2', review: 'Divide por zero em a.ts:7' } }); end() }`)
  try {
    const seen = await codex.turn({}, { text: '/review base main', thread: 't' })
    assert.deepEqual([seen.events, codex.sent('turn/start').length, codex.sent('review/start')], [[['assistant', 'Divide por zero em a.ts:7']], 0, [{ threadId: 't', target: { type: 'baseBranch', branch: 'main' }, delivery: 'inline' }]])
  } finally { codex.close() }
})
