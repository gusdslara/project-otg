import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import pg from 'pg'
import type { CloudAccount } from '../../shared/cloud.ts'
import type { Data } from '../../src/common.ts'
import { addUser, folder, world } from '../access/world.ts'
import { skip, startPostgres, stopCluster } from '../kanban/support.ts'
import { fakeCloud, KEYS, sample, secretsOf } from './fake.ts'
import { cloudWorld, written, type CloudWorld } from './support.ts'

await startPostgres()
const cloud = await fakeCloud([{ provider: 'hostinger' }])
cloud.use()
after(async () => { await cloud.close(); await stopCluster() })
const DAY = 86_400_000, OTHER = 'outra-chave-de-teste-da-hostinger-00-7B3E'
const add = (a: CloudWorld, more: Data = {}) => a.send('POST', 'cloud/accounts', { provider: 'hostinger', name: 'Conta de casa', secret: { ...KEYS.hostinger }, ...more })
const items = async (a: CloudWorld) => (await a.send('GET', 'cloud/accounts')).body.items as CloudAccount[]
async function sql(url: string, text: string, values: unknown[] = []) { const client = new pg.Client({ connectionString: url }); await client.connect(); try { return (await client.query(text, values)).rows } finally { await client.end() } }

test('a chave é testada antes de gravada, vai cifrada para o banco e não volta em resposta, registro, aviso nem erro', { skip }, async () => {
  const dir = folder(), a = await cloudWorld({ options: { stateDir: dir.path } }), seen: unknown[] = []
  try {
    const wrong = await add(a, { secret: { token: OTHER } })
    seen.push(wrong.body)
    assert.deepEqual([wrong.status, wrong.body.problem, (await items(a)).length], [409, 'credential', 0])
    for (const bad of [{ secret: { token: 'curta' } }, { secret: {} }, { secret: 'texto' }, { secret: { token: KEYS.hostinger.token + ' com espaço' } }, { provider: 'nenhum' }, { provider: 'constructor' }, { provider: 'azure' }, { expiresAt: 'ontem' }, { expiresAt: -1 }]) { const { status, body } = await add(a, bad); seen.push(body); assert.equal(status, 400, JSON.stringify(bad)) }
    assert.equal((await items(a)).length, 0)

    const made = await add(a, { expiresAt: Date.now() + 90 * DAY })
    seen.push(made.body)
    const { account } = made.body as { account: CloudAccount }
    assert.deepEqual([made.status, account.provider, account.name, account.tail, account.state, account.can.start, account.machines], [201, 'hostinger', 'Conta de casa', '4F2A', 'ok', true, []])
    seen.push(await items(a), await a.lines(), a.told, a.kept)
    const database = await written(a.url)
    assert.match(database, /"secret":"v1\./)
    for (const secret of secretsOf()) assert.ok(!(JSON.stringify(seen) + database).includes(secret), 'segredo fora do cofre')
  } finally { await a.close(); dir.remove() }
})

test('trocar a chave: a nova é testada, o nome muda sozinho, e desconectar não deixa nada', { skip }, async () => {
  const dir = folder(), a = await cloudWorld({ options: { stateDir: dir.path } }), hostinger = a.context.services.hostinger!
  try {
    await assert.rejects(hostinger({ method: 'GET', path: '/api/dns/v1/zones/exemplo.com' }), { status: 409, message: 'Nenhuma conta da Hostinger está conectada ao painel.' })
    const { id } = (await add(a, { expiresAt: Date.now() + 5 * DAY })).body.account
    assert.equal((await items(a))[0].state, 'expiring')
    const before = await sql(a.url, 'select secret from cloud.accounts')
    assert.equal((await a.send('PATCH', 'cloud/accounts/' + id, { secret: { token: OTHER } })).body.problem, 'credential')
    assert.deepEqual(await sql(a.url, 'select secret from cloud.accounts'), before)
    const named = await a.send('PATCH', 'cloud/accounts/' + id, { name: 'Outra' })
    assert.deepEqual([named.body.account.name, await sql(a.url, 'select secret from cloud.accounts')], ['Outra', before])
    const changed = await a.send('PATCH', 'cloud/accounts/' + id, { secret: { ...KEYS.hostinger } })
    // The end of the key before says nothing about the new one.
    assert.deepEqual([changed.status, changed.body.account.expiresAt, changed.body.account.state], [200, null, 'ok'])
    assert.notDeepEqual(await sql(a.url, 'select secret from cloud.accounts'), before)

    assert.deepEqual([hostinger.accounts(), Array.isArray(await hostinger({ method: 'GET', path: '/api/dns/v1/zones/exemplo.com' }))], [[{ id, name: 'Outra' }], true])
    const { id: second } = (await add(a, { name: 'Segunda' })).body.account
    await assert.rejects(hostinger({ method: 'GET', path: '/api/domains/v1/portfolio' }), { status: 409, message: 'Há mais de uma conta da Hostinger conectada. Escolha qual usar.' })
    await hostinger({ method: 'GET', path: '/api/domains/v1/portfolio', account: second })
    // What the list refuses does not even look for an account.
    await assert.rejects(hostinger({ method: 'POST', path: '/api/billing/v1/orders', account: 'nenhuma' }), { status: 422 })

    for (const account of [id, second]) assert.equal((await a.send('DELETE', 'cloud/accounts/' + account)).status, 200)
    assert.deepEqual([(await items(a)).length, (await sql(a.url, 'select * from cloud.accounts')).length, (await a.send('DELETE', 'cloud/accounts/' + id)).status, hostinger.accounts()], [0, 0, 404, []])
  } finally { await a.close(); dir.remove() }
})

test('a mesma chave conectada duas vezes tem um limite só', { skip }, async () => {
  const dir = folder(), a = await cloudWorld({ options: { stateDir: dir.path } }), hostinger = a.context.services.hostinger!
  try {
    const ids = [(await add(a)).body.account.id, (await add(a)).body.account.id]
    const answers = await Promise.allSettled(Array.from({ length: 24 }, (_, turn) => hostinger({ method: 'GET', path: '/api/dns/v1/zones/exemplo.com', account: ids[turn % 2] })))
    assert.equal(answers.filter(({ status }) => status === 'fulfilled').length, 20)
    assert.ok(answers.every(answer => answer.status === 'fulfilled' || answer.reason.problem === 'too-many'))
  } finally { await a.close(); dir.remove() }
})

test('linha cifrada copiada para outra conta não abre: diz que não abriu, e o intermediador segue de pé', { skip }, async () => {
  const dir = folder(), a = await cloudWorld({ options: { stateDir: dir.path } })
  let next: CloudWorld | undefined
  try {
    const [one, two] = [(await add(a)).body.account.id, (await add(a, { name: 'Segunda' })).body.account.id]
    await a.close()
    await sql(a.url, 'update cloud.accounts set secret = (select secret from cloud.accounts where id = $1) where id = $2', [one, two])
    next = await cloudWorld({ databaseUrl: a.url, options: { stateDir: dir.path } })
    assert.deepEqual((await items(next)).map(item => item.state), ['ok', 'unreadable'])
    const hostinger = next.context.services.hostinger!, zone = { method: 'GET' as const, path: '/api/dns/v1/zones/exemplo.com' }
    await assert.rejects(hostinger({ ...zone, account: two }), { status: 503, message: 'A chave do cofre mudou e não abre mais este segredo. Informe-o de novo.' })
    await hostinger({ ...zone, account: one })
    // A new key puts it in order.
    assert.equal((await next.send('PATCH', 'cloud/accounts/' + two, { secret: { ...KEYS.hostinger } })).body.account.state, 'ok')
    await hostinger({ ...zone, account: two })
  } finally { await (next ?? a).close(); dir.remove() }
})

test('validade: um aviso a 30, 7 e 1 dia e no dia, e vencida ou recusada a conta diz isso', { skip }, async () => {
  const dir = folder(), a = await cloudWorld({ options: { stateDir: dir.path } })
  let next: CloudWorld | undefined
  try {
    const { id } = (await add(a, { expiresAt: Date.now() + 40 * DAY })).body.account
    await a.close()
    const bodies: string[] = []
    // The relay starts again at each of those days, and once more on the same one.
    for (const days of [40, 20, 20, 6, 0.5, -0.1, -0.1]) {
      await sql(a.url, 'update cloud.accounts set expires_at = $1', [new Date(Date.now() + days * DAY)])
      next = await cloudWorld({ databaseUrl: a.url, options: { stateDir: dir.path } })
      for (let tries = 0; tries < 100 && days !== 40 && (await sql(a.url, 'select warned from cloud.accounts'))[0].warned === null; tries++) await new Promise(done => setTimeout(done, 20))
      bodies.push(...next.told.filter(notice => /chave/.test(notice.title)).map(notice => notice.body))
      if (days === -0.1) assert.equal((await items(next))[0].state, 'expired')
      await next.close()
    }
    assert.deepEqual(bodies.map(body => /amanhã/.test(body) ? '1' : /até (\d+) dia/.exec(body)?.[1] ?? 'venceu'), ['30', '7', '1', 'venceu'])
    assert.ok(bodies.every(body => body.includes('Conta de casa')))

    await sql(a.url, 'update cloud.accounts set expires_at = null')
    next = await cloudWorld({ databaseUrl: a.url, options: { stateDir: dir.path } })
    const hostinger = next.context.services.hostinger!, zone = { method: 'GET' as const, path: '/api/dns/v1/zones/exemplo.com', account: id }, stop = cloud.fail(/./, { status: 401, body: sample('hostinger-erro-credencial.json') })
    for (let turn = 0; turn < 2; turn++) await assert.rejects(hostinger(zone), { problem: 'credential', status: 409 })
    assert.deepEqual([(await items(next))[0].state, next.told.filter(notice => /recusou/.test(notice.title)).length], ['refused', 1])
    stop()
    await hostinger(zone)
    assert.equal((await items(next))[0].state, 'ok')
  } finally { await (next ?? a).close(); dir.remove() }
})

test('só quem administra máquinas, com a senha de agora; sem banco e sem pasta a rota diz o que falta', { skip }, async () => {
  const dir = folder(), a = await cloudWorld({ options: { stateDir: dir.path } })
  try {
    await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{ machine: 'casa', extras: ['machines.power'] }] })
    const dev = await a.enter('davi')
    await a.elevate(dev)
    for (const [method, path] of [['GET', 'cloud/accounts'], ['POST', 'cloud/accounts'], ['PATCH', 'cloud/accounts/x'], ['DELETE', 'cloud/accounts/x'], ['GET', 'cloud/accounts/x/instances']]) assert.deepEqual([(await a.send(method, path, {}, dev)).status], [403], path)
    const late = await a.login(), { status, body } = await a.send('POST', 'cloud/accounts', { provider: 'hostinger', name: 'x', secret: { ...KEYS.hostinger } }, late)
    assert.deepEqual([status, body.elevate, body.fresh], [403, true, true])
    // Another tenant of the same database sees nothing, even with the query of who forgot the filter.
    await add(a)
    const client = new pg.Client({ connectionString: a.url })
    await client.connect()
    try {
      await client.query('begin; set local role otg_cloud_app')
      const seen = async (tenant: string) => { await client.query("select set_config('app.tenant_id', $1, true)", [tenant]); return (await client.query('select * from cloud.accounts')).rowCount }
      assert.deepEqual([await seen('00000000-0000-4000-8000-000000000002'), await seen('00000000-0000-4000-8000-000000000001')], [0, 1])
    } finally { await client.end() }
  } finally { await a.close(); dir.remove() }
  const bare = await world()
  try {
    const owner = await bare.login()
    await bare.elevate(owner)
    assert.deepEqual([(await bare.call('GET', '/v1/cloud/accounts', undefined, owner)).status, (await bare.call('POST', '/v1/cloud/accounts', {}, owner)).status], [422, 422])
  } finally { await bare.close() }
})
