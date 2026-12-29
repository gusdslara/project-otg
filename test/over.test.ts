import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Data } from '../src/common.ts'
import { hostApp, until } from './host-app.ts'

test('uma conversa que falhou é dada por terminada, continua assim depois de reiniciar, e volta a avisar se a IA trabalhar de novo', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('quebra')
    await a.line(id, 'error')
    const over = (await a.call('POST', 'session', { session: id, action: 'dismiss' })).body.session
    assert.deepEqual([over.situation, over.state, over.dismissed, over.situationText], ['idle', 'completed', true, 'Você disse que já terminou.'])
    a.restart()
    assert.equal((await a.line(id)).situation, 'idle')
    await a.call('POST', 'session', { session: id, action: 'restore' })
    assert.deepEqual([(await a.line(id)).situation, (await a.line(id)).dismissed], ['error', false])
    await a.call('POST', 'session', { session: id, action: 'dismiss' })
    await a.call('POST', 'message', { session: id, text: 'quebra de novo' })
    assert.equal((await a.line(id, 'error')).dismissed, false, 'uma falha nova é outra história')
  } finally { a.close() }
})

test('a que trabalha não é dada por terminada, e a que ia continuar sozinha desiste', async () => {
  const a = hostApp({ timing: { retries: [60_000] } })
  try {
    const { id } = await a.start('espera')
    await a.line(id, 'working')
    assert.equal((await a.call('POST', 'session', { session: id, action: 'dismiss' })).status, 409)
    writeFileSync(join(a.path, 'pode'), '')
    await a.line(id, 'done')
    writeFileSync(join(a.path, 'semrede'), '')
    const other = await a.start('sem rede agora')
    await until(async () => (await a.line(other.id)).retry)
    const over = (await a.call('POST', 'session', { session: other.id, action: 'dismiss' })).body.session
    assert.deepEqual([over.situation, over.retry, over.dismissed], ['idle', null, true])
  } finally { a.close() }
})

test('conversa do terminal: a que foi fechada no meio também se encerra; cada subagente aparece com o que faz e abre inteiro', async () => {
  const a = hostApp()
  try {
    const id = randomUUID(), folder = join(a.path, '.claude', 'projects', a.project.replace(/[^a-z0-9]/gi, '-'))
    mkdirSync(join(folder, id, 'subagents', 'workflows', 'w1'), { recursive: true })
    const put = (file: string, row: Data) => appendFileSync(join(folder, file), JSON.stringify({ sessionId: id, cwd: a.project, uuid: randomUUID(), timestamp: new Date().toISOString(), ...row }) + '\n')
    const talk = id + '.jsonl', first = id + '/subagents/agent-a1.jsonl', second = id + '/subagents/workflows/w1/agent-b2.jsonl'
    const user = (text: string) => ({ type: 'user', message: { role: 'user', content: text } })
    const says = (text: string) => ({ type: 'assistant', message: { role: 'assistant', model: 'claude-haiku-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text }] } })
    const uses = (use: string) => ({ type: 'assistant', message: { role: 'assistant', model: 'claude-haiku-5-5', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: use, name: 'Bash', input: { command: 'bun test' } }] } })
    put(talk, user('Divida o trabalho'))
    put(first, { isSidechain: true, ...user('Revise os testes') }); put(first, { isSidechain: true, ...uses('u1') })
    writeFileSync(join(folder, id, 'subagents', 'agent-a1.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Revisar os testes', toolUseId: 'toolu_1' }))
    put(second, { isSidechain: true, ...user('Traduza a tela') }); put(second, { isSidechain: true, ...says('Traduzi as 12 frases.') })
    a.claude([{ pid: 1, cwd: a.project, kind: 'interactive', startedAt: Date.now(), sessionId: id, name: 'Dividir', status: 'busy' }])
    const line = (situation: string) => until(async () => (await a.call('GET', 'inventory')).body.sessions.find((item: Data) => item.providerId === id && item.situation === situation))
    const session = await line('working')
    const ask = async (query: Record<string, string>) => a.call('GET', 'sessions/' + session.id, {}, { query })
    const { items, known } = (await ask({ agents: '1' })).body
    assert.equal(known, true)
    assert.deepEqual(items.map((item: Data) => [item.id, item.role, item.status, item.tool, item.actions, item.model]), [['a1', 'Revisar os testes', 'running', 'toolu_1', 1, 'claude-haiku-5-5'], ['b2', 'Traduza a tela', 'done', undefined, 0, 'claude-haiku-5-5']])
    assert.equal(items[1].summary, 'Traduzi as 12 frases.')
    const open = (await ask({ agent: 'a1' })).body
    assert.deepEqual(open.messages.map((item: Data) => [item.sequence, item.role, item.tool?.state]), [[1, 'user', undefined], [2, 'tool', 'running']])
    put(first, { isSidechain: true, type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: '8 pass' }] } }); put(first, { isSidechain: true, ...says('Os 8 passam.') })
    const after = (await ask({ agent: 'a1' })).body
    assert.deepEqual([after.agent.status, after.messages.at(-1).text, after.messages[1].tool.state], ['done', 'Os 8 passam.', 'done'])
    assert.equal((await ask({ agent: '../../' + id })).status, 404)
    assert.equal((await a.call('POST', 'session', { session: session.id, action: 'dismiss' })).status, 409)
    // The terminal is closed in the middle of the work.
    a.claude([])
    await line('error')
    assert.equal((await a.call('POST', 'session', { session: session.id, action: 'dismiss' })).body.session.situation, 'idle')
    assert.equal((await line('idle')).dismissed, true)
  } finally { a.close() }
})
