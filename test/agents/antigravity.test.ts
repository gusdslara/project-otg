import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Acp, acpUsage, formQuestions } from '../../src/agents.ts'
import type { Data } from '../../src/common.ts'
import { acpImages, acpTool } from '../../src/messages.ts'

const schema = { type: 'object', properties: {
  q1: { type: 'string', title: 'Qual cor?', oneOf: [{ const: '1', title: 'Azul' }, { const: '2', title: 'Verde' }] }, q1_other: { type: 'string', title: 'Other' },
  q2: { type: 'array', title: 'Quais testes?', items: { anyOf: [{ const: '1', title: 'Unitário' }, { const: '2', title: 'Tela' }] } }, q2_other: { type: 'string', title: 'Other' },
} }

test('formulário vira pergunta com opções e a resposta volta no formato pedido', () => {
  const form = formQuestions(schema)!
  assert.deepEqual(form.questions.map(item => [item.question, item.multiSelect, item.options.map((option: Data) => option.label)]), [['Qual cor?', false, ['Azul', 'Verde']], ['Quais testes?', true, ['Unitário', 'Tela']]])
  assert.deepEqual(form.content({ 'Qual cor?': 'Verde', 'Quais testes?': ['Tela', 'Carga'] }), { q1: '2', q2: ['2'], q2_other: 'Carga' })
  assert.deepEqual(form.content({ 'Qual cor?': 'Roxo', 'Quais testes?': 'Unitário' }), { q1_other: 'Roxo', q2: ['1'] })
  const same = formQuestions({ properties: { a: { type: 'string', title: 'Nome?' }, b: { type: 'string', title: 'Nome?' }, c: { type: 'boolean', title: 'Seguir?' } } })!
  assert.deepEqual(same.content({ 'Nome?': 'x', 'Nome? (2)': 'y', 'Seguir?': 'Não' }), { a: 'x', b: 'y', c: false })
  assert.equal(formQuestions({ properties: { n: { type: 'integer' } } }), undefined, 'o que não é pergunta continua sendo formulário')
})

test('ferramentas do Antigravity mostram comando, tarefas e imagens', () => {
  const command = acpTool({ toolCallId: 'a', name: 'run_command', title: 'npm test', kind: 'execute', rawInput: { CommandLine: 'npm test', WaitMsBeforeAsync: 1 } })
  assert.deepEqual([command.name, command.title, command.kind, command.input], ['run_command', 'npm test', 'command', 'npm test'])
  const steps = acpTool({ toolCallId: 'b', name: 'update_steps', title: 'Run update_steps', kind: 'other', rawInput: { steps: [{ title: 'Ler', status: 'done' }, { title: 'Criar', status: 'in_progress' }] } })
  assert.deepEqual([steps.kind, steps.title, steps.todos], ['plan', 'Atualizou a lista de tarefas', [{ text: 'Ler', state: 'completed' }, { text: 'Criar', state: 'in_progress' }]])
  const dir = mkdtempSync(join(tmpdir(), 'otg-agy-')), file = join(dir, 'a.png')
  try {
    writeFileSync(file, 'x')
    const read = { toolCallId: 'c', kind: 'read', status: 'completed', locations: [{ path: file }, { path: join(dir, 'falta.png') }] }
    assert.deepEqual(acpImages(read, acpTool(read)).map(item => [item.mime, item.name]), [['image/png', 'a.png']])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('uso do turno soma ao que a conversa já tinha, sem contar duas vezes', () => {
  const update = { used: 100, size: 1000, _meta: { antigravity: { turnUsage: { inputTokens: 10, cachedReadTokens: 5, outputTokens: 2 } } } }
  const before = { inputTokens: 100, outputTokens: 20 }
  assert.deepEqual(acpUsage(update, before), { contextTokens: 100, contextWindow: 1000, inputTokens: 115, cacheReadTokens: 5, outputTokens: 22 })
  assert.deepEqual(acpUsage(update, before), acpUsage(update, before))
  assert.deepEqual(acpUsage({ used: 0, size: 9 }, before), { contextWindow: 9 }, 'a conversa não volta a zero no começo do turno')
})

test('permissão guardada vale só para o mesmo comando; login vencido é dito com clareza', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'otg-agy-')), path = process.env.PATH
  writeFileSync(join(dir, 'agy'), `#!${process.execPath}
const send = message => console.log(JSON.stringify({ jsonrpc: '2.0', ...message }))
const waiting = new Map(); let next = 0
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const m = JSON.parse(line)
  if (m.method === 'initialize') return send({ id: m.id, result: { protocolVersion: 1 } })
  if (m.method === 'session/new') return send({ id: m.id, error: { code: -32000, message: 'Authentication required' } })
  if (m.method === 'pedir') {
    const id = 'p' + ++next; waiting.set(id, m.id)
    return send({ id, method: 'session/request_permission', params: { toolCall: { kind: 'execute', title: 'Run run_command', rawInput: { CommandLine: m.params.comando, toolSummary: 'resumo ' + next } }, options: [{ optionId: 'allow', kind: 'allow_once', name: 'Allow' }, { optionId: 'deny', kind: 'reject_once', name: 'Deny' }] } })
  }
  send({ id: waiting.get(m.id), result: m.result })
})`)
  chmodSync(join(dir, 'agy'), 0o755)
  const asked: string[] = [], kept = new Set<string>(), signal = AbortSignal.timeout(10_000)
  try {
    process.env.PATH = dir + ':' + path
    const acp = new Acp(dir, async data => { asked.push(data.summary); return { option: 'otg_session' } }, () => {}, { has: key => kept.has(key), add: key => void kept.add(key), list: () => [...kept] })
    try {
      await acp.initialize(signal)
      for (const comando of ['npm test', 'npm test', 'rm -rf x']) assert.equal((await acp.call('pedir', { comando }, signal)).outcome.optionId, 'allow')
      assert.deepEqual(asked, ['npm test', 'rm -rf x'])
      await assert.rejects(acp.call('session/new', {}, signal), /^Error: Login vencido no Antigravity/)
    } finally { acp.close() }
  } finally { process.env.PATH = path; rmSync(dir, { recursive: true, force: true }) }
})
