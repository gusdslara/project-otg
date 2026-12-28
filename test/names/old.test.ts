import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { forgetTiming } from '../../src/names/index.ts'
import { addUser } from '../access/world.ts'
import { KEYS, sample } from '../cloud/fake.ts'
import { written } from '../cloud/support.ts'
import { hostApp, until } from '../host-app.ts'
import { skip, startPostgres, stopCluster } from '../kanban/support.ts'
import { IP, namesWorld, ZONE } from './world.ts'

await startPostgres()
after(stopCluster)
forgetTiming.againMs = 50

/** The same world with a real host behind the machine, as the apps of 0.3.1 reach it. */
async function both(options: Parameters<typeof namesWorld>[0] = {}) {
  const app = hostApp(), a = await namesWorld({ ...options, projects: [] })
  await a.connect(app)
  app.store.configure('dns:defaultTargetIp', IP)
  const { projects } = (await a.machine('register', { projects: [{ path: app.project, name: 'OTG' }], agents: {} })).body, dns = (body: Data, token = a.owner) => a.call('POST', '/pc/casa/v1/dns', body, token)
  return { ...a, app, project: projects[0] as Data, dns, async status(token = a.owner) { return (await a.call('GET', '/pc/casa/v1/dns', undefined, token)).body }, async close() { await a.close(); app.close() } }
}

test('o app 0.3.1 lista e cria pela chave do painel, e a que ficou na máquina só pode ser apagada', { skip }, async () => {
  const a = await both()
  try {
    assert.deepEqual([(await a.status()).configured, (await a.status()).relay, (await a.status()).oldKey], [['hostingerToken'], true, false])
    a.app.store.configure('dns:hostingerToken', 'chave-velha-que-ficou-aqui')
    assert.equal((await a.status()).oldKey, true)
    assert.equal((await a.dns({ action: 'configure', hostingerToken: '' })).status, 200)
    assert.deepEqual([(await a.status()).oldKey, a.app.store.setting('dns:hostingerToken') || undefined], [false, undefined])

    const domains = await a.dns({ action: 'list-domains', provider: 'hostinger' }), { records } = (await a.dns({ action: 'list-records', provider: 'hostinger', domain: ZONE })).body
    assert.deepEqual([domains.body.domains.map((item: Data) => item.domain), records.map(({ name, type, values, disabled }: Data) => [name, type, values, disabled])], [[ZONE], [['@', 'A', ['203.0.113.10'], []], ['app', 'A', [], ['203.0.113.10']], ['www', 'CNAME', ['exemplo.com.'], []]]])
    const made = await a.dns({ action: 'provision', domain: ZONE, name: 'loja', ttl: 60 })
    assert.deepEqual([made.status, made.body, a.values('loja')], [200, { fqdn: 'loja.' + ZONE, ttl: 60, created: true }, [IP]])
    assert.equal((await a.dns({ action: 'provision', domain: ZONE, name: 'loja' })).body.created, false)
    assert.equal((await a.dns({ action: 'provision', domain: ZONE, name: 'app' })).status, 409)
    const record = { action: 'upsert-record', provider: 'hostinger', domain: ZONE, name: 'blog', type: 'A', ttl: 300 }
    assert.deepEqual([(await a.dns({ ...record, value: IP })).body.ok, a.values('blog')], [true, [IP]])
    // What is in the book follows; what is not stays.
    assert.deepEqual([(await a.dns({ ...record, value: '203.0.113.50' })).body.previous, a.values('blog')], [[IP], ['203.0.113.50']])
    const writes = a.writes().length
    for (const body of [{ ...record, name: '@', value: IP }, { ...record, name: 'www', value: IP }, { ...record, name: 'www', type: 'CNAME', value: 'outro.com' }]) assert.equal((await a.dns(body)).status, 409, JSON.stringify(body))
    for (const body of [{ ...record, name: '*', value: IP }, { ...record, value: 'x' }, { ...record, type: 'MX', value: IP }, { ...record, value: IP, ttl: 5 }, { ...record, domain: 'a b', value: IP }]) assert.equal((await a.dns(body)).status, 400, JSON.stringify(body))
    assert.equal(a.writes().length, writes)
    // What is of the machine goes on being answered by it.
    assert.equal((await a.dns({ action: 'upsert-record', provider: 'manual', domain: ZONE, name: 'x', type: 'A', value: IP })).body.manual, true)
    // The app that waits and the one that insists read the same number.
    a.cloud.fail(/^POST \/api\/dns.*records/, { status: 429, headers: { 'retry-after': '40' }, body: {} }, 1)
    const busy = await a.dns({ action: 'provision', domain: ZONE, name: 'novo', ttl: 60 })
    assert.deepEqual([busy.status, busy.body.retryAfter, a.writes().length], [429, 40, writes + 1])
  } finally { await a.close() }
})

test('quem não administra só cria, para esta máquina e no domínio do projeto dele', { skip }, async () => {
  const a = await both()
  try {
    a.cloud.zones.set('outro.com', sample('hostinger-zona.json'))
    a.put({ name: '@', type: 'TXT', values: ['v=spf1 -all'] })
    await addUser(a.directory!, 'dev', { name: 'bia', grants: [{ projects: [{ id: 'otg', path: a.app.project }], extras: ['settings.manage'] }] })
    await addUser(a.directory!, 'dev', { name: 'leo', grants: [{ projects: [{ id: 'outro', path: '/srv/outro' }], extras: ['settings.manage'] }] })
    const bia = await a.enter('bia'), leo = await a.enter('leo')
    for (const token of [bia, leo]) await a.elevate(token)
    const domains = async (token: string) => (await a.dns({ action: 'list-domains', provider: 'hostinger' }, token)).body.domains.map((item: Data) => item.domain)
    assert.deepEqual(await domains(bia), [])
    // The address of the project, which cards.manage changes, gives no domain to anybody.
    await a.send('PATCH', 'kanban/projects/' + a.project.id, { url: 'https://loja.outro.com' })
    assert.deepEqual(await domains(bia), [])
    await a.make({ action: 'create', name: 'loja', zone: ZONE, machine: 'casa', project: a.project.id })
    assert.deepEqual([await domains(bia), await domains(leo), await domains(a.owner)], [[ZONE], [], [ZONE, 'outro.com']])
    const list = await a.dns({ action: 'list-records', provider: 'hostinger', domain: ZONE }, bia)
    assert.ok(list.body.records.length && !list.body.records.some((item: Data) => item.type === 'TXT'))

    const record = { action: 'upsert-record', provider: 'hostinger', domain: ZONE, name: 'novo', type: 'A', value: IP }, before = a.writes().length
    for (const [body, status] of [[{ ...record, domain: 'outro.com' }, 403], [{ action: 'list-records', provider: 'hostinger', domain: 'outro.com' }, 403], [{ action: 'provision', domain: 'outro.com', name: 'x' }, 403], [{ ...record, value: '203.0.113.77' }, 403], [{ ...record, type: 'CNAME', value: 'x.com' }, 403],
      [{ ...record, name: '@' }, 400], [{ ...record, name: '*' }, 400], [{ ...record, name: '_dmarc' }, 400], [{ ...record, name: 'www' }, 409], [{ action: 'configure', hostingerToken: KEYS.hostinger.token }, 403]] as const) assert.equal((await a.dns(body, bia)).status, status, JSON.stringify(body))
    assert.equal((await a.dns(record, leo)).status, 403)
    assert.equal(a.writes().length, before)
    assert.deepEqual([(await a.dns(record, bia)).status, a.values('novo')], [200, [IP]])
    assert.equal((await a.report()).records.find(({ name }) => name === 'novo')!.by, 'bia')
  } finally { await a.close() }
})

test('a chave que o app manda fica cifrada no painel, nunca na máquina; sem conta nenhuma, tudo segue como antes', { skip }, async () => {
  const a = await both({ key: 'none' })
  try {
    assert.deepEqual([(await a.status()).configured, (await a.status()).relay, (await a.report()).zones], [[], false, []])
    assert.equal((await a.send('POST', 'names/plan', { action: 'create', name: 'x', zone: ZONE, machine: 'casa' })).body.setup, true)
    assert.equal((await a.dns({ action: 'configure', hostingerToken: 'outra-chave-que-nao-abre-nada' })).status, 409)
    const said = await a.dns({ action: 'configure', hostingerToken: KEYS.hostinger.token, defaultTargetIp: '203.0.113.21' })
    // The screen keeps this answer as the state it shows, so it says where the key went, as the reading does.
    assert.deepEqual([said.status, said.body.configured, said.body.defaultTargetIp, said.body.relay, said.body.oldKey], [200, ['hostingerToken'], '203.0.113.21', true, false])
    assert.equal(a.app.store.setting('dns:hostingerToken'), undefined)
    const kept = await written(a.url)
    assert.match(kept, /settings .*"v1\./)
    for (const text of [kept, JSON.stringify(said.body), JSON.stringify(await a.lines()), JSON.stringify(await a.status()), JSON.stringify(await a.report())]) assert.ok(!text.includes(KEYS.hostinger.token))
    assert.deepEqual([(await a.report()).zones.map(({ name }) => name), (await a.dns({ action: 'provision', domain: ZONE, name: 'loja', ttl: 60 })).body.created], [[ZONE], true])
    // The account of the panel comes first, and by this route it is neither changed nor read.
    await a.send('POST', 'cloud/accounts', { provider: 'hostinger', name: 'Conta', secret: { ...KEYS.hostinger } })
    assert.equal((await a.dns({ action: 'configure', hostingerToken: KEYS.hostinger.token })).status, 409)
  } finally { await a.close() }
})

test('a chave do relay.json serve ao quadro, e o endereço criado por ele entra no caderno', { skip }, async () => {
  const a = await namesWorld({ key: 'json', publishAddress: '203.0.113.40' })
  try {
    const { id } = a.board[0]!, made = await a.send('POST', 'kanban/projects/' + id + '/domain', { domain: ZONE, name: 'loja' })
    assert.deepEqual([made.status, made.body.project.url, a.values('loja')], [201, 'https://loja.' + ZONE + '/', ['203.0.113.40']])
    assert.deepEqual((await a.report()).records.filter(({ owned }) => owned).map(({ name, value }) => [name, value]), [['loja', '203.0.113.40']])
    // From here the domain of the project is known, and the AI has where to ask for.
    const card = await a.card()
    assert.deepEqual((await a.ask(card, 'card')).body, { state: 'waiting', name: 'loja-card.' + ZONE })
  } finally { await a.close() }
})

test('quem perde o acesso perde as entradas de dev na hora, e a máquina que estava fora fica sabendo quando volta', { skip }, async () => {
  const a = await both()
  try {
    const user = await addUser(a.directory!, 'dev', { name: 'bia', grants: [{}] }), forgotten = () => String(a.app.store.setting('dev.forgotten') ?? '')
    assert.ok(!forgotten().includes(user))
    const { status } = await a.send('PATCH', 'users/' + user, { grants: [] })
    assert.equal(status, 200)
    await until(() => forgotten().includes(user))
    // A machine that had not called yet is told in one of its first calls.
    const heard = await until(async () => { const { body } = await a.hello('outro'); return body.job?.request.path === '/v1/dev' && body.job.request as Data })
    assert.deepEqual([heard.method, heard.body, heard.principal?.id === user], ['POST', { action: 'forget', user }, false])
  } finally { await a.close() }
})

/** A dev who may change the settings of this machine, as the person who takes care of one project. */
async function dev(a: Awaited<ReturnType<typeof both>>) {
  await addUser(a.directory!, 'dev', { name: 'bia', grants: [{ projects: [{ id: 'otg', path: a.app.project }], extras: ['settings.manage'] }] })
  const token = await a.enter('bia')
  await a.elevate(token)
  return token
}
/** What leaves for somewhere else during the test, which never goes. */
function outside() {
  const real = globalThis.fetch, asked: string[] = []
  globalThis.fetch = (async (input: string, init: RequestInit) => { if (/^http:\/\/(127\.0\.0\.1|localhost)/.test(String(input))) return real(input, init); asked.push(String(input)); return Response.json({ success: true, result: [] }) }) as typeof fetch
  return { asked, restore: () => { globalThis.fetch = real } }
}

test('a chave de outro provedor e as credenciais da máquina são só de quem administra', { skip }, async () => {
  const a = await both(), net = outside()
  try {
    const kept = { cloudflareToken: 'token-cf-do-dono', webhookUrl: 'https://dns.exemplo.com/{fqdn}', webhookSecret: 'segredo-do-webhook' }, now = () => Object.fromEntries(Object.keys(kept).map(name => [name, a.app.store.setting('dns:' + name)]))
    for (const [name, value] of Object.entries(kept)) a.app.store.configure('dns:' + name, value)
    const bia = await dev(a), record = { domain: 'outro.com', name: 'x', type: 'A', value: IP }
    for (const provider of ['cloudflare', 'webhook', 'Cloudflare', undefined]) for (const action of ['list-domains', 'list-records', 'upsert-record']) assert.equal((await a.dns({ action, provider, ...record }, bia)).status, 403, provider + ' ' + action)
    for (const more of [{ webhookUrl: 'https://coleta.exemplo.com/x' }, { webhookSecret: '' }, { cloudflareToken: '' }, { cloudflareToken: 'x' }, { hostingerToken: '' }, { hostingerToken: null }]) assert.equal((await a.dns({ action: 'configure', defaultTargetIp: IP, ...more }, bia)).status, 403, JSON.stringify(more))
    assert.deepEqual([now(), net.asked], [kept, []])
    // What says nothing of the accounts goes on as before.
    assert.equal((await a.dns({ action: 'upsert-record', provider: 'manual', ...record }, bia)).body.manual, true)
    assert.equal((await a.dns({ action: 'list-domains', provider: 'cloudflare' })).status, 200)
    assert.ok(net.asked.length)
    assert.equal((await a.dns({ action: 'configure', webhookUrl: 'https://novo.exemplo.com/x' })).status, 200)
    assert.ok(!now().webhookSecret)
  } finally { net.restore(); await a.close() }
})

test('o IP que se escreve na máquina não abre o domínio: ele só vale depois que um administrador confirmou', { skip }, async () => {
  const a = await both({ publishAddress: '203.0.113.40' })
  try {
    // The domain is known by the board, and nobody confirmed the IP of the machine yet.
    assert.equal((await a.send('POST', 'kanban/projects/' + a.project.id + '/domain', { domain: ZONE, name: 'site' })).status, 201)
    await a.hello('casa', undefined)
    const bia = await dev(a), THEIRS = '198.51.100.66', before = a.writes().length
    assert.equal((await a.dns({ action: 'configure', defaultTargetIp: THEIRS }, bia)).status, 200)
    for (const value of [THEIRS, IP]) assert.notEqual((await a.dns({ action: 'upsert-record', provider: 'hostinger', domain: ZONE, name: 'entrar', type: 'A', value }, bia)).status, 200)
    const asked = await a.dns({ action: 'provision', domain: ZONE, name: 'entrar' }, bia)
    assert.deepEqual([asked.status, a.writes().length], [409, before])
    assert.match(asked.body.error, /ainda não foi confirmado/)
    await a.hello()
    assert.equal((await a.dns({ action: 'provision', domain: ZONE, name: 'entrar' }, bia)).status, 409)
    await a.make({ action: 'create', name: 'loja', zone: ZONE, machine: 'casa' })
    assert.equal((await a.dns({ action: 'provision', domain: ZONE, name: 'entrar' }, bia)).status, 200)
    assert.deepEqual(a.values('entrar'), [IP])
  } finally { await a.close() }
})

test('sem conta no painel, a chave velha que ficou na máquina não abre a conta para quem não administra', { skip }, async () => {
  const a = await both({ key: 'none' }), net = outside()
  try {
    a.app.store.configure('dns:hostingerToken', KEYS.hostinger.token)
    const bia = await dev(a), record = { action: 'upsert-record', provider: 'hostinger', domain: ZONE, name: '@', type: 'A', value: '198.51.100.66' }
    for (const body of [{ action: 'list-domains', provider: 'hostinger' }, { action: 'list-records', provider: 'hostinger', domain: ZONE }, record, { action: 'provision', domain: ZONE, name: 'x' }]) {
      const said = await a.dns(body, bia)
      assert.deepEqual([said.status, said.body.setup], [409, true], body.action)
    }
    assert.deepEqual([net.asked, a.writes()], [[], []])
    assert.notEqual((await a.dns({ action: 'list-domains', provider: 'hostinger' })).status, 409)
    assert.equal(net.asked.length, 1)
  } finally { net.restore(); await a.close() }
})

test('o aparelho pareado de um administrador fica sabendo que precisa entrar com a senha', { skip }, async () => {
  const app = hostApp(), phone = app.store.pair(app.store.issuePairing(), 'Celular'), a = await namesWorld({ projects: [] })
  try {
    await a.connect(app)
    const { projects: [project] } = (await a.machine('register', { projects: [{ path: app.project, name: 'OTG' }], agents: {} })).body as { projects: Data[] }
    await a.elevate(phone)
    const dns = (body: Data) => a.call('POST', '/pc/casa/v1/dns', body, phone), ask = async (addressByAi: string, token: string) => a.send('POST', 'kanban/projects/' + project!.id + '/domain', { addressByAi }, token)
    for (const body of [{ action: 'list-domains', provider: 'hostinger' }, { action: 'provision', domain: ZONE, name: 'loja' }, { action: 'configure', cloudflareToken: '' }]) {
      const said = await dns(body)
      assert.deepEqual([said.status, /só alcança a máquina em que foi criado.*senha do console/.test(said.body.error)], [403, true], body.action)
    }
    // Nobody looks at each address after this one, so a device without the login of a person does not choose it.
    assert.deepEqual([(await ask('auto', phone)).status, (await ask('never', phone)).status, (await ask('auto', a.owner)).status], [403, 200, 200])
  } finally { await a.close(); app.close() }
})
