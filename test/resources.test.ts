import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { helperHook } from '../src/agents.ts'
import { conversationTools } from '../src/card-drafts.ts'
import type { Data } from '../src/common.ts'
import { createCardMcp } from '../src/engine/mcp.ts'
import { createUse, inOrder, isNight, levelOf, mergeRules, TALK_MARK, victim } from '../src/governor.ts'
import { askedFor, createHelperGate } from '../src/helper-limits.ts'
import { RESOURCE_RULES, type Readings } from '../shared/resources.ts'
import { hostApp, until } from './host-app.ts'
import { person } from './people.ts'
import { spawn } from 'node:child_process'

const GB = 1024 ** 3
const machine = (ram = 40, load = 1, free = 200): Readings => ({ at: Date.now(), ram: { used: ram / 100 * 32 * GB, total: 32 * GB }, load: { one: load, cores: 8 }, disk: { free: free * GB, total: 500 * GB }, swap: false })
/** A host whose machine is whatever the test says, with a governor that does not take its time. */
function world(options: Parameters<typeof hostApp>[0] = {}) {
  const now = { value: machine() }, app = hostApp({ ...options, timing: { governor: { beat: 20, settle: 60, gap: 10, patience: 200 }, machine: () => now.value, ...options.timing } })
  return { ...app, get store() { return app.store }, get host() { return app.host }, now, report: async () => (await app.call('GET', 'resources')).body, set: (body: Data, extra = {}) => app.call('POST', 'resources', body, extra),
    free: () => writeFileSync(join(app.path, 'pode'), '') }
}

test('o nível muda perto do limite e só volta com folga, para nada ficar indo e vindo', () => {
  const rules = RESOURCE_RULES
  assert.equal(levelOf(machine(79), rules).level, 'ok')
  assert.deepEqual(levelOf(machine(81), rules), { level: 'tight', why: ['ram'] })
  assert.deepEqual(levelOf(machine(91, 30), rules), { level: 'critical', why: ['ram', 'cpu'] })
  assert.deepEqual(levelOf(machine(40, 1, 1), rules), { level: 'critical', why: ['disk'] })
  const critical = levelOf(machine(91), rules)
  assert.equal(levelOf(machine(87), rules, critical).level, 'critical', 'ainda não há folga')
  const tight = levelOf(machine(84), rules, critical)
  assert.deepEqual([tight.level, levelOf(machine(77), rules, tight).level, levelOf(machine(74), rules, tight).level], ['tight', 'tight', 'ok'])
  assert.equal(levelOf(machine(99), { ...rules, on: false }).level, 'ok')
  assert.equal(levelOf({ at: 0 }, rules).level, 'ok', 'uma máquina que não diz o que tem não segura ninguém')
})

test('a noite passa da meia-noite, e quem está quase terminando é protegido', () => {
  const at = (hour: number) => new Date(2026, 0, 1, hour)
  assert.deepEqual([21, 22, 3, 7].map(hour => isNight([22, 7], at(hour))), [false, true, true, false])
  assert.deepEqual([0, 5, 6].map(hour => isNight([1, 6], at(hour))), [false, true, false])
  const of = (id: string, more: Data = {}) => ({ id, priority: 'normal' as const, progress: null, since: 1, ...more })
  assert.equal(victim([of('quase', { progress: 90, ram: 9 }), of('leve', { ram: 1 }), of('pesada', { ram: 5 })], 'ram')!.id, 'pesada')
  assert.equal(victim([of('a', { cpu: 90, ram: 1 }), of('b', { cpu: 5, ram: 9 })], 'cpu')!.id, 'a')
  assert.equal(victim([of('pode', { priority: 'later', progress: 95 }), of('outra')], 'ram')!.id, 'pode', 'a prioridade da pessoa vale mais')
  assert.deepEqual([of('n', { since: 1 }), of('q', { since: 9, progress: 80 }), of('j', { since: 10, priority: 'now' }), of('d', { priority: 'later' })].sort(inOrder).map(item => item.id), ['j', 'q', 'n', 'd'])
  assert.throws(() => mergeRules(RESOURCE_RULES, { ram: [90, 80] }), /memória/)
  assert.throws(() => mergeRules(RESOURCE_RULES, { disk: [1, 5] }), /disco/)
  assert.deepEqual(mergeRules(RESOURCE_RULES, { helpers: { opus: 6 } }).helpers, { ...RESOURCE_RULES.helpers, opus: 6 })
})

test('o que cada conversa usa é somado por tudo o que ela abriu', async () => {
  const child = spawn('/bin/sh', ['-c', process.execPath + ' -e "const b=Buffer.alloc(60e6,1);const end=Date.now()+20000;while(Date.now()<end);" & wait'], { env: { PATH: process.env.PATH, [TALK_MARK]: 'conversa-de-teste' }, detached: true, stdio: 'ignore' })
  try {
    const use = createUse()
    await until(() => (use(0).get('conversa-de-teste')?.ram ?? 0) > 60e6)
    await wait(300)
    assert.ok(use(0).get('conversa-de-teste')!.cpu > 10)
  } finally { process.kill(-child.pid!, 'SIGKILL') }
})

test('com a máquina apertada, um pedido novo espera na fila e começa sozinho quando há folga', async () => {
  const a = world()
  try {
    const first = await a.start('primeira espera')
    await a.line(first.id, 'working')
    a.now.value = machine(85)
    await until(async () => (await a.report()).level === 'tight')
    const second = await a.start('segunda')
    const line = await a.line(second.id, 'queued')
    assert.deepEqual([line.situationText, line.queued, line.hold.why, line.hold.started], ['Esperando memória livre na máquina para começar.', 1, 'ram', false])
    await wait(150)
    assert.deepEqual(a.prompts(), ['primeira espera'], 'nada novo começou')
    assert.equal((await a.line(first.id)).situation, 'working', 'quem trabalha continua')
    const brief = (await a.call('GET', 'inventory')).body.resources
    assert.deepEqual(brief, { level: 'tight', why: ['ram'], held: 1, full: true, move: true })
    assert.ok(a.items.some(item => item.type === 'resources' && item.resources.held === 1))
    a.now.value = machine(50)
    assert.equal((await a.line(second.id, 'done')).hold, null)
    assert.deepEqual(a.prompts(), ['primeira espera', 'segunda'])
  } finally { a.close() }
})

test('sozinha na máquina, uma conversa começa mesmo apertada; no limite, espera', async () => {
  const a = world()
  try {
    a.now.value = machine(85)
    await until(async () => (await a.report()).level === 'tight')
    await a.line((await a.start('oi')).id, 'done')
    a.now.value = machine(95)
    await until(async () => (await a.report()).level === 'critical')
    const { id } = await a.start('tchau')
    await a.line(id, 'queued')
    // The person decides: it goes now.
    assert.equal((await a.set({ action: 'continue', sessions: [id] })).status, 200)
    await a.line(id, 'done')
  } finally { a.close() }
})

test('no limite, pausa quem tem menos prioridade, nunca a última, e ela continua de onde parou', async () => {
  const a = world()
  try {
    const important = await a.start('importante espera'), other = await a.start('qualquer espera')
    await a.line(important.id, 'working'); await a.line(other.id, 'working')
    await until(() => a.prompts().length === 2)
    await a.set({ action: 'priority', sessions: [important.id], priority: 'now' })
    a.now.value = machine(95)
    const line = await a.line(other.id, 'queued')
    assert.deepEqual([line.situationText, line.hold.started], ['Pausada para a máquina não ficar sem memória. Continua sozinha.', true])
    await wait(250)
    assert.equal((await a.line(important.id)).situation, 'working', 'a última nunca é pausada')
    const { items } = await a.report()
    assert.deepEqual(items.map((item: Data) => [item.id, item.state, item.priority]), [[important.id, 'working', 'now'], [other.id, 'held', 'normal']])
    a.free()
    a.now.value = machine(50)
    await a.line(other.id, 'done')
    const again = a.prompts().at(-1)!
    assert.match(again, /pausado no meio, de propósito/)
    assert.match(again, /não repita/i)
    assert.ok(!a.told(other.id).includes('interrupted'), 'não passa por interrompida: ' + a.told(other.id))
  } finally { a.close() }
})

test('a pausa espera o passo em andamento, e desiste dela se a folga voltar antes', async () => {
  const a = world({ timing: { governor: { beat: 20, settle: 60, gap: 10, patience: 5000 } } })
  try {
    const tool = await a.start('aberta espera'), other = await a.start('outra espera')
    await until(() => a.prompts().length === 2 && a.store.toolOpen(tool.id))
    await a.set({ action: 'priority', sessions: [other.id], priority: 'now' })
    a.now.value = machine(91)
    await until(async () => (await a.line(tool.id)).pausing === 'ram')
    await wait(150)
    assert.equal((await a.line(tool.id)).situation, 'working', 'há um comando no meio')
    a.now.value = machine(50)
    await until(async () => (await a.line(tool.id)).pausing === null)
    assert.equal((await a.line(tool.id)).situation, 'working')
  } finally { a.close() }
})

test('a pessoa pausa, continua, e escrever para uma conversa pausada a faz seguir', async () => {
  const a = world()
  try {
    const { id } = await a.start('longa espera')
    await until(() => a.prompts().length === 1)
    await a.set({ action: 'pause', sessions: [id] })
    assert.equal((await a.line(id, 'queued')).situationText, 'Pausada por você. Continua quando você quiser.')
    await wait(150)
    assert.equal(a.prompts().length, 1, 'não volta sozinha')
    a.restart()
    assert.equal((await a.line(id, 'queued')).hold.why, 'person', 'a pausa vale depois de reiniciar')
    a.free()
    await a.set({ action: 'continue', sessions: [id] })
    await a.line(id, 'done')
    assert.equal((await a.set({ action: 'continue', sessions: [id] })).status, 409)
    assert.equal((await a.set({ action: 'pause', sessions: [id] })).status, 409)
  } finally { a.close() }
})

test('o que fica para a noite não trabalha de dia, e volta com outra prioridade', async () => {
  const a = world(), hour = new Date().getHours()
  try {
    await a.set({ action: 'rules', rules: { night: [(hour + 3) % 24, (hour + 5) % 24] } })
    const { id } = await a.start('de noite')
    await a.line(id, 'done')
    await a.set({ action: 'priority', sessions: [id], priority: 'night' })
    const answer = await a.call('POST', 'message', { session: id, text: 'mais uma' })
    assert.deepEqual([answer.status, answer.body.queued, answer.body.session.situationText], [202, true, 'Deixada para a noite. Começa sozinha.'])
    const running = await a.start('trabalha espera')
    await until(() => a.prompts().includes('trabalha espera'))
    await a.set({ action: 'priority', sessions: [running.id], priority: 'night' })
    await a.line(running.id, 'queued')
    // The window opens.
    a.free()
    await a.set({ action: 'rules', rules: { night: [hour, (hour + 1) % 24] } })
    await a.line(id, 'done'); await a.line(running.id, 'done')
    assert.ok(a.prompts().includes('mais uma'))
  } finally { a.close() }
})

test('a prioridade do projeto vale para as conversas dele, e a da conversa vale mais', async () => {
  const a = world()
  try {
    const { id } = await a.start('oi espera')
    await a.set({ action: 'priority', projects: ['otg'], priority: 'later' })
    assert.deepEqual([(await a.line(id)).priority, (await a.line(id)).ownPriority], ['later', null])
    await a.set({ action: 'priority', working: true, priority: 'now' })
    assert.deepEqual([(await a.line(id)).priority, (await a.line(id)).ownPriority], ['now', 'now'])
    const { projects } = (await a.set({ action: 'priority', sessions: [id], priority: null })).body
    assert.deepEqual([(await a.line(id)).priority, projects.find((item: Data) => item.id === 'otg').priority], ['later', 'later'])
    assert.equal((await a.set({ action: 'priority', sessions: [id], priority: 'ontem' })).status, 400)
    a.restart()
    assert.equal((await a.line(id)).priority, 'later')
  } finally { a.close() }
})

test('com um limite de conversas ao mesmo tempo, a de prioridade "agora" passa na frente', async () => {
  const a = world()
  try {
    await a.set({ action: 'rules', rules: { most: 1 } })
    const first = await a.start('uma espera'), second = await a.start('duas'), third = await a.start('três')
    await a.line(second.id, 'queued'); await a.line(third.id, 'queued')
    await a.set({ action: 'priority', sessions: [third.id], priority: 'now' })
    await a.line(third.id, 'done')
    assert.equal((await a.line(second.id)).situation, 'queued')
    a.free()
    await a.line(first.id, 'done'); await a.line(second.id, 'done')
    assert.deepEqual(a.prompts(), ['uma espera', 'três', 'duas'])
  } finally { a.close() }
})

test('interromper ou tirar da fila desfaz a espera', async () => {
  const a = world()
  try {
    await a.set({ action: 'rules', rules: { most: 1 } })
    await a.start('ocupa espera')
    const one = await a.start('desisto'), two = await a.start('apago')
    await a.line(one.id, 'queued'); await a.line(two.id, 'queued')
    assert.equal((await a.call('POST', 'interrupt', { session: one.id })).status, 202)
    assert.equal((await a.line(one.id, 'interrupted')).hold, null)
    const { queue } = (await a.call('GET', 'sessions/' + two.id, undefined, { query: { full: '1' } })).body
    await a.call('POST', 'queue', { session: two.id, action: 'remove', id: queue[0].id })
    await until(async () => (await a.line(two.id)).hold === null)
    a.free()
    await wait(200)
    assert.deepEqual(a.prompts(), ['ocupa espera'])
  } finally { a.close() }
})

test('cada pessoa só vê e muda o que alcança, e os limites são de quem cuida da máquina', async () => {
  const a = world({ config: { projects: [{ id: 'otg', name: 'OTG', cwd: '/tmp' }, { id: 'outro', name: 'Outro', cwd: '/var' }] } })
  try {
    const { id } = await a.start('minha espera')
    const dev = { principal: person('dev', { projects: ['outro'] }) }
    const seen = (await a.call('GET', 'resources', undefined, dev)).body
    assert.deepEqual([seen.items, seen.others, seen.projects.map((item: Data) => item.id)], [[], 1, ['outro']])
    assert.equal((await a.set({ action: 'priority', sessions: [id], priority: 'now' }, dev)).status, 404)
    assert.equal((await a.set({ action: 'pause', sessions: [id] }, dev)).status, 404)
    assert.equal((await a.set({ action: 'rules', rules: { on: false } }, dev)).status, 403)
  } finally { a.close() }
})

test('o número de subagentes que a pessoa pede é entendido nos quatro idiomas', () => {
  for (const [text, count] of [['crie 10 subagentes para revisar', 10], ['quero dez agentes nisso', 10], ['use 3 outros sub-agentes', 3], ['spawn five parallel agents', 5], ['lance quatre sous-agents, ou 4 agents', 4], ['usa seis subagentes', 6],
    ['corrija os 2 bugs. Os agentes estão lentos', undefined], ['um agente parou', undefined], ['use subagentes se precisar', undefined], ['na versão 2.1 agentes travam', undefined]] as const) assert.equal(askedFor(text), count, text)
  assert.equal(askedFor('abra 5 sub-sessões', 'sessions'), 5)
})

test('sozinha, a IA fica no limite de cada modelo e no esforço médio; com um número pedido, vale o número', () => {
  const rules = { ...RESOURCE_RULES.helpers }, gate = createHelperGate({ rules: () => rules, text: 'refaça a tela', model: () => 'claude-opus-5-6', effort: () => 'high' })
  const call = (input: Data = {}, tool = 'Agent') => helperHook(gate, { tool_name: tool, tool_input: { prompt: 'x', ...input } }).hookSpecificOutput
  assert.deepEqual(call({ model: 'fable' }), { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: { prompt: 'x', model: 'fable', effort: 'medium' } })
  assert.match(call({ model: 'fable' }).permissionDecisionReason, /1 com Fable\. Ainda dá para usar: Opus \(3\)/)
  // Without a model it is the one of the conversation.
  assert.deepEqual([call(), call(), call({ effort: 'low' })?.permissionDecision, call().permissionDecision].map(item => item?.permissionDecision ?? item), ['allow', 'allow', undefined, 'deny'])
  assert.equal(call({}, 'Workflow').permissionDecision, 'deny')
  rules.opus = 4
  assert.equal(call().permissionDecision, 'allow', 'o limite novo vale na hora')
  gate.heard('agora crie 10 subagentes')
  for (let i = 0; i < 10; i++) assert.equal(call({ model: 'fable', effort: 'high' }), undefined, 'nada é limitado nem trocado')
  assert.match(call().permissionDecisionReason, /pediu 10/)
  gate.heard('obrigado')
  assert.equal(call({ model: 'fable' }).permissionDecision, 'allow', 'cada pedido conta do zero')
  gate.heard('/code-review high')
  for (let i = 0; i < 12; i++) assert.equal(call(), undefined)
})

test('a IA da conversa geral vê a máquina e muda prioridades; a de um projeto abre uma sub-sessão', async () => {
  const mcp = createCardMcp('segredo'), tokens: string[] = [], a = world()
  try {
    const forget = a.host.automation.onCards(async () => [], (session, access) => { const made = conversationTools(mcp, 'http://127.0.0.1:1/mcp')(session, access); tokens.push(made.mcp.token); return made })
    const rpc = async (token: string, method: string, params: Data = {}) => (await mcp.handle({ method: 'POST', authorization: 'Bearer ' + token, body: { jsonrpc: '2.0', id: 1, method, params } })).body!
    const use = async (token: string, name: string, input: Data = {}) => { const { content, isError } = (await rpc(token, 'tools/call', { name, arguments: input })).result; return { text: content[0].text as string, isError } }
    const work = await a.start('arrume o login, espera')
    const project = await until(() => tokens[0])
    assert.deepEqual((await rpc(project, 'tools/list')).result.tools.map((tool: Data) => tool.name), ['create_cards', 'work_status', 'set_priority', 'pause_work', 'continue_work', 'split_work', 'open_subsession', 'team_status', 'decide_front', 'read_subsession'])
    const general = (await a.call('POST', 'start', { kind: 'general', agent: 'antigravity', text: 'quero o OTG para agora, espera' })).body.session
    const token = await until(() => tokens[1])
    assert.ok(!(await rpc(token, 'tools/list')).result.tools.some((tool: Data) => tool.name === 'create_cards'))
    const status = JSON.parse((await use(token, 'work_status')).text)
    assert.deepEqual([status.maquina.swap, status.conversas.length, status.projetos[0].nome], ['não tem', 2, 'OTG'])
    assert.ok(!(await use(token, 'set_priority', { priority: 'now', projects: ['otg'] })).isError)
    assert.equal((await a.line(work.id)).priority, 'now')
    assert.equal((await use(token, 'set_priority', { priority: 'now', projects: ['nada'] })).isError, true)
    assert.equal((await use(token, 'pause_work', { sessions: [general.id] })).isError, true, 'não pausa a si mesma')
    // Another front of the same project.
    const made = await use(project, 'open_subsession', { title: 'Controle de hardware', prompt: 'Meça a memória' })
    assert.match(made.text, /^Sub-sessão aberta: Controle de hardware/)
    const id = /\(id ([\w-]+)\)/.exec(made.text)![1]!
    const child = await a.line(id, 'done')
    assert.deepEqual([child.parent, child.title, child.project, child.agent], [work.id, 'Controle de hardware', 'otg', 'antigravity'])
    const note = await until(() => a.store.page(work.id).find(row => row.child))
    assert.deepEqual([note.text, note.child], ['Uma sub-sessão terminou.', { id, title: 'Controle de hardware', done: true }])
    assert.match((await use(project, 'read_subsession', { id })).text, /Feito: Meça a memória/)
    assert.equal((await use(token, 'read_subsession', { id })).isError, true, 'só quem abriu')
    // The limit of what it opens by itself.
    for (let i = 0; i < 3; i++) assert.ok(!(await use(project, 'open_subsession', { title: 'f' + i, prompt: 'x espera' })).isError)
    const held = await use(project, 'open_subsession', { title: 'demais', prompt: 'x' })
    assert.deepEqual([held.isError ?? false, /^Sub-sessão na fila: demais/.test(held.text), /Já há 3 frentes/.test(held.text)], [false, true, true])
    forget()
  } finally { a.close() }
})

test('o pedido que veio de uma máquina cheia começa com o projeto em dia, sem mexer no que está em andamento aqui', async () => {
  const a = world()
  try {
    const run = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@exemplo.com', '-c', 'commit.gpgsign=false', '-C', cwd, ...args], { encoding: 'utf8' })
    const remote = join(a.path, 'remoto.git'), other = join(a.path, 'outra'), here = a.project
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
    run(here, 'init', '-q', '-b', 'main'); writeFileSync(join(here, 'a.txt'), '1'); run(here, 'add', 'a.txt'); run(here, 'commit', '-qm', 'um'); run(here, 'remote', 'add', 'origin', remote); run(here, 'push', '-qu', 'origin', 'main')
    execFileSync('git', ['clone', '-q', remote, other])
    const send = (text: string) => { writeFileSync(join(other, 'a.txt'), text); run(other, 'commit', '-qam', text); run(other, 'push', '-q') }
    const told = async (text: string) => {
      const { body } = await a.call('POST', 'start', { project: 'otg', agent: 'antigravity', text, moved: 'Máquina de casa' })
      return { id: body.session.id as string, said: a.store.messages(body.session.id).filter((row: Data) => row.role === 'system').map((row: Data) => row.text).join() }
    }
    send('dois')
    const first = await told('primeira')
    assert.match(first.said, /Máquina de casa\. O projeto foi atualizado/)
    assert.equal(readFileSync(join(here, 'a.txt'), 'utf8'), 'dois')
    await until(async () => { const row = await a.line(first.id); return row && !['working', 'queued'].includes(row.situation) })
    writeFileSync(join(here, 'a.txt'), 'mudança daqui'); send('três')
    assert.match((await told('segunda')).said, /ficou como estava/)
    assert.equal(readFileSync(join(here, 'a.txt'), 'utf8'), 'mudança daqui')
  } finally { await a.close() }
})
