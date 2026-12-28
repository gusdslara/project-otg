import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createHostinger, hostingerRule } from '../../src/cloud/hostinger.ts'
import { CloudFailure } from '../../src/cloud/driver.ts'
import { HttpError } from '../../src/common.ts'
import { fakeCloud, KEYS, sample } from './fake.ts'
import { quickClock, shortTimeout } from './support.ts'

const cloud = await fakeCloud([{ provider: 'hostinger', id: '1000001', name: 'srv1000001.exemplo.com', ips: ['203.0.113.10', '2001:db8::10'] }]), clock = quickClock()
cloud.use()
after(async () => { clock.restore(); await cloud.close() })
const fresh = () => createHostinger(() => ({ ...KEYS.hostinger }))
const problem = (wanted: string) => (error: unknown) => error instanceof CloudFailure && error.problem === wanted
const [machine] = cloud.machines

test('o que compra, reinstala, apaga ou troca senha não sai do intermediador, nem apagar DNS sem dizer o valor', async () => {
  const { call } = fresh(), before = cloud.requests.length, one = '/api/vps/v1/virtual-machines/1000001'
  const refused: Parameters<typeof call>[0][] = [
    { method: 'POST', path: '/api/vps/v1/virtual-machines', body: {} }, { method: 'POST', path: '/api/billing/v1/orders', body: {} }, { method: 'POST', path: one + '/recreate', body: {} }, { method: 'POST', path: one + '/root-password' },
    { method: 'POST', path: one + '/recovery' }, { method: 'DELETE', path: one + '/snapshot' }, { method: 'POST', path: one + '/snapshot/restore' }, { method: 'POST', path: one + '/backups/1/restore' }, { method: 'DELETE', path: '/api/billing/v1/subscriptions/x/auto-renewal/disable' },
    { method: 'POST', path: '/api/dns/v1/zones/exemplo.com/reset' }, { method: 'PUT' as 'POST', path: '/api/dns/v1/zones/exemplo.com', body: {} }, { method: 'POST', path: '/api/dns/v1/snapshots/exemplo.com/1/restore' },
    { method: 'GET', path: one + '/../../../../billing/v1/orders' }, { method: 'GET', path: '//outro.exemplo.com' + one }, { method: 'GET', path: one + '/actions?page=1?x' }, { method: 'GET', path: '/api/dns/v1/zones/..' }, { method: 'POST', path: one + '/stop?force=1' },
    { method: 'DELETE', path: '/api/dns/v1/zones/exemplo.com' }, { method: 'DELETE', path: '/api/dns/v1/zones/exemplo.com', body: { filters: [] } }, { method: 'DELETE', path: '/api/dns/v1/zones/exemplo.com', body: { filters: [{ name: 'app', type: 'A' }] } },
    { method: 'DELETE', path: '/api/dns/v1/zones/exemplo.com', body: { filters: [{ name: 'app', type: 'A', content: '203.0.113.10' }, { name: 'www', type: 'CNAME', content: '' }] } },
  ]
  for (const request of refused) await assert.rejects(call(request), (error: unknown) => error instanceof HttpError && error.status === 422 && !(error instanceof CloudFailure), request.method + ' ' + request.path)
  assert.equal(cloud.requests.length, before)
  assert.deepEqual([hostingerRule({ method: 'POST', path: one + '/stop' }).use, hostingerRule({ method: 'PATCH', path: '/api/dns/v1/zones/exemplo.com.br/records' }).use], ['vps', 'dns'])
})

test('DNS: lê, acrescenta, troca e apaga um valor só; o que o provedor recusa chega com o código dele', async () => {
  const { call } = fresh(), zone = '/api/dns/v1/zones/exemplo.com', values = async (name: string) => (await call({ method: 'GET', path: zone })).find((row: { name: string }) => row.name === name)?.records.map((item: { content: string }) => item.content)
  await call({ method: 'POST', path: zone + '/records', body: { name: 'dev', type: 'A', content: '203.0.113.10', ttl: 300 } })
  await call({ method: 'POST', path: zone + '/records', body: { name: 'dev', type: 'A', content: '203.0.113.11', ttl: 300 } })
  await call({ method: 'PATCH', path: zone + '/records', body: { name: 'dev', type: 'A', content: '203.0.113.11', new_content: '203.0.113.12', ttl: 300 } })
  assert.deepEqual(await values('dev'), ['203.0.113.10', '203.0.113.12'])
  await call({ method: 'DELETE', path: zone, body: { filters: [{ name: 'dev', type: 'A', content: '203.0.113.12' }] } })
  assert.deepEqual(await values('dev'), ['203.0.113.10'])
  await assert.rejects(call({ method: 'GET', path: '/api/dns/v1/zones/outro.com' }), (error: unknown) => error instanceof CloudFailure && error.problem === 'not-found' && error.code === 404)
  // "app" has a value that was turned off at the provider.
  await assert.rejects(call({ method: 'POST', path: zone + '/records', body: { name: 'app', type: 'A', content: '203.0.113.20', ttl: 300 } }), (error: unknown) => error instanceof CloudFailure && error.code === 409)
})

test('429 depois de uma gravação ou de um pedido de parar: um pedido só, com o tempo que o provedor pediu; a leitura espera e repete', async () => {
  const limited = { status: 429, body: sample('hostinger-erro-muitos.json'), headers: { 'retry-after': '42' } }
  for (const [path, body] of [['/api/dns/v1/zones/exemplo.com/records', { name: 'x', type: 'A', content: '203.0.113.10' }], ['/api/vps/v1/virtual-machines/1000001/stop', undefined]] as const) {
    const { call } = fresh(), before = cloud.sent(/^POST/), stop = cloud.fail(/^POST/, limited)
    await assert.rejects(call({ method: 'POST', path, body }), (error: unknown) => error instanceof CloudFailure && error.problem === 'too-many' && error.retryAfter === 42 && error.status === 429 && error.data.retryAfter === 42)
    // The next one does not even leave while the provider asked for silence.
    await assert.rejects(call({ method: 'POST', path, body }), problem('too-many'))
    assert.equal(cloud.sent(/^POST/) - before, 1, path)
    stop()
  }
  const { call } = fresh(), before = cloud.requests.length
  cloud.fail(/^GET/, { ...limited, headers: { 'retry-after': '3' } }, 1)
  assert.equal((await call({ method: 'GET', path: '/api/vps/v1/virtual-machines' })).length, 1)
  assert.deepEqual([cloud.requests.length - before, clock.state.slept.some(ms => ms >= 2900)], [2, true])
})

test('503, conexão sem resposta e resposta que não é JSON: a ação sai uma vez, a leitura três, e nada do que o provedor disse vai na frase', async () => {
  const restore = shortTimeout()
  try {
    for (const fault of [{ status: 503, body: 'fora do ar' }, { hang: true as const }]) {
      const { call } = fresh(), stop = cloud.fail(/./, fault), posts = cloud.sent(/^POST/), gets = cloud.sent(/^GET/)
      await assert.rejects(call({ method: 'POST', path: '/api/vps/v1/virtual-machines/1000001/restart' }), problem('unreachable'))
      await assert.rejects(call({ method: 'GET', path: '/api/vps/v1/virtual-machines' }), problem('unreachable'))
      assert.deepEqual([cloud.sent(/^POST/) - posts, cloud.sent(/^GET/) - gets], [1, 3])
      stop()
    }
    cloud.fail(/./, { status: 200, body: '<html>manutenção</html>' }, 1)
    await assert.rejects(fresh().call({ method: 'GET', path: '/api/vps/v1/virtual-machines' }), problem('unreachable'))
    cloud.fail(/./, { status: 302, headers: { location: cloud.url + '/desviada' } }, 3)
    await assert.rejects(fresh().call({ method: 'GET', path: '/api/vps/v1/virtual-machines' }), problem('unreachable'))
    assert.equal(cloud.requests.filter(({ path, key }) => (path + key).includes('desviada')).length, 0, 'a chave não segue um redirecionamento')
  } finally { restore() }
})

test('o limite é um só para máquinas e DNS: o DNS não toma tudo, e ligar ou parar sempre tem lugar', async () => {
  const { call } = fresh(), zone = { method: 'GET' as const, path: '/api/dns/v1/zones/exemplo.com' }, start = clock.state.at, before = cloud.requests.length
  for (let turn = 0; turn < 20; turn++) await call(zone)
  assert.equal(clock.state.at, start, 'as vinte primeiras não esperam')
  await assert.rejects(call(zone), problem('too-many'))
  for (let turn = 0; turn < 5; turn++) await call({ method: 'GET', path: '/api/vps/v1/virtual-machines' })
  await assert.rejects(call({ method: 'GET', path: '/api/vps/v1/virtual-machines' }), problem('too-many'))
  await call({ method: 'POST', path: '/api/vps/v1/virtual-machines/1000001/snapshot' })
  assert.equal(cloud.requests.length - before, 26)
  clock.state.at += 60_001
  await call(zone)
})

test('a máquina como a Hostinger a mostra: estado, endereços, lugar e trava; o que ela inventar é desconhecido', async () => {
  const { driver } = fresh(), { items: [first] } = await driver.list()
  assert.deepEqual(first, { provider: 'hostinger', ref: '1000001', uid: '1000001', name: 'srv1000001.exemplo.com', region: 'Campinas', size: 'KVM 2', state: 'running', busy: false, publicIps: ['203.0.113.10', '2001:db8::10'], privateIps: [], guards: [] })
  const states: [string, string][] = [['stopped', 'stopped'], ['suspended', 'suspended'], ['stopping', 'stopping'], ['recovery', 'repairing'], ['destroyed', 'deleted'], ['error', 'error'], ['hibernada', 'unknown'], ['', 'unknown']]
  for (const [said, wanted] of states) { cloud.fail(/virtual-machines\/1000001$/, { body: { ...sample('hostinger-maquinas.json')[0], state: said } }, 1); assert.equal((await driver.get('1000001')).state, wanted, said) }
  assert.deepEqual((await driver.check()).can, { view: true, start: true, stop: true, restart: true, console: false, cost: true })
  assert.ok('missing' in await driver.console('1000001'))
})

test('parar: a ação passa por enviada e em curso, e só a leitura final diz parada; já parada não chama; ação com erro não vira parada', async () => {
  const { driver } = fresh(), stops = () => cloud.sent(/\/stop$/), before = stops()
  cloud.settings.held = true
  const { follow } = await driver.act('1000001', 'stop', 'a')
  assert.deepEqual([(await driver.get('1000001')).state, (await driver.get('1000001')).busy, await driver.followed!('1000001', follow!)], ['stopping', true, 'running'])
  // The provider is still busy with it: a second one does not leave.
  await assert.rejects(driver.act('1000001', 'start', 'b'), problem('busy'))
  assert.equal(cloud.sent(/\/start$/), 0)
  cloud.settings.held = false
  while ((await driver.get('1000001')).state !== 'stopped');
  assert.equal(await driver.followed!('1000001', follow!), 'ok')
  assert.deepEqual([await driver.act('1000001', 'stop', 'c'), stops() - before], [{ already: true }, 1])
  // Restarting turns on a machine that is off, so it is not asked for one.
  await assert.rejects(driver.act('1000001', 'restart', 'd'), problem('wrong-state'))
  machine.actions[0].state = 'error'
  assert.equal(await driver.followed!('1000001', follow!), 'failed')
  assert.deepEqual((await driver.history!('1000001')).filter(item => item.action === 'stop').map(item => item.result), ['failed'])
})

test('cópia: 404 quer dizer que não há; medidas: ponto vazio não é zero', async () => {
  const { driver } = fresh()
  machine.copies = []
  assert.deepEqual(await driver.snapshots!.list('1000001'), [])
  await driver.snapshots!.create('1000001', 'antes')
  const [copy] = await driver.snapshots!.list('1000001')
  assert.deepEqual([copy.id, copy.state, copy.expiresAt! - copy.at], ['325', 'ready', 86_400_000])
  const { cpu, ram, disks, net } = await driver.metrics!('1000001') as Record<string, { value: any }>
  assert.deepEqual([cpu.value, ram.value.total, disks.value[0].mount, Math.round(net.value.down)], [12.5, 8_589_934_592, '/', 174_763])
})

test('chave recusada: 409 e não 401, com a frase nossa; o texto do provedor fica à parte e sem a chave', async () => {
  const { call } = createHostinger(() => ({ token: 'outra-chave-de-teste-errada-000' }))
  await assert.rejects(call({ method: 'GET', path: '/api/vps/v1/virtual-machines' }), (error: unknown) => error instanceof CloudFailure && error.problem === 'credential' && error.status === 409 && !/Unauth/.test(error.message) && /Unauthenticated/.test(error.said!))
  cloud.fail(/./, { status: 422, body: { message: 'The token ' + KEYS.hostinger.token + ' is bad', errors: { name: ['x'] } } }, 1)
  await assert.rejects(fresh().call({ method: 'GET', path: '/api/vps/v1/virtual-machines' }), (error: unknown) => error instanceof CloudFailure && error.code === 422 && !error.said!.includes(KEYS.hostinger.token) && error.said!.includes('[segredo]'))
})