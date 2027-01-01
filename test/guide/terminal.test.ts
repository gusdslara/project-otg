import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { guide, type Machine } from '../../src/guide/terminal.ts'

/** A machine of pretend and a person who answers in order. What is left without an answer fails the test. */
function world(answers: string[], change: Partial<Machine> = {}) {
  const said: string[] = [], did: string[] = [], tools: Record<string, string | false | undefined> = { codex: false, github: 'ana' }, projects: string[] = []
  const machine: Machine = {
    panel: async () => ({ url: 'http://localhost:8787', up: true, here: true, pending: !did.includes('account') }), account: async () => { did.push('account') },
    tool: async id => tools[id], install: id => { did.push('install ' + id); return true }, signIn: id => { did.push('sign ' + id); tools[id] = id + '@exemplo.com'; return true },
    projects: () => projects, addProject: async folder => { did.push('project'); projects.push(folder) }, finish: () => { did.push('finish') }, finished: () => false, open: url => { did.push('open ' + url); return true }, ...change,
  }
  return { said, did, machine, left: answers, talk: { say: (text: string) => { said.push(text) }, ask: async (text: string) => { said.push(text); const next = answers.shift(); assert.notEqual(next, undefined, 'pergunta sem resposta: ' + text); return next! } } }
}

test('o guia no terminal cria a conta, instala e conecta uma IA, põe um projeto e abre o painel', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'otg-guia-'))
  try {
    const { talk, machine, did, said, left } = world(['', '1', '9', '', '', folder, ''])
    await guide(talk, machine)
    assert.deepEqual(did, ['account', 'install claude', 'sign claude', 'project', 'finish', 'open http://localhost:8787'])
    assert.deepEqual(left, [])
    assert.ok(said.some(line => line.includes('conectado: claude@exemplo.com'))); assert.ok(said.some(line => line.includes('Não entendi')))
  } finally { rmSync(folder, { recursive: true, force: true }) }
})
test('dá para pular tudo e para voltar; nada é instalado sem ser pedido, e uma pasta que não existe é recusada', async () => {
  const { talk, machine, did, said, left } = world(['n', 'v', 'n', '', '', '/nao/existe/mesmo', ''])
  await guide(talk, machine)
  assert.deepEqual(did, ['finish', 'open http://localhost:8787']); assert.deepEqual(left, [])
  assert.equal(said.filter(line => line.includes('1 de 4')).length, 2); assert.ok(said.some(line => line.startsWith('Esta pasta não existe')))
})
test('uma IA que não instalou não pede a conta', async () => {
  const { talk, machine, did } = world(['n', '1', '', '', ''], { install: () => false })
  await guide(talk, machine)
  assert.ok(!did.some(what => what.startsWith('sign')))
})
