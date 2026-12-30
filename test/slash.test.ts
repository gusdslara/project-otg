import assert from 'node:assert/strict'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { arrange, asideOf, isPaid, slashOf } from '../shared/slash.ts'
import { askAside } from '../src/aside.ts'
import type { Data } from '../src/common.ts'
import { codexAside, codexSkills, reviewTarget } from '../src/codex.ts'
import { reviewOf } from '../src/messages.ts'
import { passing } from '../src/passing.ts'
import { createBeside } from '../src/beside.ts'
import { commandsFrom } from '../src/slash.ts'
import { hostApp, until } from './host-app.ts'
import { person } from './people.ts'
import { temporaryFolder } from './temporary.ts'

// The commands, the questions at the side and the findings, over a Claude Code that only pretends. The shapes are the ones of the real one.
const COMMANDS = [{ name: 'compact', description: 'Free up context', builtin: true }, { name: 'ultrareview', description: 'Cloud', builtin: true }, { name: 'code-review', description: 'Review', argumentHint: '[low]', aliases: ['review'], builtin: true },
  { name: '__remote-workflow', builtin: true }, { name: 'vision', description: '(removed) use x', builtin: true }, { name: 'publicar', description: 'Do projeto', source: 'project' }]
const FINDINGS = [{ file: 'src/a.ts', line: 7, summary: 'Soma sem conferir o zero.', short_summary: 'Divide por zero', failure_scenario: 'total = 0', severity: 'important', verdict: 'CONFIRMED' }, { file: 'src/b.ts', summary: 'Nome trocado', failure_scenario: 'x' }]
type Program = { options: Data; heard: string[]; asked: [string, Data[]][]; go?: () => void; tick?: () => void; closed?: boolean }
const fake: { programs: Program[]; fail?: string; hold?: Promise<void>; query: (call: { prompt: AsyncIterable<Data>; options: Data }) => Data } = { programs: [], query: ({ prompt, options }) => {
  const program: Program = { options, heard: [], asked: [] }
  fake.programs.push(program)
  const rows: Data[] = []
  let wake = () => {}, over = false
  const say = (...items: Data[]) => { rows.push(...items.map(row => ({ session_id: 'claude-1', ...row }))); wake() }
  options.abortController?.signal.addEventListener('abort', () => { over = true; wake() })
  const answer = (text: string) => say({ type: 'system', subtype: 'init' }, { type: 'assistant', message: { model: 'falso', content: [{ type: 'text', text }] } }, { type: 'result', subtype: 'success', stop_reason: 'end_turn' })
  const use = (id: string, name: string, input: Data, result: string, more: Data = {}) => say({ type: 'assistant', message: { model: 'falso', content: [{ type: 'tool_use', id, name, input }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: result }] }, ...more })
  void (async () => {
    for await (const { message } of prompt) {
      const text = String(message.content)
      program.heard.push(text)
      if (/demora/.test(text)) { say({ type: 'system', subtype: 'init' }); await new Promise<void>(done => { program.go = done }) }
      if (/revise/.test(text)) use('r1', 'ReportFindings', { level: 'high', findings: FINDINGS }, 'ok')
      if (/repita/.test(text)) { use('c1', 'CronCreate', { cron: '* * * * *', prompt: 'veja o site' }, 'Scheduled recurring job ab12cd (Every minute). Session-only.'); program.tick = () => answer('Olhei o site.') }
      if (/uma vez/.test(text)) { use('c2', 'CronCreate', { cron: '5 9 * * *', prompt: 'avise', recurring: false }, 'Scheduled one-shot job ff00aa.'); program.tick = () => answer('Avisado.') }
      if (/chega/.test(text)) use('d1', 'CronDelete', { id: 'ab12cd' }, 'Cancelled job ab12cd.')
      answer('Ouvi: ' + text)
    }
    over = true; wake()
  })()
  async function* run() { for (;;) { while (rows.length) yield rows.shift()!; if (over) return; await new Promise<void>(done => { wake = done }) } }
  return Object.assign(run(), { close() { program.closed = true }, supportedCommands: async () => { if (fake.fail) throw new Error(fake.fail); return COMMANDS }, setModel: async () => {}, setPermissionMode: async () => {}, applyFlagSettings: async () => {},
    askSideQuestion: async (question: string, { history }: Data) => { program.asked.push([question, history]); await fake.hold; return /calada/.test(question) ? null : { response: 'À parte: ' + question, synthetic: false } } })
} }
;(globalThis as Data).fakeSlash = fake
registerHooks({ resolve: (name, context, next) => name !== '@anthropic-ai/claude-agent-sdk' ? next(name, context) : { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(`
  export const query = call => globalThis.fakeSlash.query(call)
  export const listSessions = async () => [], getSessionMessages = async () => [], getSessionInfo = async () => undefined`) } })

const world = async (text?: string) => {
  fake.programs = []; fake.fail = undefined; fake.hold = undefined
  const a = hostApp(), { id } = a.store.create('otg', 'claude', 'Conversa', null)
  const send = (text: string, more: Data = {}) => a.call('POST', 'message', { session: id, text, ...more }), act = (body: Data, extra = {}) => a.call('POST', 'session', { session: id, ...body }, extra)
  if (text) { await send(text); if (!/demora|repita|uma vez/.test(text)) await a.line(id, 'done') }
  const asides = async () => (await a.call('GET', 'sessions/' + id, {}, { query: { asides: '1' } })).body.items as Data[]
  return { a, id, send, act, asides, settled: () => until(async () => { const items = await asides(); return items.length && items.every(item => item.state !== 'asking') ? items : undefined }) }
}

test('comandos: a lista do agente vem agrupada, sem as peças internas, com os da pessoa separados', () => {
  const items = arrange('claude', commandsFrom(COMMANDS)), by = (name: string) => items.find(item => item.name === name)
  assert.deepEqual([by('__remote-workflow'), by('vision')], [undefined, undefined])
  assert.deepEqual([by('ultrareview')?.paid, by('ultrareview')?.group, by('publicar')?.group, by('publicar')?.run], [true, 'review', 'own', { by: 'agent' }])
  assert.deepEqual([by('btw')?.run, by('model')?.run], [{ by: 'screen', screen: 'aside' }, { by: 'screen', screen: 'run' }])
  // "review" is another name of one that is there.
  assert.equal(items.filter(item => ['review', 'code-review'].includes(item.name)).length, 1)
  assert.deepEqual([slashOf('/goal  passar os testes'), slashOf('/home/x é a pasta'), slashOf('oi /goal')], [{ name: 'goal', args: 'passar os testes' }, undefined, undefined])
})

test('comandos: a máquina responde por conversa e por projeto, e sem o agente vale a lista conhecida', async () => {
  const w = await world()
  try {
    const one = await w.a.call('GET', 'sessions/' + w.id, {}, { query: { commands: '1' } })
    assert.deepEqual([one.body.known, one.body.items.some((item: Data) => item.name === 'publicar' && item.own)], [true, true])
    const [asked] = fake.programs
    assert.deepEqual([asked.options.persistSession, asked.heard, asked.closed], [false, [], true])
    await w.a.call('GET', 'sessions/commands', {}, { query: { agent: 'claude', project: 'otg' } })
    assert.equal(fake.programs.length, 1)
    const agy = await w.a.call('GET', 'sessions/commands', {}, { query: { agent: 'antigravity', project: 'otg' } })
    assert.deepEqual([agy.body.known, agy.body.items.some((item: Data) => item.name === 'compact')], [false, true])
    assert.equal((await w.a.call('GET', 'sessions/commands', {}, { query: { agent: 'outro' } })).status, 400)
  } finally { w.a.close() }
})

test('comandos: quando o Claude Code não responde, a tela fica com os que o OTG conhece', async () => {
  const w = await world()
  fake.fail = 'fora do ar'
  try {
    const { body } = await w.a.call('GET', 'sessions/' + w.id, {}, { query: { commands: '1' } })
    assert.deepEqual([body.known, body.items.some((item: Data) => item.name === 'ultrareview')], [false, true])
  } finally { w.a.close() }
})

test('a revisão paga só vai com o custo confirmado', async () => {
  const w = await world('oi')
  try {
    for (const text of ['/ultrareview', '/code-review ultra 12', '/review ultra']) {
      assert.ok(isPaid(text))
      const answer = await w.send(text)
      assert.deepEqual([answer.status, /US\$ 5 a 25/.test(answer.body.error)], [409, true])
    }
    assert.equal((await w.a.call('POST', 'start', { project: 'otg', agent: 'claude', text: '/ultrareview' })).status, 409)
    assert.ok(!isPaid('/code-review high') && !isPaid('fale do /ultrareview'))
    assert.equal((await w.send('/ultrareview', { paid: true })).status, 202)
    await until(() => fake.programs.at(-1)!.heard.includes('/ultrareview'))
  } finally { w.a.close() }
})

test('pergunta à parte: no meio do trabalho, no mesmo programa, sem parar nada e sem virar mensagem', async () => {
  const w = await world('demora')
  try {
    await until(() => fake.programs[0]?.go && w.a.store.get(w.id).providerId)
    const asked = await w.act({ action: 'ask', question: 'Que arquivo é esse?' })
    assert.deepEqual([asked.status, asked.body.aside.state], [202, 'asking'])
    const [first] = await w.settled()
    assert.deepEqual([first.state, first.answer, fake.programs.length], ['done', 'À parte: Que arquivo é esse?', 1])
    await w.act({ action: 'ask', question: 'E por quê?', after: first.id })
    const [, second] = await until(async () => { const items = await w.settled(); return items.length === 2 && items })
    assert.equal(second.thread, first.thread)
    assert.deepEqual(fake.programs[0]!.asked[1], ['E por quê?', [{ question: 'Que arquivo é esse?', response: 'À parte: Que arquivo é esse?' }]])
    assert.deepEqual(w.a.store.page(w.id).map(row => row.text), ['demora'])
    fake.programs[0]!.go!()
    await w.a.line(w.id, 'done')
    assert.equal((await w.act({ action: 'forget-asides', thread: first.thread })).status, 200)
    assert.deepEqual(await w.asides(), [])
  } finally { w.a.close() }
})

test('pergunta à parte falada: valem as grafias que o transcritor dá a "barra by the way", e nenhuma frase comum com "barra"', () => {
  // O que o transcritor desta máquina escreveu ao ouvir vozes brasileiras dizendo o comando.
  for (const heard of ['Barra Bideway,', 'Barra, bideway,', 'Barra Baidway', 'Barra Badway,', 'Barra Badaway,', 'Barra Baidaway,', 'Barra Bieway,', 'Barra Beway,', 'Barra B yeway,', 'Barra by de oi', 'Barra bai de oi', 'Barra BtW', 'Parra BTW.', 'Barbe TW,', 'Barra by Joy,', 'Barra by,', 'Barra, vai deway,', 'Barra Baidawi,', 'Barra Baidaui,'])
    assert.equal(asideOf(heard + ' que arquivo é esse?'), 'que arquivo é esse?', heard)
  for (const text of ['Barra baixa demais', 'Barra bem fina no topo', 'Barra B da tabela', 'Barra beta', 'Barba feita', 'barra de oito pixels', 'Barra byte a byte', 'barra vai de um lado ao outro', 'barra vai dar problema', '/bypass oi', '/by'])
    assert.equal(asideOf(text), undefined, text)
})

test('pergunta à parte pedida na mensagem, escrita ou falada: não entra na fila nem na conversa, venha de que tela vier', async () => {
  for (const text of ['/btw que arquivo é esse?', '/BTW: que arquivo é esse?', 'Barra By The Way que arquivo é esse?', 'barra by the way, que arquivo é esse?', 'barra btw que arquivo é esse?', 'Barra b t w que arquivo é esse?', 'barra bai de uei que arquivo é esse?', 'Slash by the way que arquivo é esse?', 'Barrabás do Rio que arquivo é esse?'])
    assert.equal(asideOf(text), 'que arquivo é esse?', text)
  assert.equal(asideOf('Barra by the way'), '')
  for (const text of ['By the way, arrume o menu', 'A barra by the way sumiu', 'barra de rolagem some', 'barra lateral', '/btwx oi', 'Barrabás foi solto', 'use o /btw'] ) assert.equal(asideOf(text), undefined, text)
  const w = await world('demora')
  try {
    await until(() => fake.programs[0]?.go && w.a.store.get(w.id).providerId)
    const asked = await w.send('Barra By The Way que arquivo é esse?')
    assert.deepEqual([asked.status, asked.body.aside.question, asked.body.queued], [202, 'que arquivo é esse?', undefined])
    assert.equal((await w.settled())[0]!.answer, 'À parte: que arquivo é esse?')
    assert.deepEqual([w.a.store.queue(w.id), w.a.store.page(w.id).map(row => row.text)], [[], ['demora']])
    // The watch reads the conversation in one request, and the answer comes in it.
    const { body } = await w.a.call('GET', 'sessions/' + w.id, {}, { query: { full: '1' } })
    assert.deepEqual(body.asides.map((item: Data) => item.answer), ['À parte: que arquivo é esse?'])
    assert.equal((await w.send('barra by the way')).status, 400)
    assert.deepEqual(w.a.store.queue(w.id), [])
    fake.programs[0]!.go!()
  } finally { w.a.close() }
})

test('pergunta à parte: com a conversa parada, responde uma cópia que não fica guardada', async () => {
  const w = await world('oi')
  try {
    await w.act({ action: 'ask', question: 'O que falta?' })
    assert.equal((await w.settled())[0]!.answer, 'À parte: O que falta?')
    const { options, heard } = fake.programs.at(-1)!
    assert.deepEqual([options.resume, options.forkSession, options.persistSession, heard], ['claude-1', true, false, []])
    await w.act({ action: 'ask', question: 'calada' })
    const last = await until(async () => (await w.settled())[1])
    assert.deepEqual([last.state, last.reason], ['error', 'A IA não respondeu.'])
  } finally { w.a.close() }
})

test('pergunta à parte: tem limite, espera a conversa começar, e a que ficou sem resposta diz por quê', async () => {
  const fresh = await world()
  try { assert.equal((await fresh.act({ action: 'ask', question: 'oi?' })).status, 409) } finally { fresh.a.close() }
  const w = await world('oi')
  try {
    fake.hold = new Promise(() => {})
    for (const question of ['a', 'b', 'c']) assert.equal((await w.act({ action: 'ask', question })).status, 202)
    assert.equal((await w.act({ action: 'ask', question: 'd' })).status, 409)
    // The service starts again over the same database.
    createBeside({ store: w.a.store, tell: () => {}, program: () => undefined, place: () => ({ cwd: '/' }) })
    assert.deepEqual((await w.asides()).map(item => [item.state, item.reason]), Array(3).fill(['error', 'O OTG reiniciou antes da resposta. Pergunte de novo.']))
  } finally { w.a.close() }
})

test('achados: a revisão chega estruturada, com gravidade, lugar e cenário', async () => {
  const w = await world('revise')
  try {
    const { tool } = w.a.store.page(w.id).find(row => row.role === 'tool')!
    assert.deepEqual([tool.review.level, tool.review.findings[0]], ['high', { title: 'Divide por zero', detail: 'Soma sem conferir o zero.', file: 'src/a.ts', line: 7, scenario: 'total = 0', severity: 'important', verdict: 'CONFIRMED' }])
    assert.equal(tool.review.findings[1].title, 'Nome trocado')
    assert.deepEqual(reviewOf({ findings: [{}, null, { summary: 'x', severity: 'grave', line: -1 }] }).findings, [{ title: 'x' }])
    // Without the board there is nowhere to create them, and who may not create cards does not get that far.
    const cards = [{ title: 'Divide por zero', spec: '', finding: 0 }]
    assert.equal((await w.act({ action: 'make-cards', cards })).status, 404)
    assert.match((await w.act({ action: 'make-cards', cards: [{ title: 'Avulso' }] })).body.error, /Kanban não está ligado/)
    assert.equal((await w.act({ action: 'make-cards', cards: [] })).status, 400)
    assert.equal((await w.act({ action: 'make-cards', cards: [{ title: 'x' }] }, { principal: person('dev', { can: ['sessions.view', 'sessions.write'] }) })).status, 403)
  } finally { w.a.close() }
})

test('/loop: o programa fica aberto e a repetição anda sozinha até ser cancelada', async () => {
  const w = await world('repita')
  try {
    const waiting = () => until(async () => { const row = await w.a.line(w.id); return row.activity?.phase === 'waiting' && row })
    assert.match((await waiting() as Data).activity.label, /Repetindo: veja o site/)
    fake.programs[0]!.tick!()
    await until(() => w.a.store.page(w.id).some(row => row.text === 'Olhei o site.'))
    await waiting()
    await w.send('chega')
    await w.a.line(w.id, 'done')
    assert.deepEqual([fake.programs.length, fake.programs[0]!.heard], [1, ['repita', 'chega']])
  } finally { w.a.close() }
})

test('agendado para uma vez: depois de acordar, a conversa termina', async () => {
  const w = await world('uma vez')
  try {
    await until(async () => (await w.a.line(w.id)).activity?.phase === 'waiting')
    fake.programs[0]!.tick!()
    await w.a.line(w.id, 'done')
    assert.ok(w.a.store.page(w.id).some(row => row.text === 'Avisado.'))
  } finally { w.a.close() }
})

/** A program in a folder of its own, which writes down what it hears. */
const pretend = (name: string, script: string) => {
  const dir = temporaryFolder('otg-slash-'), log = join(dir, 'log')
  writeFileSync(join(dir, name), `#!${process.execPath}\nconst fs = require('node:fs'), log = ${JSON.stringify(log)}, send = m => console.log(JSON.stringify({ jsonrpc: '2.0', ...m }))
if (process.argv[2] === 'conversations') { fs.appendFileSync(log, JSON.stringify({ method: 'clean', params: process.argv.slice(3) }) + '\\n'); process.exit() }
require('node:readline').createInterface({ input: process.stdin }).on('line', line => { const m = JSON.parse(line), reply = result => send({ id: m.id, result }); fs.appendFileSync(log, line + '\\n')\n${script}\n})`)
  chmodSync(join(dir, name), 0o755)
  return { dir, env: { PATH: dir + ':' + process.env.PATH, HOME: dir }, heard: (): Data[] => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [] }
}
const agy = () => pretend('agy', `
  const update = value => send({ method: 'session/update', params: { sessionId: 'copia', update: value } })
  if (m.method === 'initialize') reply({ protocolVersion: 1, agentCapabilities: { sessionCapabilities: { fork: {} } } })
  else if (m.method === 'session/fork') reply({ sessionId: 'copia' })
  else if (m.method === 'session/set_mode') reply({})
  else if (m.method === 'session/prompt') {
    if (/liste/.test(m.params.prompt[0].text)) return update({ sessionUpdate: 'tool_call', toolCallId: 'x', title: 'ls' })
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'azul' } }); reply({ stopReason: 'end_turn' })
  }`)

test('pergunta à parte no Antigravity: uma cópia que só lê, some da lista e é apagada pelo nome dela', async () => {
  const a = agy(), asked = { cwd: a.dir, session: 'origem', history: [{ question: 'antes?', response: 'sim' }], env: a.env }
  assert.deepEqual(await askAside('antigravity', { ...asked, question: 'que cor?' }), { text: 'azul' })
  assert.ok(passing.has('copia'))
  const clean = await until(() => a.heard().find(item => item.method === 'clean'))
  assert.deepEqual(clean.params, ['clean', '--yes', 'copia'])
  const heard = a.heard(), at = (method: string) => heard.find(item => item.method === method)!.params
  assert.deepEqual([at('session/fork').sessionId, at('session/set_mode'), at('session/prompt').sessionId], ['origem', { sessionId: 'copia', modeId: 'plan' }, 'copia'])
  assert.match(at('session/prompt').prompt[0].text, /Não use nenhuma ferramenta[\s\S]*antes\?[\s\S]*sim[\s\S]*que cor\?/)
})

test('pergunta à parte no Antigravity: a primeira ferramenta encerra a cópia', async () => {
  const a = agy()
  await assert.rejects(askAside('antigravity', { cwd: a.dir, session: 'origem', question: 'liste a pasta', history: [], env: a.env }), /precisaria usar ferramentas/)
  await until(() => a.heard().some(item => item.method === 'clean'))
})

test('Codex: pergunta à parte em cópia que não é guardada e só lê; skills da pasta; alvo da revisão', async () => {
  const c = pretend('codex', `
  const notice = (method, params) => send({ method, params: { threadId: 'copia', ...params } })
  if (m.method === 'initialize') reply({})
  else if (m.method === 'skills/list') reply({ data: [{ cwd: 'x', skills: [{ name: 'publicar', description: 'Publica o site', enabled: true }, { name: 'velha', enabled: false }] }] })
  else if (m.method === 'thread/fork') reply({ thread: { id: 'copia' } })
  else if (m.method === 'turn/start') { reply({}); notice('item/completed', { item: { type: 'agentMessage', text: 'azul' } }); notice('turn/completed', { turn: { status: 'completed' } }) }`)
  assert.deepEqual(await codexAside(c.dir, 'origem', 'que cor?', c.env, 9000), { text: 'azul' })
  const fork = c.heard().find(item => item.method === 'thread/fork')!.params
  assert.deepEqual([fork.threadId, fork.ephemeral, fork.sandbox, fork.approvalPolicy], ['origem', true, 'read-only', 'never'])
  assert.deepEqual(await codexSkills(c.dir, c.env), [{ name: 'publicar', description: 'Publica o site', own: true }])
  assert.deepEqual(['/review', '/review base main', '/review commit abc1', '/review só a segurança', '/revisar'].map(reviewTarget),
    [{ type: 'uncommittedChanges' }, { type: 'baseBranch', branch: 'main' }, { type: 'commit', sha: 'abc1' }, { type: 'custom', instructions: 'só a segurança' }, undefined])
})
