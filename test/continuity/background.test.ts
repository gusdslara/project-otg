import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { unsharpened } from '../../src/messages.ts'
import { hostApp, until } from '../host-app.ts'

// Claude Code answers and leaves a command running: its program stays open until that ends, and takes other messages meanwhile. Measured with the real one.
type Program = { heard: string[]; model?: string; mode?: string; closed: boolean; ended: boolean }
const fake: { programs: Program[]; query: (call: { prompt: AsyncIterable<Data>; options: Data }) => Data } = { programs: [], query: ({ prompt, options }) => {
  const program: Program = { heard: [], closed: false, ended: false, model: options.model, mode: options.permissionMode }, out: Data[] = []
  fake.programs.push(program)
  let wake = () => {}, open = true, background = false
  const say = (...rows: Data[]) => { out.push(...rows.map(row => ({ session_id: 'claude-1', ...row }))); wake() }
  const answer = (text: string) => say({ type: 'system', subtype: 'init' }, { type: 'assistant', message: { model: 'falso', content: [{ type: 'text', text }] } }, { type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: 'end_turn' } } }, { type: 'result', subtype: 'success', stop_reason: 'end_turn' })
  const inBackground = (tasks: Data[]) => say({ type: 'system', subtype: 'background_tasks_changed', tasks })
  const file = join(options.cwd, 'acabou')
  void (async () => {
    for await (const { message } of prompt) {
      // The notice about what was interrupted has a test of its own.
      const text = unsharpened(message.content)
      program.heard.push(text)
      if (/roda os testes/.test(text)) {
        say({ type: 'assistant', message: { model: 'falso', content: [{ type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'bun test', run_in_background: true } }] } },
          { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'Command running in background with ID: t1. Output is being written to: ' + join(options.cwd, 'saida') }] } })
      }
      if (/fundo/.test(text)) { background = true; inBackground([{ task_id: 't1', task_type: 'local_bash', description: 'Rodar as suítes' }]) }
      if (/demora/.test(text)) continue
      answer('Ouvi: ' + text)
    }
    open = false; wake()
  })()
  const timer = setInterval(() => { if (!background || !existsSync(file)) return; background = false; program.ended = true; say({ type: 'system', subtype: 'task_notification', task_id: 't1', tool_use_id: 'u1', status: 'completed', output_file: join(options.cwd, 'saida'), summary: 'completed (exit code 0)' }); inBackground([]); answer('As suítes passaram.') }, 20)
  options.abortController.signal.addEventListener('abort', () => { program.closed = true; wake() })
  async function* run() {
    while (!program.closed) {
      if (out.length) yield out.shift()!
      else if (!open && !background) return
      else await new Promise<void>(done => { wake = done })
    }
    throw new Error('aborted')
  }
  return Object.assign(run(), { close() { clearInterval(timer) }, setModel: async (model: string) => { program.model = model }, applyFlagSettings: async () => {}, setPermissionMode: async (mode: string) => { program.mode = mode } })
} }
;(globalThis as Data).fakeBackground = fake
registerHooks({ resolve: (name, context, next) => name !== '@anthropic-ai/claude-agent-sdk' ? next(name, context) : { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(`
  export const query = call => globalThis.fakeBackground.query(call)
  export const listSessions = async () => [], getSessionMessages = async () => [], getSessionInfo = async () => undefined`) } })

const world = async (text: string) => {
  fake.programs = []
  const a = hostApp(), { id } = a.store.create('otg', 'claude', 'Conversa', null)
  const queue = () => a.store.queue(id).map(item => item.text)
  const send = (text: string, more: Data = {}) => a.call('POST', 'message', { session: id, text, ...more })
  const said = () => a.store.page(id).map(row => row.role + ': ' + row.text)
  await send(text)
  return { a, id, queue, send, said, change: (body: Data) => a.call('POST', 'queue', { session: id, ...body }), end: () => writeFileSync(join(a.project, 'acabou'), '') }
}
const resting = (w: Awaited<ReturnType<typeof world>>) => until(async () => /segundo plano: Rodar as suítes/.test(String((await w.a.line(w.id)).situationText)))

test('com um comando em segundo plano, a fila segue na hora, em ordem, sem encerrar o comando; a conversa só termina depois dele', async () => {
  const w = await world('deixe em fundo')
  try {
    await resting(w)
    for (const text of ['primeira', 'segunda', 'terceira']) await w.send(text)
    await until(() => w.said().includes('assistant: Ouvi: terceira'))
    assert.deepEqual([fake.programs.length, fake.programs[0]!.heard.slice(1), fake.programs[0]!.closed, w.queue()], [1, ['primeira', 'segunda', 'terceira'], false, []])
    await resting(w)
    assert.equal((await w.a.line(w.id)).situation, 'working')
    w.end()
    await w.a.line(w.id, 'done')
    assert.equal(w.said().at(-1), 'assistant: As suítes passaram.')
    assert.deepEqual(w.said().filter(row => row.startsWith('user')), ['user: deixe em fundo', 'user: primeira', 'user: segunda', 'user: terceira'])
  } finally { w.a.close() }
})

test('o comando que ficou em segundo plano recebe o resultado quando termina, e os testes dele também', async () => {
  const w = await world('roda os testes em fundo')
  try {
    await resting(w)
    const tool = () => w.a.store.page(w.id).find(row => row.role === 'tool')!.tool
    assert.match(tool().output, /^Command running in background/)
    writeFileSync(join(w.a.project, 'saida'), ' 12 pass\n 0 fail\nRan 12 tests across 2 files. [1.2s]\n')
    w.end()
    const line = await w.a.line(w.id, 'done')
    assert.deepEqual([tool().state, /^12 pass/.test(tool().output), line.tests?.state], ['done', true, 'passed'])
  } finally { w.a.close() }
})

test('queda enquanto a IA só esperava o segundo plano: a conversa não vira concluída, ela volta sabendo o que foi cortado', async () => {
  const w = await world('deixe em fundo')
  try {
    await resting(w)
    w.a.restart()
    await until(() => fake.programs.length === 2 && fake.programs[1]!.heard.length)
    assert.match(fake.programs[1]!.heard[0]!, /segundo plano e pode ter sido cortado antes do fim: Rodar as suítes\./)
    // Told to go on, it leaves the command in background again, and now that one ends.
    await resting(w)
    w.end()
    await w.a.line(w.id, 'done')
    assert.equal(w.said().at(-1), 'assistant: As suítes passaram.')
    assert.deepEqual(w.a.store.restOf(w.id), [], 'terminou, não resta nada')
    // One that ended for real stays as it is after a fall.
    w.a.restart()
    await wait(150)
    assert.deepEqual([(await w.a.line(w.id)).situation, fake.programs.length], ['done', 2])
  } finally { w.a.close() }
})

test('o que já estava na fila sai quando a IA responde, e com o modelo e o modo pedidos', async () => {
  const w = await world('demora')
  try {
    await until(() => fake.programs[0]?.heard.length)
    await w.send('deixe em fundo')
    await w.send('com outro modelo', { model: 'sonnet', mode: 'plan' })
    assert.equal(w.queue().length, 2)
    // The one that takes long is stopped by the person who sends another now.
    const [first] = w.a.store.queue(w.id)
    assert.equal((await w.change({ action: 'send', id: first!.id })).status, 200)
    await until(() => w.said().includes('assistant: Ouvi: com outro modelo'))
    assert.deepEqual(fake.programs.map(program => program.heard), [['demora'], ['deixe em fundo', 'com outro modelo']])
    assert.deepEqual([fake.programs[1]!.model, fake.programs[1]!.mode, fake.programs[1]!.closed], ['sonnet', 'plan', false])
  } finally { w.a.close() }
})

test('enviar agora: a escolhida passa na frente das outras, e o resto da fila segue depois dela', async () => {
  const w = await world('demora')
  try {
    await until(() => fake.programs[0]?.heard.length)
    for (const text of ['um', 'dois', 'três']) await w.send(text)
    await w.change({ action: 'send', id: w.a.store.queue(w.id)[2]!.id })
    await until(() => w.said().includes('assistant: Ouvi: dois'))
    assert.deepEqual(w.said().filter(row => row.startsWith('user')), ['user: demora', 'user: três', 'user: um', 'user: dois'])
    assert.equal((await w.change({ action: 'send', id: 'nao-existe' })).status, 409)
  } finally { w.a.close() }
})

test('parar segura a fila; continuar solta a fila inteira, e enviar uma também', async () => {
  const w = await world('demora')
  try {
    await until(() => fake.programs[0]?.heard.length)
    for (const text of ['um', 'dois']) await w.send(text)
    await w.a.call('POST', 'interrupt', { session: w.id })
    await w.a.line(w.id, 'interrupted')
    await wait(100)
    assert.deepEqual(w.queue(), ['um', 'dois'], 'parada, ela espera a pessoa')
    w.a.restart()
    assert.deepEqual([(await w.a.line(w.id)).situation, w.queue()], ['interrupted', ['um', 'dois']], 'também depois de reiniciar')
    assert.equal((await w.change({ action: 'continue' })).status, 200)
    await w.a.line(w.id, 'done')
    assert.deepEqual([w.queue(), w.said().filter(row => row.startsWith('user'))], [[], ['user: demora', 'user: um', 'user: dois']])
    assert.equal((await w.change({ action: 'continue' })).status, 409, 'vazia')
  } finally { w.a.close() }
})

test('uma mensagem que chega no instante em que o turno acaba não fica esquecida na fila', async () => {
  const w = await world('demora')
  try {
    await until(() => fake.programs[0]?.heard.length)
    const settle = w.a.store.settle.bind(w.a.store)
    w.a.store.settle = (...args) => { w.a.store.settle = settle; settle(...args); w.a.store.enqueue(w.id, 'por um triz', []) }
    await w.a.call('POST', 'interrupt', { session: w.id })
    await w.a.line(w.id, 'interrupted')
    assert.deepEqual(w.queue(), ['por um triz'], 'a de quem parou espera')
    w.a.store.settle = (...args) => { w.a.store.settle = settle; settle(...args); w.a.store.enqueue(w.id, 'outra por um triz', []) }
    await w.change({ action: 'continue' })
    await until(() => w.said().includes('assistant: Ouvi: outra por um triz'))
  } finally { w.a.close() }
})
