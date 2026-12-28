import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { CloudFailure } from '../../src/cloud/driver.ts'
import { createEc2 } from '../../src/cloud/ec2.ts'
import { createGoogle, GOOGLE_FIELDS, googleRule } from '../../src/cloud/google.ts'
import { places } from '../../src/cloud/places.ts'
import { fakeCloud, KEYS, sample } from './fake.ts'
import { speakGoogle } from './google-fake.ts'
import { quickClock, shortTimeout } from './support.ts'

const real = { ...places }, cloud = await fakeCloud(), clock = quickClock(), google = speakGoogle(cloud), FILE = JSON.parse(KEYS.google.file) as Record<string, string>
cloud.use()
after(async () => { clock.restore(); await cloud.close() })
const G = cloud.add({ provider: 'google', id: '7414582710231984412', name: 'vps-dev', ips: ['203.0.113.60'], fixedIp: false }), REF = 'exemplo-projeto/southamerica-east1-b/vps-dev', ID = '0d2f7c1e-0000-4222-8333-944455556666'
beforeEach(() => { Object.assign(G, { state: 'running', moving: undefined, tags: {} }); Object.assign(google, { full: false, unreachables: [], lasts: 3599 }); cloud.settings.denied.clear() })
const problem = (wanted: string) => (error: unknown) => error instanceof CloudFailure && error.problem === wanted
const key = (more: Record<string, string> = {}) => ({ ...GOOGLE_FIELDS.file.read(KEYS.google.file)!, scope: 'act', ...more }), driver = (more: Record<string, string> = {}) => createGoogle(() => key(more)), acts = () => cloud.sent(/^POST .*\/(start|stop|reset)$/)

test('do arquivo ficam quatro coisas, e o endereço que ele traz é ignorado: a assinatura vai sempre ao mesmo lugar', async () => {
  assert.deepEqual(Object.keys(key()), ['project', 'email', 'keyId', 'privateKey', 'scope'])
  const seen = cloud.requests.length
  assert.deepEqual(await driver().check(), { account: 'exemplo-projeto', can: { view: true, start: 'unknown', stop: 'unknown', restart: 'unknown', console: 'unknown', cost: false } })
  assert.equal(google.claims.at(-1)!.aud, places.googleToken)
  assert.equal(cloud.requests.slice(seen).filter(item => item.body?.assertion).every(item => item.provider === 'google-token'), true)
  assert.ok(!JSON.stringify([key(), google.claims]).includes('outro-lugar'))
  assert.deepEqual([real.googleToken, real.google], ['https://oauth2.googleapis.com/token', 'https://compute.googleapis.com'])
  const bad = (more: object) => GOOGLE_FIELDS.file.read(JSON.stringify({ ...FILE, ...more }))
  for (const more of [{ type: 'authorized_user' }, { private_key: 'x' }, { private_key: undefined }, { project_id: '../outro' }, { client_email: 'a b' }, { private_key_id: null }]) assert.equal(bad(more), undefined, JSON.stringify(more).slice(0, 40))
  for (const text of ['', 'x', '[]', 'null', '{"a":']) assert.equal(GOOGLE_FIELDS.file.read(text), undefined)
})

test('a chave de só ver pede só o de ver, e nada liga nem para com ela', async () => {
  const view = driver({ scope: 'view' })
  await view.list()
  assert.equal(google.claims.at(-1)!.scope, 'https://www.googleapis.com/auth/compute.readonly https://www.googleapis.com/auth/monitoring.read')
  const { can } = await view.check(REF), before = acts()
  assert.deepEqual([can.start, can.stop, can.restart, can.console], [false, false, false, true])
  await assert.rejects(view.act(REF, 'stop', ID), problem('denied'))
  assert.equal(acts() - before, 0)
  await driver().list()
  assert.equal(google.claims.at(-1)!.scope, 'https://www.googleapis.com/auth/compute https://www.googleapis.com/auth/monitoring.read')
})

test('TERMINATED é desligada no Google e apagada na Amazon; id de 19 dígitos é texto; palavra nova é desconhecida', async () => {
  cloud.fail(/aggregated/, { body: sample('gcp-lista.json') }, 1)
  const { items } = await driver().list()
  assert.deepEqual(items.map(({ uid, state, publicIps, privateIps, region, zone, size, ipFixed }) => [uid, state, publicIps, privateIps, region, zone, size, ipFixed]), [
    ['7414582710231984412', 'stopped', [], ['192.0.2.40'], 'southamerica-east1', 'southamerica-east1-b', 'e2-small', undefined], ['7414582710231984413', 'running', ['203.0.113.41'], ['192.0.2.41'], 'southamerica-east1', 'southamerica-east1-b', 'e2-medium', undefined]])
  const amazon = cloud.add({ provider: 'aws-ec2', state: 'terminated' })
  assert.equal((await createEc2(() => ({ ...KEYS.aws })).get('sa-east-1/' + amazon.id)).state, 'deleted')
  const base = sample('gcp-lista.json').items['zones/southamerica-east1-b'].instances[0], read = async (status: unknown) => { cloud.fail(/instances\/vps-dev$/, { body: { ...base, status } }, 1); return (await driver().get(REF)).state }
  for (const [status, wanted] of [['PENDING', 'starting'], ['PROVISIONING', 'starting'], ['STAGING', 'starting'], ['RUNNING', 'running'], ['PENDING_STOP', 'stopping'], ['STOPPING', 'stopping'], ['DEPROVISIONING', 'stopping'], ['SUSPENDING', 'stopping'], ['SUSPENDED', 'suspended'], ['STOPPED', 'stopped'], ['REPAIRING', 'repairing'], ['NOVA', 'unknown'], [undefined, 'unknown'], ['toString', 'unknown']]) assert.equal(await read(status), wanted, String(status))
})

test('lista todas as páginas, diz a zona que não respondeu, e o que instala a máquina não passa', async () => {
  const more = Array.from({ length: 5 }, (_, index) => cloud.add({ provider: 'google', name: 'm' + index, region: 'us-central1-' + 'abc'[index % 3], ...(index === 0 ? { tags: { group: 'web' } } : index === 1 ? { disk: 'instance-store' as const } : {}) }))
  cloud.settings.pageSize = 2
  google.unreachables = ['zones/europe-west1-b']
  const { items, failed } = await driver().list()
  cloud.settings.pageSize = 50
  assert.deepEqual([items.length, failed.map(item => item.where), items.find(item => item.name === 'm0')!.guards, items.find(item => item.name === 'm1')!.guards], [6, ['europe-west1-b'], ['group'], ['local-disk']])
  assert.ok(!JSON.stringify(items).includes('segredo-do-startup'))
  // Google only stops the one with a local disk when told to throw away what is in it, and that is not something the OTG says.
  const before = acts()
  await assert.rejects(driver().act('exemplo-projeto/us-central1-b/m1', 'stop', ID), problem('protected'))
  assert.equal(acts() - before, 0)
  for (const item of more) cloud.machines.splice(cloud.machines.indexOf(item), 1)
})

test('o número da ação vai no pedido; uma chamada por ação, e a que já está como pedido não chama', async () => {
  const one = driver(), before = acts()
  const { follow } = await one.act(REF, 'stop', ID)
  await assert.rejects(one.act(REF, 'start', ID), problem('busy'))
  assert.equal(google.ids.at(-1), ID)
  for (let turn = 0; turn < 10 && (await one.get(REF)).state !== 'stopped'; turn++);
  assert.deepEqual([await one.act(REF, 'stop', ID), await one.followed!(REF, follow!), acts() - before], [{ already: true }, 'ok', 1])
  assert.ok('missing' in await one.console(REF), 'só entrega com a máquina ligada')
  await assert.rejects(one.act(REF, 'restart', ID), problem('wrong-state'))
  G.state = 'suspended'
  await assert.rejects(one.act(REF, 'start', ID), problem('wrong-state'))
  G.state = 'running'
  await one.act(REF, 'restart', ID)
  assert.match(cloud.requests.findLast(item => /reset$/.test(item.path))!.path, /vps-dev\/reset$/)
  assert.equal(acts() - before, 2)
})

test('sem vaga, na hora e na operação; muitas chamadas vêm como 403 e não são falta de permissão', async () => {
  const one = driver(), error = (code: number, reason: string, message = 'x', status = 'X') => ({ status: code, body: { error: { code, message, status, errors: [{ reason }] } } })
  G.state = 'stopped'
  google.full = true
  const { follow } = await one.act(REF, 'start', ID)
  assert.equal(await one.followed!(REF, follow!), 'no-capacity')
  for (const [answer, wanted] of [
    [error(503, 'x', 'ZONE_RESOURCE_POOL_EXHAUSTED'), 'no-capacity'], [error(403, 'rateLimitExceeded'), 'too-many'], [error(403, 'userRateLimitExceeded'), 'too-many'], [error(429, 'x', 'x', 'RESOURCE_EXHAUSTED'), 'too-many'], [error(403, 'forbidden', 'otg@exemplo-projeto.iam.gserviceaccount.com não pode'), 'denied'],
    [error(401, 'required'), 'credential'], [error(404, 'notFound'), 'not-found'], [error(400, 'invalid'), 'wrong-state'], [error(400, 'resourceNotReady'), 'busy'],
  ] as const) {
    const before = acts()
    cloud.fail(/\/start$/, answer, 1)
    await assert.rejects(one.act(REF, 'start', ID), (found: unknown) => problem(wanted)(found) && !(found as CloudFailure).said?.includes('gserviceaccount'), wanted)
    assert.equal(acts() - before, 1, wanted + ' não se repete')
  }
})

test('chave recusada, relógio errado e papel que falta: cada um com o seu nome, e a chave não aparece', async () => {
  const other = driver({ keyId: 'f'.repeat(40) })
  await assert.rejects(other.check(), problem('credential'))
  const now = Date.now
  Date.now = () => now() - 3_600_000
  try { await assert.rejects(driver().check(), problem('clock')) } finally { Date.now = now }
  cloud.settings.denied.add('list')
  assert.equal((await driver().check()).can.view, false)
  cloud.settings.denied.clear()
  cloud.settings.denied.add('start')
  assert.deepEqual((({ start, stop, restart }) => [start, stop, restart])((await driver().check(REF)).can), [false, true, true])
  cloud.fail(/testIamPermissions$/, { status: 403, body: {} }, 1)
  assert.equal((await driver().check(REF)).can.stop, 'unknown')
  const line = FILE.private_key.split('\n')[3]
  cloud.fail(/aggregated/, { status: 400, body: { error: { message: 'chave ' + FILE.private_key + ' de ' + FILE.client_email } } }, 1)
  await assert.rejects(driver().list(), (error: unknown) => error instanceof CloudFailure && !error.said!.includes(line) && !error.said!.includes(FILE.client_email))
})

test('outro projeto, apagar, suspender e jogar fora o disco local não saem daqui', async () => {
  const before = cloud.requests.length, one = '/compute/v1/projects/exemplo-projeto/zones/southamerica-east1-b/instances/vps-dev', id = '?requestId=' + ID
  assert.ok(googleRule('POST', one + '/stop' + id, 'exemplo-projeto'))
  for (const [method, path] of [['DELETE', one], ['POST', one + '/suspend' + id], ['POST', one + '/resume' + id], ['POST', one + '/stop' + id + '&discardLocalSsd=true'], ['POST', one + '/stop'], ['POST', one + '/setMetadata' + id], ['GET', one + '/serialPort'], ['GET', one + '/../x'], ['GET', one.replace('exemplo-projeto', 'outro-projeto')], ['POST', '/compute/v1/projects/exemplo-projeto/zones/southamerica-east1-b/instances' + id], ['GET', '/v3/projects/outro-projeto/timeSeries?filter=x&interval.startTime=1&interval.endTime=1&view=FULL']]) assert.throws(() => googleRule(method, path, 'exemplo-projeto'), { status: 422 }, method + ' ' + path)
  for (const ref of ['outro-projeto/southamerica-east1-b/vps-dev', 'southamerica-east1-b/vps-dev', 'exemplo-projeto/x/../y', '', REF + '/stop', REF + '\n']) await assert.rejects(driver().get(ref), problem('not-found'), ref)
  assert.equal(cloud.requests.length, before)
})

test('medidas em porcento e por segundo, com o ponto mais novo; console só ligada; e nada se repete ao agir', async () => {
  const one = driver(), measures = await one.metrics!(REF)
  assert.deepEqual([measures.cpu, measures.net, 'ram' in measures], [{ value: 4.2, at: Date.parse('2026-12-26T01:01:00Z') }, { value: { down: 100, up: 100 }, at: Date.parse('2026-12-26T01:01:00Z') }, false])
  assert.match((await one.console(REF) as { text: string }).text, /Linux version/)
  const passes = google.passes.length
  await Promise.all([one.list(), one.get(REF)])
  assert.equal(google.passes.length, passes, 'o passe serve até perto do fim')
  google.passes.push({ text: 'outro', scope: '' })
  await one.get(REF)
  assert.ok(cloud.requests.filter(item => item.headers.authorization && String(item.headers.authorization).includes('google')).every(item => ['google', 'google-metrics'].includes(item.provider)))
  const restore = shortTimeout()
  try {
    for (const fault of [{ status: 503, body: 'x' }, { hang: true as const }]) {
      const before = acts(), stop = cloud.fail(/\/stop$/, fault)
      await assert.rejects(one.act(REF, 'stop', ID), problem('unreachable'))
      stop()
      assert.equal(acts() - before, 1)
      const reads = cloud.sent(/instances\/vps-dev$/), off = cloud.fail(/instances\/vps-dev$/, fault)
      await assert.rejects(one.get(REF), problem('unreachable'))
      off()
      assert.equal(cloud.sent(/instances\/vps-dev$/) - reads, 3)
    }
  } finally { restore() }
})
