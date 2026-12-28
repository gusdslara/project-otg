import assert from 'node:assert/strict'
import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { missing, PASSWORD, world } from '../compat/world.ts'
import { until } from '../host-app.ts'
import { startPostgres, stopCluster } from '../kanban/support.ts'

await startPostgres()
after(stopCluster)
const NEW = 'um cavalo correto grampeia'

test('o painel vai da 0.3.1 para esta versão, volta e vai de novo sobre o mesmo banco: ninguém ganha acesso e nenhum card se perde', { skip: missing(), timeout: 180_000 }, async () => {
  const w = await world()
  const titles = async (token: string) => { const { status, body } = await w.call('GET', '/v1/kanban/board', token); assert.equal(status, 200, JSON.stringify(body)); return (body.cards as Data[]).map(card => card.title).sort() }
  const enters = async (token: string) => (await w.call('GET', '/v1/kanban/board', token)).status
  try {
    await w.start('0.3.1')
    const first = await w.call('POST', '/v1/login', '', { password: PASSWORD })
    assert.equal(first.status, 200, JSON.stringify(first.body))
    const browser = String(first.body.token)
    const { projects } = (await w.call('POST', '/host/notebook/kanban/register', 'maquina', { projects: [{ path: '/repos/app', name: 'app', repo: 'exemplo/app' }] })).body
    const card = async (title: string, token: string) => { const made = await w.call('POST', '/v1/kanban/cards', token, { title, spec: 'x', acceptance: [], project: projects[0].id, column: 'ideas' }); assert.ok(made.status < 300, JSON.stringify(made.body)) }
    await card('escrito na 0.3.1', browser)
    assert.equal(await enters('fone'), 200)

    // The update: the same browser and the same phone go on, and the password becomes the one of an account.
    await w.start('nova')
    assert.deepEqual([await enters(browser), await enters('fone')], [200, 200])
    assert.equal((await w.call('POST', '/v1/elevate', browser, { password: PASSWORD })).status, 200)
    const invited = await w.call('POST', '/v1/users', browser, { name: 'Rui', email: 'rui', role: 'admin', groups: [], grants: [] })
    assert.ok(invited.status < 300, JSON.stringify(invited.body))
    // Two people more: one who only looks, and one who was an administrator and is not any more.
    const enter = async (name: string, role: string) => {
      const made = name === 'rui' ? invited : await w.call('POST', '/v1/users', browser, { name, email: name, role, groups: [], grants: [] })
      const reply = await w.call('POST', '/v1/invite', '', { token: String(made.body.inviteUrl).split('/').at(-1)!, password: NEW })
      assert.equal(reply.status, 200, JSON.stringify([made.body, reply.body]))
      return { id: reply.body.user.id as string, token: reply.body.token as string }
    }
    const viewer = await enter('bia', 'support'), rui = await enter('rui', 'admin')
    assert.equal(await enters(viewer.token), 200)
    assert.ok((await w.call('PATCH', '/v1/users/' + rui.id, browser, { role: 'support' })).status < 300)
    const changed = await w.call('POST', '/v1/me/password', browser, { current: PASSWORD, next: NEW })
    assert.equal(changed.status, 200, JSON.stringify(changed.body))
    const added = await w.call('POST', '/v1/machines', browser, { id: 'vps-dev', name: 'vps-dev', role: 'dev' })
    assert.ok(added.status < 300, JSON.stringify(added.body))
    await card('escrito na versão nova', browser)
    // A setting that version 0.3.1 does not know.
    const docs = async (token: string) => ((await w.call('GET', '/v1/kanban/projects', token)).body.projects as Data[]).map(item => [item.name, item.docs]).sort()
    assert.deepEqual(await docs(browser), [['app', 'card']])
    assert.equal((await w.call('PATCH', '/v1/kanban/projects/' + projects[0].id, browser, { docs: 'off' })).status, 200)

    // Back, without touching the database or the state.
    await w.start('0.3.1')
    assert.deepEqual(await titles('fone'), ['escrito na 0.3.1', 'escrito na versão nova'])
    // Version 0.3.1 has no roles: whoever is not an administrator now would become the owner. None of them enters.
    assert.deepEqual([await enters(viewer.token), await enters(rui.token)], [401, 401])
    assert.equal((await w.call('POST', '/v1/login', '', { password: NEW })).status, 401)
    const again = await w.call('POST', '/v1/login', '', { password: PASSWORD })
    assert.equal(again.status, 200)
    // It only knows the machines written in relay.json.
    assert.deepEqual((again.body.machines as Data[]).map(item => item.id), ['notebook'])
    await card('escrito depois da volta', String(again.body.token))
    const other = await w.call('POST', '/host/notebook/kanban/register', 'maquina', { projects: [{ path: '/repos/app', name: 'app', repo: 'exemplo/app' }, { path: '/repos/site', name: 'site', repo: 'exemplo/site' }] })
    assert.equal(other.status, 200, JSON.stringify(other.body))

    // And forward again: the accounts, the roles and the new password are where they were.
    await w.start('nova')
    assert.equal((await w.call('POST', '/v1/login', '', { email: 'bia', password: NEW })).body.user?.role, 'support')
    const everything = await titles('fone')
    assert.deepEqual(everything, ['escrito depois da volta', 'escrito na 0.3.1', 'escrito na versão nova'])
    assert.deepEqual(await docs('fone'), [['app', 'off'], ['site', 'card']])
    assert.equal((await w.call('POST', '/v1/login', '', { password: PASSWORD })).status, 401)
    // The machine made the token of this phone, and only that machine opens with it.
    const reach = async (token: string) => ((await w.call('GET', '/v1/machines', token)).body.items as Data[]).map(item => item.id).sort()
    assert.deepEqual([await reach('fone'), await reach(String((await w.call('POST', '/v1/login', '', { password: NEW })).body.token))], [['notebook'], ['notebook', 'vps-dev']])
  } finally { await w.close() }
})

test('com a cópia do estado de antes, a 0.3.1 volta exatamente como estava', { skip: missing(), timeout: 120_000 }, async () => {
  const w = await world(), copy = join(w.base, 'copia')
  try {
    await w.start('0.3.1')
    const token = String((await w.call('POST', '/v1/login', '', { password: PASSWORD })).body.token)
    cpSync(w.state, copy, { recursive: true })
    await w.start('nova')
    assert.equal((await w.call('POST', '/v1/logout', token)).status, 200)
    await w.start('0.3.1')
    assert.equal((await w.call('GET', '/v1/kanban/board', token)).status, 401)
    // The logout of the new version holds: only the copy brings that login back.
    await w.stop()
    rmSync(w.state, { recursive: true }); cpSync(copy, w.state, { recursive: true })
    await w.start('0.3.1')
    assert.ok(!existsSync(join(w.state, 'identity.json')))
    assert.equal(JSON.parse(readFileSync(join(w.state, 'access.json'), 'utf8')).owners.length, 1)
    assert.equal((await w.call('GET', '/v1/kanban/board', token)).status, 200)
  } finally { await w.close() }
})

test('o login, o aparelho criado com a senha e o pareado por código da 0.3.1 continuam entrando com o painel novo, com a máquina ainda na 0.3.1, depois na nova, e se o painel voltar', { skip: missing(), timeout: 240_000 }, async () => {
  const w = await world()
  try {
    await w.start('0.3.1')
    await w.host('0.3.1')
    const web = String((await w.call('POST', '/v1/login', '', { password: PASSWORD })).body.token)
    const create = async (name: string, more: Data = { direct: true }) => { await w.call('POST', '/v1/elevate', web, { password: PASSWORD }); const made = await w.call('POST', '/pc/notebook/v1/devices', web, { action: 'create', name, ...more }); assert.equal(made.status, 201, JSON.stringify(made.body)); return made.body as { token: string; limited?: true } }
    const phone = (await create('Celular')).token, paired = await w.call('POST', '/pc/notebook/v1/pair', '', { code: w.code('0.3.1'), name: 'Relógio' })
    assert.equal(paired.status, 200, JSON.stringify(paired.body))
    const everyone: Record<string, string> = { web, phone, paired: String(paired.body.token) }
    /** In the machine and in the board: both have to open for each one. The machine may take a moment to be back. */
    const enter = async (when: string) => {
      for (const [who, token] of Object.entries(everyone)) {
        await until(async () => { const { status, body } = await w.call('GET', '/pc/notebook/v1/inventory', token); assert.ok([200, 503].includes(status), when + ', ' + who + ': ' + status + ' ' + JSON.stringify(body)); return status === 200 }, 40_000)
        assert.equal((await w.call('GET', '/v1/kanban/board', token)).status, 200, when + ', ' + who)
      }
    }
    await enter('tudo na 0.3.1')
    await w.start('nova')
    await enter('painel novo, máquina 0.3.1')
    const early = await create('Celular cadastrado antes de a máquina atualizar')
    assert.equal(early.limited, true)
    everyone.early = early.token
    await w.host('nova')
    await enter('painel e máquina novos')
    const late = await create('Celular novo')
    assert.equal(late.limited, undefined)
    everyone.late = late.token
    // The app of version 0.3.1, which signs in with the password after everything else is up to date, and does not say how it calls the machine.
    const older = await create('Celular com o aplicativo de antes', {})
    assert.equal(older.limited, true)
    everyone.older = older.token
    await enter('painel e máquina novos, com aparelho novo')
    const reach = async (token: string) => { const { user, limited } = (await w.call('GET', '/v1/me', token)).body; return [user.role, limited ?? false] }
    assert.deepEqual([await reach(web), await reach(phone), await reach(everyone.paired!), await reach(early.token), await reach(late.token), await reach(older.token)], [['admin', false], ['admin', true], ['admin', true], ['admin', true], ['admin', false], ['admin', true]])
    // The panel goes back and the machine stays: nobody is locked out, also who only came with the new version.
    await w.start('0.3.1')
    await enter('painel de volta na 0.3.1, máquina nova')
    await w.start('nova')
    await enter('painel novo outra vez')
  } finally { await w.close() }
})
