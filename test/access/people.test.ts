import assert from 'node:assert/strict'
import { randomUUID, scryptSync } from 'node:crypto'
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { HOST_ROUTES, RELAY_ROUTES, type Rule } from '../../shared/contract.ts'
import { createDirectory } from '../../src/access/directory.ts'
import { digest, type Data } from '../../src/common.ts'
import { hostApp, until } from '../host-app.ts'
import { cluster, database, skip, startPostgres, stopCluster } from '../kanban/support.ts'
import { PASSWORD, webPassword } from '../people.ts'
import { addUser, folder, listen, world } from './world.ts'

await startPostgres()
after(stopCluster)
const query = async (url: string, work: (client: any) => Promise<unknown>) => {
  const { default: pg } = await import('pg')
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try { return await work(client) } finally { await client.end() }
}

test('o banco de contas aplica a migration uma vez, separa instalações e não deixa mudar nem apagar o registro', { skip }, async () => {
  const databaseUrl = await database(), errors: unknown[] = []
  const open = async () => { const directory = createDirectory({ databaseUrl, password: webPassword, onError: error => errors.push(error) }); await directory.open(); return directory }
  const [a, b] = await Promise.all([open(), open()])
  const other = createDirectory({ databaseUrl, password: webPassword, tenantId: randomUUID() })
  await other.open()
  assert.deepEqual([a.users().length, b.users()[0].id], [1, a.users()[0].id], 'as duas subidas criam uma pessoa só')
  assert.deepEqual([a.users()[0].name, a.users()[0].role, a.users()[0].legacy], ['Administrador', 'admin', true])
  await a.transaction(run => run("insert into access.audit (tenant_id, action, result) values ($1, 'login', 'ok')"))
  // As the service, there is no permission; as the owner of the database, the trigger refuses.
  for (const sql of ["update access.audit set action = 'x' where tenant_id = $1", 'delete from access.audit where tenant_id = $1']) await assert.rejects(a.transaction(run => run(sql)), /permission denied/)
  await query(databaseUrl, async client => {
    await assert.rejects(client.query("update access.audit set action = 'x'"), /A auditoria não muda/)
    await assert.rejects(client.query('delete from access.audit'), /A auditoria não muda/)
    assert.equal((await client.query('select count(*)::int as n from access.schema_migrations')).rows[0].n, 2)
    await client.query('begin')
    await client.query('set local role otg_access_app')
    assert.equal((await client.query('select * from access.users')).rowCount, 0, 'sem dizer a instalação não se vê nada')
    await client.query('rollback')
  })
  assert.deepEqual([other.users().length, other.users()[0].id === a.users()[0].id], [1, false])
  assert.equal((await other.transaction(run => run('select * from access.audit where tenant_id = $1'))).length, 0)
  // Somebody with the database but without the powers of a superuser.
  const name = 'dono' + randomUUID().slice(0, 8)
  await cluster.admin('create role ' + name + " login password 'x' nosuperuser nobypassrls")
  await cluster.admin('create database ' + name + ' owner ' + name)
  const url = new URL(cluster.url(name))
  Object.assign(url, { username: name, password: 'x' })
  const plain = createDirectory({ databaseUrl: url.href, password: webPassword })
  await plain.open()
  await plain.open()
  assert.equal(plain.users().length, 1)
  await plain.transaction(run => run("insert into access.audit (tenant_id, action, result) values ($1, 'login', 'ok')"))
  await assert.rejects(plain.transaction(run => run('delete from access.audit where tenant_id = $1')), /A auditoria não muda/)
  await Promise.all([a, b, other, plain].map(item => item.close()))
  assert.deepEqual(errors, [])
})

test('o último administrador ativo não pode ser rebaixado, desligado nem removido, nem com duas mudanças juntas', { skip }, async () => {
  const a = await world()
  try {
    const owner = a.directory!.owner()!.id
    const demote = (id: string) => a.directory!.change(run => run("update access.users set role = 'dev' where tenant_id = $1 and id = $2", [id]))
    for (const sql of ["update access.users set role = 'dev' where tenant_id = $1 and id = $2", "update access.users set state = 'disabled' where tenant_id = $1 and id = $2", 'delete from access.users where tenant_id = $1 and id = $2']) {
      await assert.rejects(a.directory!.change(run => run(sql, [owner])), /pelo menos um administrador/)
    }
    const other = await addUser(a.directory!, 'admin', { name: 'Bia' })
    const results = await Promise.allSettled([demote(owner), demote(other)])
    assert.deepEqual(results.map(item => item.status).sort(), ['fulfilled', 'rejected'])
    assert.equal(a.directory!.active().filter(user => user.role === 'admin').length, 1)
  } finally { await a.close() }
})

test('arquivos da 0.3.1: os mesmos tokens entram, são do administrador, nenhum aparelho se perde, e a volta também funciona', { skip }, async () => {
  const now = Date.now(), old = {
    access: { password: digest(webPassword.salt + ':' + webPassword.hash), sessions: { [digest('web')]: now + 4 * 3_600_000 }, elevated: { [digest('web')]: now + 1_800_000 }, owners: [digest('fone-dono')] },
    devices: { casa: [digest('fone-dono'), digest('fone-codigo')], outro: [digest('fone-outro')] }, records: { casa: { name: 'Casa', seen: now - 60_000, away: false } },
  }
  const a = await world({ kept: JSON.parse(JSON.stringify(old)) })
  try {
    const owner = a.directory!.owner()!
    for (const token of ['web', 'fone-dono', 'fone-codigo', 'fone-outro']) {
      const { status, body } = await a.call('GET', '/v1/me', undefined, token)
      assert.deepEqual([status, body.user?.id, body.user?.role], [200, owner.id, 'admin'], token)
    }
    const machines = async (token: string) => (await a.call('GET', '/v1/machines', undefined, token)).body.items.map((item: Data) => item.id)
    assert.deepEqual([await machines('web'), await machines('fone-dono'), await machines('fone-codigo'), await machines('fone-outro')], [['casa', 'outro'], ['casa'], ['casa'], ['outro']], 'o token de um aparelho da 0.3.1 foi a máquina que fez, e só vale nela')
    // Known and only away: with 401 the app would forget the machine.
    for (const token of ['web', 'fone-dono', 'fone-codigo']) assert.equal((await a.call('GET', '/pc/casa/v1/inventory', undefined, token)).status, 503, token)
    // The old confirmation still opens what asks for an hour, and never what asks for a recent password.
    void a.poll('casa', { devices: old.devices.casa })
    await wait(10)
    assert.deepEqual((await a.call('POST', '/pc/casa/v1/runtime', { action: 'container', id: 'x', op: 'stop' }, 'web')).body.fresh, true)
    const access = a.kept.access!
    assert.deepEqual([access.password, Object.keys(access.sessions!), access.owners], [old.access.password, [digest('web')], [digest('fone-dono')]])
    assert.deepEqual(access.credentials![digest('web')].user, owner.id)

    // Going back to 0.3.1 gives nobody more than they had: only administrators are in the fields it reads.
    await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{}] })
    const dev = await a.enter('davi')
    assert.ok(a.kept.access!.credentials![digest(dev)])
    assert.ok(!(digest(dev) in a.kept.access!.sessions!))
    assert.equal((await a.call('POST', '/v1/login', { password: PASSWORD })).body.user.id, owner.id, 'o app antigo entra só com a senha')
  } finally { await a.close() }
})

test('com o banco fora, quem já entrava continua entrando pelo identity.json; estragado, ninguém vira dono', { skip }, async () => {
  const place = folder(), file = place.file('identity.json'), kept = {}
  const a = await world({ file, kept })
  await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{ projects: [{ id: 'otg', path: '/app' }] }] })
  const token = await a.enter('davi')
  await a.close()
  try {
    assert.equal(statSync(file).mode & 0o777, 0o600)
    assert.doesNotMatch(JSON.stringify(place.json('identity.json')), new RegExp(PASSWORD))
    const away = createDirectory({ databaseUrl: 'postgres://ninguem@127.0.0.1:1/nada', file, password: webPassword })
    await assert.rejects(away.open())
    const b = await world({ accounts: false, kept, options: { directory: away } })
    assert.deepEqual([(await b.call('GET', '/v1/me', undefined, token)).body.user.role, (await b.call('GET', '/v1/me', undefined, await b.enter('davi'))).body.user.name], ['dev', 'Davi'])
    assert.equal((await b.call('POST', '/v1/login', { password: PASSWORD })).body.user.role, 'admin')
    await assert.rejects(away.change(async () => {}), /fora do ar/)
    await b.close()
    // Without the accounts the token of a developer is not the one of the owner.
    const c = await world({ accounts: false, kept })
    assert.equal((await c.call('GET', '/v1/me', undefined, token)).status, 401)
    await c.close()
    writeFileSync(file, '{quebrado')
    const broken = createDirectory({ databaseUrl: 'postgres://ninguem@127.0.0.1:1/nada', file, password: webPassword })
    const d = await world({ accounts: false, kept, options: { directory: broken } })
    assert.deepEqual([(await d.call('GET', '/v1/me', undefined, token)).status, (await d.call('POST', '/v1/login', { password: PASSWORD })).status], [503, 503])
    await d.close()
  } finally { place.remove() }
})

test('depois da migração a senha de relay.json não vale mais: trocá-la não abre nada nem derruba ninguém', { skip }, async () => {
  const kept: Data = {}
  const a = await world({ kept })
  const owner = await a.login()
  await a.elevate(owner)
  await a.close()
  const next = { salt: 'novo', hash: scryptSync('outra-senha', 'novo', 32).toString('hex') }
  const directory = createDirectory({ databaseUrl: a.url, password: next })
  await directory.open()
  const b = await world({ accounts: false, kept, options: { directory }, password: next })
  try {
    assert.equal((await b.call('GET', '/v1/me', undefined, owner)).status, 200)
    assert.equal((await b.call('POST', '/v1/hosts/casa/enrollment', {}, owner)).status, 200, 'a confirmação continua valendo')
    assert.equal((await b.call('POST', '/v1/login', { password: 'outra-senha' })).status, 401)
    assert.equal((await b.call('POST', '/v1/login', { password: PASSWORD })).body.user.role, 'admin')
  } finally { await b.close(); await directory.close() }
  // Without a folder to keep the accounts, only the database can say that they exist. Until then the old password opens nothing.
  const away = createDirectory({ databaseUrl: 'postgres://ninguem@127.0.0.1:1/nada', password: webPassword })
  const c = await world({ accounts: false, kept, options: { directory: away } })
  assert.deepEqual([(await c.call('POST', '/v1/login', { password: PASSWORD })).status, (await c.call('GET', '/v1/me', undefined, owner)).status], [503, 503])
  await c.close()
})

test('instalação nova: o administrador nasce pendente, sem senha, e nada abre até ele ser ativado', { skip }, async () => {
  const databaseUrl = await database(), kept = { devices: { casa: [digest('fone')] } }
  const directory = createDirectory({ databaseUrl })
  await directory.open()
  const [admin] = directory.users()
  assert.deepEqual([directory.users().length, admin.role, admin.state, admin.password, directory.pending(), directory.known()], [1, 'admin', 'invited', null, true, false])
  const a = await world({ accounts: false, kept, options: { directory } })
  try {
    assert.deepEqual((await a.call('GET', '/v1/access')).body, { passwordLogin: false, protocol: 3, accounts: true, setup: true })
    for (const [key, rule] of [...Object.entries(RELAY_ROUTES), ...Object.keys(HOST_ROUTES).map(item => [item.replace(' ', ' /pc/casa/v1/'), {}])] as [string, Rule][]) {
      if (['GET access', 'POST setup'].includes(key)) continue
      const [method, path] = key.split(' ')
      for (const token of ['', 'fone']) {
        const answer = await a.call(method, path.startsWith('/') ? path : '/v1/' + path, { password: PASSWORD, email: 'x@exemplo.com', code: 'a'.repeat(12) }, token)
        assert.deepEqual([answer.status, answer.body.setup], [503, true], key + (rule.open ? ' aberta' : ''))
      }
    }
    assert.equal((await a.call('GET', '/v1/kanban/board', undefined, 'fone')).status, 503)
    assert.equal((await a.poll('casa', { devices: kept.devices.casa })).status, 200, 'a máquina se conecta e fica esperando')
    await assert.rejects(directory.change(run => run("insert into access.users (tenant_id, name, role, state, legacy) values ($1, 'Outro', 'admin', 'active', true)")), /users_legacy/)
    await directory.change(run => run("update access.users set state = 'active', password = $2 where tenant_id = $1 and legacy", [JSON.stringify(webPassword)]))
    assert.equal((await a.call('GET', '/v1/access')).body.setup, undefined)
    assert.deepEqual([(await a.call('GET', '/v1/me', undefined, 'fone')).body.user.id, (await a.call('POST', '/v1/login', { password: PASSWORD })).body.user.id], [admin.id, admin.id], 'o aparelho de antes é dele')
  } finally { await a.close(); await directory.close() }
  // Whoever comes from 0.3.1 with the password after that start is not asked to activate anything either.
  const late = await database(), empty = createDirectory({ databaseUrl: late })
  await empty.open(); await empty.close()
  const upgraded = createDirectory({ databaseUrl: late, password: webPassword })
  await upgraded.open()
  assert.deepEqual([upgraded.users().length, upgraded.pending(), upgraded.users()[0].password], [1, false, webPassword])
  await upgraded.close()
})

test('cada papel abre o que é dele pelo intermediador, com concessão própria ou de grupo; fora dela a máquina não existe', { skip }, async () => {
  const app = hostApp(), a = await world()
  try {
    const mine = { projects: [{ id: 'otg', path: app.project }] }
    await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{ ...mine, extras: ['services.control', 'users.manage'] }] })
    await addUser(a.directory!, 'qa', { name: 'Quel', grants: [mine], group: 'Qualidade' })
    await addUser(a.directory!, 'support', { name: 'Sueli', grants: [mine] })
    await addUser(a.directory!, 'sales', { name: 'Vera', grants: [mine] })
    await addUser(a.directory!, 'dev', { name: 'Solto' })
    await a.connect(app)
    const session = await app.start('oi')
    const who = Object.fromEntries(await Promise.all(['davi', 'quel', 'sueli', 'vera', 'solto'].map(async name => [name, await a.enter(name)])))
    const admin = await a.login(), target = { project: 'otg' }
    const ask = (method: string, route: string, body: Data | undefined, token: string) => a.call(method, '/pc/casa/v1/' + route, body, token)
    for (const [name, open, shut, capability] of [
      ['davi', ['POST', 'git', { action: 'branches', target }], ['GET', 'dns'], 'settings.manage'],
      ['quel', ['GET', 'sessions/' + session.id], ['POST', 'message', { session: session.id, text: 'x' }], 'sessions.write'],
      ['sueli', ['GET', 'inventory'], ['POST', 'files', { action: 'read', target, path: 'a' }], 'files.read'],
      ['vera', ['GET', 'inventory'], ['GET', 'sessions/' + session.id], 'sessions.view'],
    ] as [string, [string, string, Data?], [string, string, Data?], string][]) {
      assert.ok([200, 409].includes((await ask(open[0], open[1], open[2], who[name])).status), name)
      const refused = await ask(shut[0], shut[1], shut[2], who[name])
      assert.deepEqual([refused.status, refused.body.capability], [403, capability], name)
      for (const [method, path] of [['GET', '/v1/users'], ['GET', '/v1/audit'], ['POST', '/v1/machines'], ['POST', '/v1/hosts/casa/enrollment']]) assert.equal((await a.call(method, path, {}, who[name])).status, 403, name + ' ' + path)
      assert.equal((await a.call('GET', '/pc/outro/v1/inventory', undefined, who[name])).status, 404, 'sem concessão a máquina não existe')
    }
    assert.equal((await ask('GET', 'dns', undefined, admin)).status, 200)
    assert.equal((await ask('GET', 'inventory', undefined, who.solto)).status, 404)
    // An extra the role does not admit is not worth anything, and one it does is worth only where it was given.
    const [casa] = (await a.call('GET', '/v1/machines', undefined, who.davi)).body.items
    assert.deepEqual([casa.can.includes('services.control'), casa.can.includes('users.manage'), casa.otg.protocol >= 3], [true, false, true])
    const [sold] = (await a.call('GET', '/v1/machines', undefined, who.vera)).body.items
    assert.deepEqual(Object.keys(sold).sort(), ['can', 'id', 'name', 'role', 'seenAt', 'state'], 'sem machines.view, só o nome da máquina')
    assert.deepEqual((await a.call('GET', '/v1/me', undefined, who.vera)).body.can.sort(), ['cards.comment', 'cards.create', 'cards.view'])
    // Out of the table nothing exists, also for the administrator.
    for (const [method, path, body] of [['GET', '/pc/casa/v1/senhas'], ['POST', '/pc/casa/v1/files', { action: 'apagar' }], ['POST', '/pc/casa/v1/ops', { action: 'plan', op: 'shell' }], ['GET', '/v1/senhas'], ['DELETE', '/v1/kanban/board'], ['GET', '/pc/casa/inventory']] as [string, string, Data?][]) {
      assert.equal((await a.call(method, path, body, admin)).status, 404, path)
    }
    // The operation asked for brings its own permission, and the plan remembers which one it was.
    assert.equal((await ask('POST', 'ops', { action: 'plan', op: 'swap.create', params: { sizeMb: 1024 } }, who.davi)).body.capability, 'system.manage')
  } finally { await a.close(); app.close() }
})

test('com um projeto só, nada do outro chega: inventário, busca, eventos retomados; tirada a concessão, o fluxo fecha na hora', { skip }, async () => {
  const app = hostApp({ before: path => mkdirSync(join(path, 'outro')) }), a = await world()
  try {
    const other = app.host.context.addProject({ path: join(app.path, 'outro'), name: 'Outro' })
    const user = await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{ projects: [{ id: 'otg', path: app.project }] }] })
    await a.connect(app)
    const dev = await a.enter('davi'), admin = await a.login(), epoch = app.host.hub.epoch
    const mine = await app.start('assunto comum meu'), theirs = (await app.call('POST', 'start', { project: other.id, agent: 'antigravity', text: 'assunto comum alheio' })).body.session
    await until(async () => (await a.call('GET', '/pc/casa/v1/inventory', undefined, admin)).body.sessions?.length === 2)
    const seen = (await a.call('GET', '/pc/casa/v1/inventory', undefined, dev)).body
    assert.deepEqual([seen.sessions.map((item: Data) => item.id), seen.projects.map((item: Data) => item.id)], [[mine.id], ['otg']])
    assert.deepEqual((await a.call('GET', '/pc/casa/v1/search', undefined, dev, { query: { q: 'assunto comum' } })).body.items.map((item: Data) => item.session), [mine.id])
    assert.equal((await a.call('GET', '/pc/casa/v1/sessions/' + theirs.id, undefined, dev)).status, 404)
    const open = (token: string, query: Record<string, string>) => listen(() => a.call('GET', '/pc/casa/v1/events', undefined, token, { query }))
    const old = await open(dev, { after: '0', epoch }), v3 = await open(dev, { after: '0', epoch, v: '3' }), whole = await open(admin, { after: '0', epoch, v: '3' }), phone = await open(dev, { after: '0', epoch, alerts: '1' })
    await until(() => whole.items.some(item => item.session?.id === theirs.id))
    // Measures by project are cut for each person, alerts out of reach become a single line, and neither goes to an old app.
    app.host.context.publish('machine.alerts', { alerts: [{ id: 'a', level: 'warn', what: { text: 'Disco' } }, { id: 'b', level: 'danger', what: { text: 'Outro caiu' }, project: other.id }] })
    // The machine that runs the tests has alerts of its own.
    const told = (item: Data) => item.type === 'machine.alerts' && item.alerts.some((alert: Data) => alert.id === 'a')
    await until(() => {
      // A measure has no number and goes only while somebody watches, so it is told again, as the real one is every few seconds.
      app.host.context.live({ type: 'machine.live', metrics: app.host.pollInfo().metrics, projects: { otg: { cpu: { value: 1, at: 1 } }, [other.id]: { cpu: { value: 2, at: 1 } } } as never })
      return v3.items.some(item => item.type === 'machine.live') && v3.items.some(told) && whole.items.some(item => item.type === 'machine.live')
    })
    const find = (stream: typeof v3, type: string) => stream.items.find(item => item.type === type)!
    assert.deepEqual([Object.keys(find(v3, 'machine.live').projects), Object.keys(find(whole, 'machine.live').projects).length], [['otg'], 2])
    assert.deepEqual(v3.items.find(told)!.alerts.map((item: Data) => item.what.text), ['Disco', '1 aviso é de algo que você não alcança.'])
    // The list of machines says the same as the event, without waiting for the next poll that brings it all (30 s).
    const listed = async (token: string) => (await a.call('GET', '/v1/machines', undefined, token)).body.items[0].alerts?.map((item: Data) => item.what.text)
    await until(async () => {
      app.host.context.publish('machine.alerts', { alerts: [{ id: 'a', level: 'warn', what: { text: 'Disco' } }, { id: 'b', level: 'danger', what: { text: 'Outro caiu' }, project: other.id }] })
      return (await listed(admin))?.includes('Outro caiu')
    }, 5000)
    assert.deepEqual(await listed(dev), ['Disco', '1 aviso é de algo que você não alcança.'])
    assert.equal(old.items.some(item => String(item.type).startsWith('machine')), false)
    // The Android app gets the alerts, by the event and by the whole state, and none of the rest.
    await until(() => phone.items.some(told))
    assert.deepEqual([...new Set(phone.items.map(item => String(item.type)).filter(type => type.startsWith('machine')))], ['machine.alerts'])
    assert.ok(Array.isArray((await a.call('GET', '/pc/casa/v1/inventory', undefined, dev)).body.alerts))
    for (const stream of [old, v3, phone]) {
      assert.ok(stream.items.some(item => item.session?.id === mine.id))
      assert.doesNotMatch(JSON.stringify(stream.items), new RegExp(theirs.id + '|alheio|"scope"|Outro caiu'))
    }
    await a.directory!.change(run => run('delete from access.grants where tenant_id = $1 and user_id = $2', [user]))
    await until(() => v3.state.ended && old.state.ended, 1000)
    assert.equal(whole.state.ended, false, 'só os fluxos de quem mudou')
    assert.equal((await a.call('GET', '/pc/casa/v1/inventory', undefined, dev)).status, 404)
    await whole.stop()
  } finally { await a.close(); app.close() }
})

test('a conversa geral de um administrador não chega a outro, nem por evento, nem por aviso', { skip }, async () => {
  const app = hostApp(), a = await world()
  try {
    await a.connect(app)
    const ana = await a.login(), id = a.directory!.owner()!.id
    await addUser(a.directory!, 'admin', { name: 'Bia' })
    const bia = await a.enter('bia'), epoch = app.host.hub.epoch
    const [hers, other] = await Promise.all([ana, bia].map(token => listen(() => a.call('GET', '/pc/casa/v1/events', undefined, token, { query: { after: '0', epoch } }))))
    const row = app.store.create('geral', 'antigravity', 'Segredo da Ana', null, null, { owner: id, kind: 'general' })
    app.store.append(row.id, 'user', 'palavra rara')
    app.store.update(row.id, 'concluída')
    app.store.onSession(row.id)
    await until(() => hers.items.some(item => item.session === row.id || item.session?.id === row.id))
    await wait(100)
    assert.ok(!JSON.stringify(other.items).includes(row.id))
    for (const [token, sees] of [[ana, true], [bia, false]] as const) {
      assert.equal((await a.call('GET', '/pc/casa/v1/inventory', undefined, token)).body.sessions.some((item: Data) => item.id === row.id), sees)
      assert.equal((await a.call('GET', '/pc/casa/v1/search', undefined, token, { query: { q: 'palavra rara' } })).body.items.length, sees ? 1 : 0)
      assert.equal((await a.call('GET', '/pc/casa/v1/sessions/' + row.id, undefined, token)).status, sees ? 200 : 404)
    }
    assert.ok(!JSON.stringify(a.told).includes(row.id), 'o aviso chegaria a todos')
    await hers.stop(); await other.stop()
  } finally { await a.close(); app.close() }
})

test('pareado por código: só a máquina dele, sem as rotas de conta, e com duas contas espera aprovação, também na rede local', { skip }, async () => {
  const app = hostApp(), a = await world()
  try {
    await a.connect(app)
    const admin = await a.login()
    const pair = async (name: string) => (await a.call('POST', '/pc/casa/v1/pair', { code: app.store.issuePairing(), name })).body
    const alone = await pair('Sozinho')
    assert.equal(alone.pending, undefined)
    assert.equal((await a.call('GET', '/pc/casa/v1/inventory', undefined, alone.token)).status, 200)
    assert.ok(a.told.some(item => item.title === 'Novo aparelho pareado' && /Sozinho/.test(item.body) && item.hash === '#/ajustes/maquinas?maquina=casa'))
    assert.deepEqual((await a.call('GET', '/v1/machines', undefined, alone.token)).body.items.map((item: Data) => item.id), ['casa'])
    assert.equal((await a.call('GET', '/pc/outro/v1/inventory', undefined, alone.token)).status, 404)
    await a.elevate(alone.token)
    for (const [key, rule] of Object.entries(RELAY_ROUTES) as [string, Rule][]) if (rule.account) {
      const [method, path] = key.split(' ')
      assert.equal((await a.call(method, '/v1/' + path.replace(':id', 'casa').replace(':job', 'pedido'), {}, alone.token)).status, 403, key)
    }
    assert.ok(Object.values(HOST_ROUTES).length)
    assert.equal((await a.call('POST', '/pc/casa/v1/devices', { action: 'approve', device: 'x' }, alone.token)).status, 403)
    // The password that confirms it is the one of the owner of the device.
    assert.equal((await a.call('GET', '/pc/casa/v1/devices', undefined, alone.token)).status, 200)

    await addUser(a.directory!, 'admin', { name: 'Bia' })
    await until(() => app.store.setting('approvePairing') === '1')
    const waits = await pair('Celular novo')
    assert.equal(waits.pending, true)
    const blocked = await a.call('GET', '/pc/casa/v1/inventory', undefined, waits.token)
    assert.deepEqual([blocked.status, blocked.body.error, blocked.body.pending], [403, 'Espere um administrador aprovar este aparelho.', true], 'com 401 o app esqueceria a máquina')
    for (const path of ['me', 'machines', 'kanban/board', 'kanban/events']) assert.deepEqual([(await a.call('GET', '/v1/' + path, undefined, waits.token)).status, (await a.call('GET', '/v1/' + path, undefined, 'estranho')).status], [403, 401], path)
    const local = await app.host.handle({ method: 'POST', path: '/v1/pair', token: '', body: { code: app.store.issuePairing(), name: 'Na rede' } })
    assert.equal(local.body.pending, true)
    assert.equal((await app.host.handle({ method: 'GET', path: '/v1/inventory', token: local.body.token })).status, 403)
    await until(() => a.told.filter(item => item.title === 'Aparelho espera aprovação' && item.hash === '#/ajustes/maquinas?maquina=casa').length === 2)
    // It is still waiting after the relay starts again, before the machine calls.
    const again = await world({ databaseUrl: a.url, kept: JSON.parse(JSON.stringify(a.kept)) })
    assert.equal((await again.call('GET', '/pc/casa/v1/inventory', undefined, waits.token)).status, 403)
    await again.close()

    const approve = () => a.call('POST', '/pc/casa/v1/devices', { action: 'approve', device: digest(waits.token) }, admin)
    assert.deepEqual((await approve()).body.fresh, true, 'pede a senha de poucos minutos atrás')
    await a.elevate(admin)
    assert.equal((await approve()).status, 200)
    assert.equal((await a.call('GET', '/pc/casa/v1/inventory', undefined, waits.token)).status, 200)
    assert.equal((await app.host.handle({ method: 'GET', path: '/v1/inventory', token: waits.token })).status, 200)
    assert.ok((await a.lines()).some(line => line.action === 'pair' && line.machine === 'casa' && line.result === 'ok'))
  } finally { await a.close(); app.close() }
})

test('aparelho de quem não é administrador vive só no intermediador; quem deixa de ser administrador perde o acesso direto', { skip }, async () => {
  const app = hostApp(), a = await world()
  try {
    await a.connect(app)
    await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{}] })
    const bia = await addUser(a.directory!, 'admin', { name: 'Bia' })
    const create = async (token: string, name: string) => (await a.call('POST', '/pc/casa/v1/devices', { action: 'create', name, direct: true }, token))
    const dev = await a.enter('davi'), admin = await a.enter('bia')
    assert.equal((await create(dev, 'Fone')).body.elevate, true)
    for (const token of [dev, admin]) await a.elevate(token)
    const phone = (await create(dev, 'Fone do Davi')).body, hers = (await create(admin, 'Fone da Bia')).body
    assert.equal((await a.call('GET', '/pc/casa/v1/inventory', undefined, phone.token)).status, 200)
    assert.deepEqual([app.store.authorized(phone.token), app.store.authorized(hers.token)], [false, true])
    assert.deepEqual((await a.call('GET', '/pc/casa/v1/devices', undefined, dev)).body.items.map((item: Data) => item.name), ['Fone do Davi'])
    assert.equal((await a.call('POST', '/pc/casa/v1/devices', { action: 'revoke', device: digest(hers.token) }, dev)).status, 404, 'o de outra pessoa não existe')

    await a.directory!.change(async run => {
      await run("update access.users set role = 'dev' where tenant_id = $1 and id = $2", [bia])
      await run("insert into access.grants (tenant_id, user_id, machine, projects) values ($1, $2, 'casa', '\"*\"')", [bia])
    })
    await until(() => !app.store.authorized(hers.token))
    assert.equal((await app.host.handle({ method: 'GET', path: '/v1/inventory', token: hers.token })).status, 401, 'direto na rede local ela seria o dono')
    assert.equal((await a.call('GET', '/v1/me', undefined, hers.token)).body.user.role, 'dev', 'pelo intermediador o aparelho continua')
    assert.ok(!a.kept.access!.owners!.includes(digest(hers.token)))
    // Removing it ends it, and so does turning the person off.
    assert.equal((await a.call('POST', '/pc/casa/v1/revoke', {}, phone.token)).status, 200)
    assert.equal((await a.call('GET', '/v1/me', undefined, phone.token)).status, 401)
    await a.directory!.change(run => run("update access.users set state = 'disabled' where tenant_id = $1 and id = $2", [bia]))
    assert.equal((await a.call('GET', '/v1/me', undefined, admin)).status, 401)
  } finally { await a.close(); app.close() }
})

test('com cada trava fechada, nenhuma rota equivalente passa pelo intermediador, nem para administrador', { skip }, async () => {
  const app = hostApp({ config: { remote: { ops: false, terminal: false, desktop: false } } }), a = await world()
  try {
    await a.connect(app)
    const admin = await a.login()
    await a.elevate(admin)
    let count = 0
    for (const [key, rule] of Object.entries(HOST_ROUTES)) for (const [action, one] of 'actions' in rule ? Object.entries(rule.actions) : [[undefined, rule] as const]) if (one.lock) {
      const answer = await a.call('POST', '/pc/casa/v1/' + key.slice(5), { action, project: 'otg', id: 'web', op: 'stop', localPort: 5173, target: { project: 'otg' }, plan: 'x' }, admin)
      assert.deepEqual([answer.status, answer.body.lock], [403, one.lock], key + ' ' + action)
      count++
    }
    assert.ok(count >= 20)
    const [casa] = (await a.call('GET', '/v1/machines', undefined, admin)).body.items
    assert.deepEqual(['ops', 'terminal', 'desktop'].map(name => casa.features[name].ready), [false, false, false])
  } finally { await a.close(); app.close() }
})

test('pedir a senha antes de confirmar não vira "negado" no registro, nem quando quem pede é a máquina; a recusa de verdade continua lá', { skip }, async () => {
  const app = hostApp(), a = await world()
  try {
    await a.connect(app)
    await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{}] })
    const admin = await a.login(), dev = await a.enter('davi')
    const write = () => a.call('POST', '/pc/casa/v1/files', { action: 'write', target: { project: 'otg' }, path: 'nota.txt', content: 'x' }, admin)
    const code = () => a.call('POST', '/v1/hosts/casa/enrollment', {}, admin)
    for (const ask of [write, code]) { const answer = await ask(); assert.deepEqual([answer.status, answer.body.elevate], [403, true]) }
    await a.elevate(admin)
    for (const ask of [write, code]) assert.equal((await ask()).status, 200)
    assert.equal((await a.call('POST', '/v1/hosts/casa/enrollment', {}, dev)).body.elevate, undefined)
    await a.call('POST', '/v1/elevate', { password: 'errada' }, dev)
    const lines = (await a.lines()).filter(line => line.action !== 'login').map(line => [line.action, line.user_name, line.result])
    assert.deepEqual(lines, [['elevate', 'Administrador', 'ok'], ['files write', 'Administrador', 'ok'], ['hosts/:id/enrollment', 'Administrador', 'ok'], ['hosts/:id/enrollment', 'Davi', 'denied'], ['elevate', 'Davi', 'denied']])
  } finally { await a.close(); app.close() }
})

test('o registro tem uma linha por ação marcada, também negada, com quem, de onde e sem nenhum segredo', { skip }, async () => {
  const app = hostApp(), a = await world()
  try {
    await a.connect(app)
    await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{}] })
    const admin = await a.login(), dev = await a.enter('davi')
    await a.call('POST', '/v1/login', { email: 'davi@exemplo.com', password: 'segredo-errado' })
    await a.elevate(admin)
    await a.call('POST', '/pc/casa/v1/settings', { key: 'claudeKey', value: 'segredo-chave' }, admin)
    await a.call('POST', '/pc/casa/v1/files', { action: 'write', target: { project: 'otg' }, path: 'nota.txt', content: 'segredo-texto' }, admin)
    await a.call('POST', '/pc/casa/v1/settings', { key: 'autoCards', value: 'otg' }, dev)
    await a.call('POST', '/v1/hosts/casa/enrollment', {}, dev)
    await a.call('GET', '/pc/casa/v1/inventory', undefined, dev)
    assert.ok(existsSync(join(app.project, 'nota.txt')))
    const lines = await a.lines(), find = (action: string, name: string | null) => lines.filter(line => line.action === action && line.user_name === name).map(line => [line.result, line.target, line.machine])
    assert.deepEqual(find('settings', 'Administrador'), [['ok', 'claudeKey', 'casa']])
    assert.deepEqual(find('files write', 'Administrador').length, 1)
    assert.deepEqual(find('settings', 'Davi'), [['denied', 'autoCards', 'casa']])
    assert.deepEqual(find('hosts/:id/enrollment', 'Davi'), [['denied', 'casa', 'casa']])
    assert.deepEqual(find('login', null), [['denied', 'davi@exemplo.com', null]])
    assert.ok(lines.every(line => line.ip === '203.0.113.7') && !lines.some(line => line.action === 'inventory'))
    assert.doesNotMatch(JSON.stringify(lines), /segredo|senha-de-teste/)
  } finally { await a.close(); app.close() }
})