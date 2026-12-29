import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import type { Data } from '../src/common.ts'
import { contextOf } from '../src/context.ts'
import { hostApp, until } from './host-app.ts'

// The context of a conversation, over a Claude Code that only pretends. The messages and the numbers are the ones of the real one.
type Program = { options: Data; heard: string[]; flags: Data[]; go?: () => void }
const RAW = {
  categories: [{ id: 'system_prompt', kind: 'used', tokens: 3000 }, { id: 'system_tools', kind: 'used', tokens: 8000 }, { id: 'mcp_tools', kind: 'used', tokens: 900 }, { id: 'memory_files', kind: 'used', tokens: 500 }, { id: 'messages', kind: 'used', tokens: 7600 }, { id: 'mcp_tools_deferred', kind: 'deferred', tokens: 14000 }, { id: 'free_space', kind: 'free', tokens: 1 }],
  totalTokens: 20_000, rawMaxTokens: 200_000, isAutoCompactEnabled: true, autoCompactThreshold: 167_000,
  messageBreakdown: { userMessageTokens: 100, assistantMessageTokens: 0, toolCallTokens: 1500, toolResultTokens: 4000, attachmentTokens: 21_000 },
  mcpTools: [{ serverName: 'banco', tokens: 400 }, { serverName: 'banco', tokens: 500 }, { serverName: 'longe', tokens: 9000, isLoaded: false }], memoryFiles: [{ path: '/x/CLAUDE.md', tokens: 500 }],
}
const fake: { programs: Program[]; refuse?: string; query: (call: { prompt: AsyncIterable<Data>; options: Data }) => Data } = { programs: [], query: ({ prompt, options }) => {
  const program: Program = { options, heard: [], flags: [] }
  fake.programs.push(program)
  let closed = false, left = () => {}
  const gone = new Promise<void>(done => { left = done })
  options.abortController?.signal.addEventListener('abort', () => { closed = true; left() })
  async function* run() {
    for await (const { message } of prompt) {
      const text = String(message.content)
      program.heard.push(text)
      const say = (row: Data) => ({ session_id: 'claude-1', ...row })
      yield say({ type: 'system', subtype: 'init' })
      if (/demora/.test(text)) await Promise.race([gone, new Promise<void>(done => { program.go = done })])
      if (/cai/.test(text)) throw new Error('caiu')
      if (closed) throw new Error('aborted')
      if (text.startsWith('/compact')) {
        yield say({ type: 'system', subtype: 'status', status: 'compacting' })
        if (fake.refuse) yield say({ type: 'system', subtype: 'status', status: null, compact_result: 'failed', compact_error: fake.refuse })
        else yield say({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 88_000 } })
      } else {
        if (/enche/.test(text)) yield say({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 70_400 } })
        yield say({ type: 'assistant', message: { model: 'falso', usage: { input_tokens: 31_000, output_tokens: 10 }, content: [{ type: 'text', text: 'Ouvi: ' + text }] } })
      }
      yield say({ type: 'result', subtype: 'success', stop_reason: 'end_turn', modelUsage: { falso: { contextWindow: 200_000, inputTokens: 1, outputTokens: 1 } } })
    }
  }
  return Object.assign(run(), { close() {}, getContextUsage: async () => RAW, applyFlagSettings: async (flags: Data) => { program.flags.push(flags) } })
} }
;(globalThis as Data).fakeContext = fake
registerHooks({ resolve: (name, context, next) => name !== '@anthropic-ai/claude-agent-sdk' ? next(name, context) : { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(`
  export const query = call => globalThis.fakeContext.query(call)
  export const listSessions = async () => [], getSessionMessages = async () => [], getSessionInfo = async () => undefined`) } })

const world = async (text?: string, agent = 'claude') => {
  fake.programs = []; fake.refuse = undefined
  const a = hostApp(), { id } = a.store.create('otg', agent, 'Conversa', null)
  const send = (text: string) => a.call('POST', 'message', { session: id, text })
  const act = (body: Data) => a.call('POST', 'session', { session: id, ...body })
  const said = () => a.store.page(id).map(row => row.role + ': ' + row.text)
  if (text) { await send(text); if (!/demora/.test(text)) await a.line(id, 'done') }
  return { a, id, send, act, said, context: async () => (await a.call('GET', 'sessions/' + id, {}, { query: { context: '1' } })).body as Data }
}

test('do que o contexto é feito: cada parte com os maiores dentro, sem o que só entra quando a IA precisa', () => {
  const { parts, ...rest } = contextOf(RAW)
  assert.deepEqual(rest, { total: 20_000, window: 200_000, later: 14_000, auto: 167_000 })
  assert.deepEqual(parts, [
    // The attachments repeat what is counted apart: they would pass the total of the conversation.
    { id: 'messages', tokens: 7600, items: [{ name: 'results', tokens: 4000 }, { name: 'calls', tokens: 1500 }, { name: 'user', tokens: 100 }] },
    { id: 'system', tokens: 11_000 }, { id: 'mcp', tokens: 900, items: [{ name: 'banco', tokens: 900 }] }, { id: 'memory', tokens: 500, items: [{ name: '/x/CLAUDE.md', tokens: 500 }] },
  ])
  assert.equal(contextOf({ ...RAW, isAutoCompactEnabled: false }).auto, 'off')
})

test('a conta de uma conversa parada não muda a conversa: abre uma cópia que não é guardada', async () => {
  const w = await world('oi')
  try {
    const found = await w.context()
    assert.deepEqual([found.known, found.total, found.auto, found.chosen, found.can], [true, 20_000, 167_000, null, { now: true, keep: true, off: true, at: { min: 67_000, max: 167_000 } }])
    const { options, heard } = fake.programs.at(-1)!
    assert.deepEqual([options.resume, options.forkSession, options.persistSession, options.settings, heard], ['claude-1', true, false, { disableAllHooks: true }, []])
    assert.deepEqual(w.said(), ['user: oi', 'assistant: Ouvi: oi'])
  } finally { w.a.close() }
})

test('compactar agora leva o que guardar, diz de quanto para quanto, e o medidor cai na hora', async () => {
  const w = await world('oi')
  try {
    assert.equal((await w.act({ action: 'compact', keep: ' a cor\n e o prazo ' })).status, 200)
    await until(() => w.said().at(-1)?.startsWith('system'))
    await w.a.line(w.id, 'done')
    assert.deepEqual(w.said().slice(2), ['user: /compact a cor e o prazo', 'system: Contexto compactado: de 88 para 20 mil tokens.'])
    assert.equal(w.a.store.page(w.id).at(-1)!.compacted, true)
    const { usage } = await w.a.line(w.id)
    assert.deepEqual([usage.contextTokens, usage.contextWindow, usage.compactedAt > 0], [20_000, 200_000, true])
    // When it is not possible the conversation says why, and does not pass as done.
    fake.refuse = 'Not enough messages to compact.'
    await w.act({ action: 'compact' })
    assert.equal((await w.a.line(w.id, 'error')).reason, 'O contexto não foi compactado: Not enough messages to compact.')
    // The next one does not take it for something the AI did not hear.
    await w.send('segue')
    await until(() => fake.programs.at(-1)!.heard.includes('segue'))
    assert.deepEqual(fake.programs.at(-1)!.heard, ['segue'])
    await w.a.line(w.id, 'done')
    // And what a fall kept from the AI is not lost under a summary.
    await w.send('cai')
    await w.a.line(w.id, 'error')
    assert.equal((await w.act({ action: 'compact' })).body.error, 'A IA ainda não ouviu a sua última mensagem. Continue a conversa antes de compactar.')
  } finally { w.a.close() }
})

test('com a IA trabalhando, compactar espera a vez na fila, uma vez só', async () => {
  const w = await world('demora')
  try {
    await until(() => fake.programs[0]?.go)
    const first = await w.act({ action: 'compact' })
    assert.deepEqual([first.status, first.body.queued, w.a.store.queue(w.id).map(item => item.text)], [202, true, ['/compact']])
    const again = await w.act({ action: 'compact', keep: 'outra' })
    assert.deepEqual([again.status, again.body.error], [409, 'Já há um pedido para compactar na fila.'])
    fake.programs[0]!.go!()
    await until(() => w.said().includes('system: Contexto compactado: de 88 para 20 mil tokens.'))
    assert.equal(w.a.store.queue(w.id).length, 0)
  } finally { w.a.close() }
})

test('o ponto escolhido vale no turno aberto e nos próximos, e compactar sozinho fica registrado', async () => {
  const w = await world('demora')
  try {
    await until(() => fake.programs[0]?.go)
    assert.equal((await w.act({ action: 'compact-at', at: 70_000 })).status, 200)
    // Claude Code counts from a window, and compacts 33 thousand tokens before the end of it.
    const wanted = { autoCompactEnabled: true, autoCompactWindow: 103_000 }
    await until(() => fake.programs[0]!.flags.length)
    assert.deepEqual(fake.programs[0]!.flags, [wanted])
    fake.programs[0]!.go!()
    await w.a.line(w.id, 'done')
    await w.send('enche')
    await until(() => w.said().at(-1) === 'assistant: Ouvi: enche')
    await w.a.line(w.id, 'done')
    assert.ok(w.said().includes('system: Contexto compactado sozinho: de 70 para 31 mil tokens.'))
    const settings = () => { const { autoCompactEnabled, autoCompactWindow } = fake.programs.at(-1)!.options.settings; return { autoCompactEnabled, autoCompactWindow } }
    assert.deepEqual(settings(), wanted)
    const found = await w.context()
    assert.deepEqual([found.chosen, found.auto, found.window], [70_000, 70_000, 200_000])
    await w.act({ action: 'compact-at', at: 'off' })
    await w.send('mais uma')
    await until(() => w.said().at(-1) === 'assistant: Ouvi: mais uma')
    await w.a.line(w.id, 'done')
    assert.deepEqual(settings(), { autoCompactEnabled: false, autoCompactWindow: undefined })
    await w.act({ action: 'compact-at', at: null })
    assert.equal((await w.context()).chosen, null)
    for (const at of [500, 'nunca', 70_000.5, undefined]) assert.equal((await w.act({ action: 'compact-at', at })).status, 400, String(at))
  } finally { w.a.close() }
})

test('quem não deixa escolher diz por quê, e uma conversa que não começou não tem o que compactar', async () => {
  const agy = await world(undefined, 'antigravity')
  try {
    const found = await agy.context()
    assert.deepEqual([found.known, found.can], [false, { now: false, keep: false, off: false, why: { text: 'O Antigravity não deixa escolher quando a conversa se compacta sozinha.' } }])
    for (const body of [{ action: 'compact' }, { action: 'compact-at', at: 70_000 }]) assert.equal((await agy.act(body)).status, 409)
    // Once it began it can be compacted when the person asks, and only the point stays out.
    await agy.send('oi')
    await agy.a.line(agy.id, 'done')
    assert.equal((await agy.context()).can.now, true)
    assert.equal((await agy.act({ action: 'compact' })).status, 200)
    await until(() => agy.said().includes('system: Contexto compactado.'))
    assert.ok(agy.a.prompts().includes('/compact'))
    assert.equal((await agy.act({ action: 'compact-at', at: 70_000 })).status, 409)
  } finally { agy.a.close() }
  const codex = await world(undefined, 'codex')
  try {
    const found = await codex.context()
    assert.deepEqual([found.can, found.why.text], [{ now: false, keep: false, off: false, at: { min: 67_000, max: 167_000 } }, 'O Codex não conta do que o contexto é feito.'])
    assert.equal((await codex.act({ action: 'compact' })).body.error, 'A conversa ainda não começou.')
    assert.equal((await codex.act({ action: 'compact-at', at: 'off' })).status, 400)
  } finally { codex.a.close() }
})
