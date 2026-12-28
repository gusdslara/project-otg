import assert from 'node:assert/strict'
import { mkdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import type { Data } from '../../src/common.ts'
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
