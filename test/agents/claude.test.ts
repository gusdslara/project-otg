import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { claudeFailure, claudeOutcome, claudeTurn, claudeUpdates, limitText, usableTitle, type Extra } from '../../src/agents.ts'
import type { Data } from '../../src/common.ts'
import { ownerText, finishTool, resultImages, TodoTracker } from '../../src/messages.ts'
import { workingText } from '../../src/situation.ts'

// The SDK is replaced before the first turn asks for it; each test says what the agent does.
const fake: { run: (options: Data) => AsyncGenerator<Data>; saved: Data[]; info?: Data } = { run: async function* () {}, saved: [] }
;(globalThis as Data).fakeClaude = fake
registerHooks({ resolve: (name, context, next) => name !== '@anthropic-ai/claude-agent-sdk' ? next(name, context) : { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(`
  const fake = globalThis.fakeClaude
  export const query = ({ options }) => Object.assign(fake.run(options), { close() {} })
  export const getSessionMessages = async () => fake.saved
  export const getSessionInfo = async () => fake.info`) } })

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const use = (id: string, name: string, input: Data): Data => ({ type: 'assistant', session_id: 's', message: { content: [{ type: 'tool_use', id, name, input }] } })
const done = (id: string, content: unknown = 'ok', detail?: Data): Data => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content }] }, tool_use_result: detail })
const success: Data = { type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', terminal_reason: 'completed', result: 'ok' }

async function turn(run: (options: Data) => AsyncGenerator<Data>, extra: Extra = {}, resume: string | null = null, signal = new AbortController(), ask: (data: Data) => Promise<Data> = async () => ({ option: 'allow' })) {
  fake.run = run
  const seen: Data = { events: [], todos: [], usage: [], outcome: [], titles: [], images: [], updates: [] }
  let sequence = 0
  await claudeTurn('/tmp', 'oi', resume, signal, ask, (role, text) => { seen.events.push([role, text]); return ++sequence }, () => {}, undefined, {
    todos: list => seen.todos.push(list), usage: value => seen.usage.push(value), outcome: value => seen.outcome.push(value), onTitle: value => seen.titles.push(value),
    onImages: (id, images) => seen.images.push([id, images.length, images[0].mime]), onToolUpdate: (at, tool) => seen.updates.push([at, tool.state]), ...extra,
  })
  return seen
}

test('lista de tarefas usa os números do Claude Code e continua no turno seguinte', async () => {
  let allowed: string[] = []
  const first = [use('a', 'TaskCreate', { subject: 'Somar' }), use('b', 'TaskCreate', { subject: 'Dividir' })]
  const answers = [done('a', 'ok', { task: { id: '7', subject: 'Somar' } }), done('b', 'ok', { task: { id: '8', subject: 'Dividir' } })]
  const seen = await turn(async function* (options) { allowed = options.allowedTools; yield* first; yield* answers; yield use('c', 'TaskUpdate', { taskId: '7', status: 'completed' }); yield success })
  assert.deepEqual(['TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet'].filter(name => !allowed.includes(name)), [], 'sem isto o modelo não recebe as ferramentas')
  assert.deepEqual(seen.todos.at(-1), [{ text: 'Somar', state: 'completed' }, { text: 'Dividir', state: 'pending' }])

  fake.saved = [...first, ...answers, use('c', 'TaskUpdate', { taskId: '7', status: 'completed' }), done('c')].map(row => ({ ...row, timestamp: '2026-01-01T00:00:00Z' }))
  const second = await turn(async function* () { yield use('d', 'TaskUpdate', { taskId: '8', status: 'in_progress' }); yield done('d'); yield success }, {}, 's')
  assert.deepEqual(second.todos.at(-1), [{ text: 'Somar', state: 'completed' }, { text: 'Dividir', state: 'in_progress' }])
  fake.saved = []
})

test('criação recusada sai da lista e TaskList corrige o que faltava', () => {
  const tracker = new TodoTracker()
  tracker.use('TaskCreate', { subject: 'um' }, 'x')
  assert.deepEqual(tracker.result('x', 'TaskCreate', undefined, true), [])
  assert.deepEqual(tracker.result('y', 'TaskList', { tasks: [{ id: '3', subject: 'três', status: 'in_progress' }] }), [{ text: 'três', state: 'in_progress' }])
})

test('uso é o total da conversa, sem pedir soma a quem recebe', async () => {
  const seen = await turn(async function* () { yield { ...success, total_cost_usd: 0.5, modelUsage: { haiku: { inputTokens: 10, cacheReadInputTokens: 5, outputTokens: 3, contextWindow: 200_000 } } } })
  assert.deepEqual(seen.usage, [{ contextWindow: 200_000, inputTokens: 15, cacheReadTokens: 5, cacheWriteTokens: 0, outputTokens: 3, costUsd: 0.5 }])
})

test('a janela é a do modelo da última resposta, e não a maior entre os que a conversa já usou', async () => {
  const answer = (model: string, helper?: string): Data => ({ type: 'assistant', session_id: 's', parent_tool_use_id: helper, message: { model, usage: { input_tokens: 90 }, content: [{ type: 'text', text: 'ok' }] } })
  const modelUsage = { 'claude-opus-5-6[1m]': { contextWindow: 1_000_000 }, 'claude-haiku-4-5': { contextWindow: 200_000 } }
  const seen = await turn(async function* () { yield answer('claude-haiku-4-5'); yield answer('claude-opus-5-6', 'ajudante'); yield { ...success, modelUsage } })
  assert.equal(seen.usage.at(-1).contextWindow, 200_000)
  const other = await turn(async function* () { yield answer('claude-novo'); yield { ...success, modelUsage } })
  assert.equal(other.usage.at(-1).contextWindow, undefined, 'sem saber qual é, nenhuma é dita')
})

test('imagem devolvida por uma ferramenta é entregue com o id dela', async () => {
  const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } }
  const seen = await turn(async function* () { yield use('r', 'Read', { file_path: '/tmp/a.png' }); yield done('r', [image]); yield success })
  assert.deepEqual(seen.images, [['r', 1, 'image/png']])
  assert.equal(resultImages([{ type: 'image', mimeType: 'image/svg+xml', data: PNG }]).length, 0)
  assert.equal(finishTool({ id: 'r', name: 'Read', kind: 'read', title: '', state: 'running', startedAt: 0 }, { content: [image] }).output, '[imagem]')
})

test('arquivo do projeto aparece pelo caminho curto e a pergunta não aparece pelo nome da ferramenta', async () => {
  const asked: Data[] = [], use2 = [use('e', 'Edit', { file_path: '/tmp/loja/preco.js', old_string: 'a', new_string: 'b' }), use('f', 'Read', { file_path: '/etc/hosts' }), use('g', 'AskUserQuestion', { questions: [] })]
  const seen = await turn(async function* (options) {
    yield* use2
    await options.canUseTool('Edit', { file_path: '/tmp/loja/preco.js' }, { toolUseID: 'e' })
    yield success
  }, {}, null, undefined, async data => { asked.push(data); return { option: 'allow' } })
  // The turn runs in /tmp: what is inside loses that part, what is outside keeps the whole address.
  assert.deepEqual(seen.events.filter(([role]: string[]) => role === 'tool').map(([, text]: string[]) => text), ['Edit: loja/preco.js', 'Read: /etc/hosts', 'Fez uma pergunta'])
  assert.equal(asked[0].summary, 'Edit: loja/preco.js')
  assert.match(asked[0].detail, /\/tmp\/loja\/preco\.js/, 'o endereço inteiro continua nos detalhes')
  assert.equal(workingText({ phase: 'tool', label: 'Fez uma pergunta' }), 'Pensando')
})

test('título só é aceito em português e quando não repete o pedido', async () => {
  fake.info = { summary: 'Corrige o login sem internet', firstPrompt: 'o login não abre' }
  assert.deepEqual((await turn(async function* () { yield { ...success, session_id: 's' } })).titles, ['Corrige o login sem internet'])
  fake.info = { summary: 'o login não abre', firstPrompt: 'o login não abre quando estou offline' }
  assert.deepEqual((await turn(async function* () { yield { ...success, session_id: 's' } })).titles, [])
  fake.info = undefined
  assert.equal(usableTitle('Fix the login screen'), undefined)
  assert.equal(usableTitle('Merge Agy Extensions Pull Request'), undefined, 'na dúvida, outro título é feito')
  assert.equal(usableTitle('Título: "Cria tela de relatórios"'), 'Cria tela de relatórios')
  assert.equal(usableTitle('Gera o título desta conversa: "Cria rotas.txt com rotas escolhidas"'), 'Cria rotas.txt com rotas escolhidas')
  assert.equal(usableTitle('Corrige título da página: rodapé cortado'), 'Corrige título da página: rodapé cortado')
  assert.ok(usableTitle('Cria uma tela de relatórios de vendas com filtros por período e por vendedor')!.length <= 60)
})

test('cada fim de turno tem o estado certo e o motivo em português', async () => {
  const now = new Date(2026, 11, 24, 10, 0).getTime(), at = (day: number, hour: number) => new Date(2026, 11, day, hour, 30).getTime() / 1000
  assert.equal(limitText(at(24, 14), now), 'Limite de uso até 14:30')
  assert.equal(limitText(at(26, 9), now), 'Limite de uso até 26/12 às 09:30')
  assert.equal(limitText(undefined, now), 'Limite de uso atingido.')

  const ended = (result: Data | undefined, seen?: Parameters<typeof claudeOutcome>[1], crash?: string) => claudeOutcome(result, seen, crash).situation
  assert.equal(ended(success), 'done')
  assert.equal(ended({ ...success, stop_reason: 'refusal' }), 'blocked')
  assert.equal(ended({ ...success, stop_reason: 'max_tokens' }), 'blocked')
  assert.equal(ended({ subtype: 'error_max_turns', is_error: true }), 'blocked')
  assert.equal(ended({ subtype: 'error_max_budget_usd', is_error: true }), 'blocked')
  assert.equal(ended({ ...success, is_error: true, terminal_reason: 'prompt_too_long' }), 'blocked')
  assert.equal(ended({ subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_streaming' }), 'interrupted')
  assert.equal(ended({ ...success, is_error: true, result: 'API Error', api_error_status: 401 }), 'blocked')
  assert.equal(ended({ ...success, is_error: true }, { error: 'server_error' }), 'error')
  assert.equal(ended(undefined, {}, 'Claude Code process exited with code 1'), 'error')
  assert.match(claudeFailure('authentication_failed').reason!, /^Login vencido/)

  const resetsAt = Math.floor(Date.now() / 1000) + 3600
  const limited = await turn(async function* () {
    yield { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt } }
    yield { type: 'assistant', error: 'rate_limit', message: { content: [{ type: 'text', text: 'You have hit your limit' }] } }
    yield { ...success, is_error: true, result: 'You have hit your limit' }
    throw new Error('Claude Code process exited with code 1')
  })
  assert.deepEqual([limited.outcome.length, limited.outcome[0].situation, limited.outcome[0].reason], [1, 'blocked', limitText(resetsAt)])
  assert.deepEqual(limited.events, [], 'o aviso em inglês do serviço não vira resposta da IA')
})

test('turno sem resultado é erro, fecha as ferramentas abertas e o cancelado é interrompido', async () => {
  const cut = await turn(async function* () { yield use('a', 'Bash', { command: 'ls' }) })
  assert.equal(cut.outcome[0].situation, 'error')
  assert.deepEqual(cut.updates, [[1, 'error']])
  const signal = new AbortController()
  const stopped = await turn(async function* () { signal.abort(); throw new Error('aborted') }, {}, null, signal)
  assert.equal(stopped.outcome[0].situation, 'interrupted')
  await assert.rejects(turn(async function* () {}, { outcome: undefined }), /parou antes de terminar/)
})

test('"Permitir nesta conversa" libera só a regra pedida', async () => {
  const [update] = claudeUpdates('Edit', { file_path: '/p/a.ts' }, [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }, { type: 'addDirectories', directories: ['/p'] }], 'allow_session')
  assert.deepEqual(update, { type: 'addRules', behavior: 'allow', destination: 'session', rules: [{ toolName: 'Edit', ruleContent: '//p/a.ts' }] })
  assert.deepEqual(claudeUpdates('Bash', { command: 'ls' }, [{ type: 'addRules', behavior: 'allow', rules: [{ toolName: 'Bash' }, { toolName: 'Read', ruleContent: '//etc/**' }] }], 'allow_session')[0].rules, [{ toolName: 'Bash', ruleContent: 'ls' }])
  assert.deepEqual(claudeUpdates('WebFetch', { url: 'https://a.com/x' }, undefined, 'allow_always')[0].rules, [{ toolName: 'WebFetch', ruleContent: 'domain:a.com' }])

  const kept = new Set<string>(), grants = { has: (key: string) => kept.has(key), add: (key: string) => void kept.add(key), list: () => [...kept] }
  let options: Data[] = [], answer: Data = {}
  const ask = async (data: Data) => { options = data.options; return { option: 'allow_session' } }
  await turn(async function* ({ canUseTool }) { answer = await canUseTool('Bash', { command: 'npm test' }, {}); yield success }, { grants }, null, undefined, ask)
  assert.deepEqual([...kept], ['rule:Bash(npm test)'])
  assert.equal(answer.updatedPermissions.length, 1)
  // Said in the text form of the settings, so what is inside a command can never close the rule and open another one.
  kept.add('rule:x')
  let settings: Data = {}
  await turn(async function* (options) { await options.canUseTool('Bash', { command: 'echo "), Bash"' }, {}); yield success }, { grants }, null, undefined, ask)
  await turn(async function* (options) { settings = options.settings; yield success }, { grants })
  assert.deepEqual(settings, { permissions: { allow: ['Bash(npm test)', 'x', 'Bash(echo "\\), Bash")'] } })
  await turn(async function* ({ canUseTool }) { answer = await canUseTool('ExitPlanMode', { plan: 'x' }, {}); yield success }, { grants }, null, undefined, ask)
  assert.deepEqual(options.map(option => option.kind), ['once', 'deny'], 'aprovar um plano não aprova os próximos')
  assert.equal(kept.size, 3)
})

test('sem pedir permissão o Claude Code decide sozinho, também depois de um plano aprovado, e a pergunta continua chegando', async () => {
  const SKIP = 'bypassPermissions', asked: string[] = [], modes: string[] = []
  const ask = async (data: Data) => { asked.push(data.kind); return data.kind === 'question' ? { answers: { a: 'b' } } : { option: 'allow' } }
  let given: Data = {}, plan: Data = {}
  const run = async function* (options: Data) {
    given = options
    await options.canUseTool('AskUserQuestion', { questions: [] }, {})
    plan = await options.canUseTool('ExitPlanMode', { plan: 'x' }, {})
    yield success
  }
  await turn(run, { mode: SKIP, usualMode: SKIP }, null, undefined, ask)
  assert.deepEqual([given.permissionMode, given.allowDangerouslySkipPermissions, asked], [SKIP, true, ['question']])
  await turn(run, { mode: 'plan', usualMode: SKIP, onMode: mode => modes.push(mode) }, null, undefined, ask)
  assert.deepEqual([given.permissionMode, asked.at(-1), modes], ['plan', 'permission', [SKIP]], 'o plano ainda espera a pessoa')
  assert.deepEqual(plan.updatedPermissions, [{ type: 'setMode', mode: SKIP, destination: 'session' }])
  await turn(run, { mode: 'plan', onMode: mode => modes.push(mode) }, null, undefined, ask)
  assert.deepEqual([given.allowDangerouslySkipPermissions, plan.updatedPermissions, modes.at(-1)], [undefined, undefined, 'default'])
  const { getuid } = process
  process.getuid = () => 0
  try {
    let root: Data = {}
    asked.length = 0
    await turn(async function* (options) { given = options; root = await options.canUseTool('Bash', { command: 'ls' }, {}); yield success }, { mode: SKIP, usualMode: SKIP }, null, undefined, ask)
    assert.deepEqual([given.permissionMode, given.allowDangerouslySkipPermissions, root.behavior, asked], ['acceptEdits', undefined, 'allow', []], 'como root quem responde é o OTG')
  } finally { process.getuid = getuid }
})

test('resposta cortada no meio fica na conversa; a final é marcada quando o Claude Code diz que acabou', async () => {
  const delta = (text: string): Data => ({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } })
  const stop: Data = { type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: 'end_turn' } } }
  const spoken = (text: string): Data => ({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
  const kept: Data[] = [], finals: number[] = []
  const extra: Extra = { draft: () => {}, onFinal: at => finals.push(at) }
  const run = async (body: (options: Data) => AsyncGenerator<Data>, signal = new AbortController()) => {
    fake.run = body
    kept.length = 0
    await claudeTurn('/tmp', 'oi', null, signal, async () => ({ option: 'allow' }), (role, text, data) => kept.push({ role, text, ...data }), () => {}, undefined, { ...extra, outcome: () => {} })
    return kept
  }
  const signal = new AbortController()
  assert.deepEqual(await run(async function* () { yield spoken('Vou somar.'); yield delta('A soma é '); yield delta('qua'); signal.abort(); throw new Error('aborted') }, signal),
    [{ role: 'assistant', text: 'Vou somar.' }, { role: 'assistant', text: 'A soma é qua', interrupted: true }])
  assert.deepEqual(finals, [])
  assert.deepEqual(await run(async function* () { yield delta('Pronto.'); yield spoken('Pronto.'); yield stop; yield success }), [{ role: 'assistant', text: 'Pronto.' }], 'o que terminou não se repete')
  assert.deepEqual(finals, [1])
  await run(async function* () { yield spoken('Vou ler.'); yield use('r', 'Read', { file_path: '/a' }); yield stop; yield success })
  assert.deepEqual(finals, [1], 'o que veio antes de uma ferramenta não é a resposta final')
})

test('comando negado não conta como comando que falhou', async () => {
  const states: Data[] = []
  const result = (id: string, content: string): Data => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: true }] } })
  let asked: Data = {}
  await turn(async function* ({ canUseTool }) {
    yield use('a', 'Bash', { command: 'npm test' }); await canUseTool('Bash', { command: 'npm test' }, { toolUseID: 'a' }); yield result('a', 'qualquer texto')
    yield use('b', 'Bash', { command: 'npm test' }); yield result('b', "The user doesn't want to proceed with this tool use. The tool use was rejected")
    yield use('c', 'Bash', { command: 'npm test' }); yield result('c', 'Exit code 1\n1 falhou')
    yield success
  }, { onToolUpdate: (_at, tool) => states.push(tool) }, null, undefined, async data => { asked = data; return { option: 'deny' } })
  assert.equal(asked.toolUse, 'a')
  assert.deepEqual(states.map(tool => [tool.state, Boolean(tool.unfinished)]), [['error', true], ['error', true], ['error', false]])
})

test('o que o próprio Claude Code escreve não passa por fala do dono', () => {
  const notice = '<task-notification>\n<task-id>a1</task-id>\n</task-notification>'
  assert.deepEqual([ownerText({}, notice), ownerText({ isCompactSummary: true }, 'This session is being continued'), ownerText({ is_meta: true }, 'oi'), ownerText({}, '<local-command-stdout>ok</local-command-stdout>')], ['', '', '', ''])
  assert.equal(ownerText({}, '<command-message>ship</command-message>\n<command-name>/ship</command-name>\n<command-args>agora</command-args>'), '/ship agora')
  assert.equal(ownerText({}, '<command-name>/clear</command-name>'), '/clear')
  assert.equal(ownerText({}, '<div> não fecha, arrume'), '<div> não fecha, arrume')
})
