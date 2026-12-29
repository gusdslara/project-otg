import assert from 'node:assert/strict'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import type { Data } from '../../src/common.ts'
import { claudeHook } from '../../src/claude-hook.ts'
import { hostApp, until } from '../host-app.ts'

const row = (cwd: string) => ({ pid: process.pid, sessionId: randomUUID(), cwd, status: 'busy', name: 'Arrumar a loja', startedAt: Date.now() })
const inventory = async (a: ReturnType<typeof hostApp>) => (await a.call('GET', 'inventory')).body as { projects: Data[]; sessions: Data[] }

test('pasta usada pela CLI vira projeto: o repositório de dentro é ele mesmo, e o que foi tirado do painel não volta', async () => {
  const a = hostApp({ timing: { observe: 40 } })
  try {
    const around = join(a.path, 'dev'), shop = join(around, 'loja'), deep = join(shop, 'src/tela'), other = join(a.path, 'fora')
    for (const folder of [deep, join(shop, '.git'), other, join(a.path, '.config/x')]) mkdirSync(folder, { recursive: true })
    const rows = [row(around), row(deep), row(other), row(join(a.path, '.config/x'))]
    a.claude(rows)
    const place = async (at: number) => { const { projects, sessions } = await inventory(a), found = sessions.find(item => item.providerId === rows[at]!.sessionId); return projects.find(item => item.id === found?.project)?.name }
    await until(async () => await place(1) === 'loja')
    assert.deepEqual([await place(0), await place(2), await place(3)], ['dev', 'fora', undefined], 'pasta de programa não é projeto')
    const { id } = (await inventory(a)).projects.find(item => item.name === 'fora')!
    // As the button of the panel leaves it, without the password that it asks for.
    a.store.savePanelProject({ path: realpathSync(other), id, name: 'fora', hidden: true })
    a.restart()
    a.claude([...rows, row(other)])
    await until(async () => await place(1) === 'loja')
    assert.ok(!(await inventory(a)).projects.some(item => item.name === 'fora'))
  } finally { a.close() }
})

test('com autoProjects desligado, nenhuma pasta vira projeto sozinha', async () => {
  const a = hostApp({ config: { autoProjects: false }, timing: { observe: 40 } })
  try {
    mkdirSync(join(a.path, 'fora'))
    a.claude([row(join(a.path, 'fora')), row(a.project)])
    await until(async () => (await inventory(a)).sessions.length === 1)
    assert.deepEqual((await inventory(a)).projects.map(item => item.id), ['otg'])
  } finally { a.close() }
})

test('o .otgignore de uma pasta de cima deixa fora os repositórios, as conversas e os pedidos de permissão do que está nela', async () => {
  const rows: Data[] = []
  let around = ''
  const a = hostApp({ timing: { observe: 40 }, config: { claudeHooks: true }, before: path => {
    around = join(path, 'dev')
    for (const name of ['jobs/cliente/.git', 'jobs/solta', 'loja/.git']) mkdirSync(join(around, name), { recursive: true })
    writeFileSync(join(around, '.otgignore'), '/jobs/\n')
  } })
  try {
    rows.push(row(around), row(join(around, 'jobs/cliente')), row(join(around, 'jobs/solta')), row(join(around, 'loja')))
    a.claude(rows)
    a.store.savePanelProject({ path: realpathSync(around), id: 'dev', name: 'dev', hidden: false })
    // One kept from before the .otgignore existed.
    a.store.savePanelProject({ path: realpathSync(join(around, 'jobs/solta')), id: 'solta', name: 'solta', hidden: false })
    a.restart()
    await until(async () => (await inventory(a)).sessions.length >= 2)
    // A few more looks at the machine: nothing else may come in.
    await new Promise(done => setTimeout(done, 300))
    const { projects, sessions } = await inventory(a)
    assert.deepEqual(projects.map(item => item.name).sort(), ['OTG', 'dev', 'loja'])
    assert.deepEqual(sessions.map(item => item.providerId).sort(), [rows[0]!.sessionId, rows[3]!.sessionId].sort())
    assert.equal(a.host.projectAt(join(around, 'jobs/cliente')), undefined)
    assert.throws(() => a.host.context.addProject({ path: join(around, 'jobs/cliente') }), /otgignore/)
    const config = { claudeHooks: true, projects: [{ id: 'dev', cwd: around }] }, input = { hook_event_name: 'PermissionRequest', session_id: randomUUID(), cwd: join(around, 'jobs/cliente'), tool_name: 'Bash', tool_input: { command: 'ls' } }
    assert.deepEqual(await claudeHook(config, a.store, input), {}, 'o pedido fica no terminal, sem esperar resposta do painel')
    assert.equal(a.store.hooks().length, 0)
  } finally { a.close() }
})
