import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { CloudFailure, type CloudDriver } from '../../src/cloud/driver.ts'
import { createEc2 } from '../../src/cloud/ec2.ts'
import { createLightsail } from '../../src/cloud/lightsail.ts'
import { createMagalu, magaluRule } from '../../src/cloud/magalu.ts'
import { createAws } from '../../src/cloud/aws.ts'
import { createLimiter } from '../../src/cloud/caller.ts'
import { fakeCloud, KEYS, sample } from './fake.ts'
import { quickClock, shortTimeout } from './support.ts'

const cloud = await fakeCloud(), clock = quickClock()
cloud.use()
after(async () => { clock.restore(); await cloud.close() })
const problem = (wanted: string) => (error: unknown) => error instanceof CloudFailure && error.problem === wanted
const magalu = () => createMagalu(() => ({ ...KEYS.magalu })), ec2 = (regions = '') => createEc2(() => ({ ...KEYS.aws, ...(regions ? { regions } : {}) })), lightsail = (regions = '') => createLightsail(() => ({ ...KEYS.aws, ...(regions ? { regions } : {}) }))
const settle = async (driver: CloudDriver, ref: string, wanted: string) => { for (let turn = 0; turn < 20; turn++) if ((await driver.get(ref)).state === wanted) return; assert.fail('nunca ficou ' + wanted) }
const M = cloud.add({ provider: 'magalu', name: 'vps-dev', ips: ['203.0.113.20'] }), MREF = 'br-se1/' + M.id
const E = cloud.add({ provider: 'aws-ec2', name: '007', ips: ['203.0.113.30'], fixedIp: false }), EREF = 'sa-east-1/' + E.id
const L = cloud.add({ provider: 'aws-lightsail', name: 'vps-dev', ips: ['203.0.113.40'] }), LREF = 'us-east-1/vps-dev'

test('Magalu: junta as duas regiões e todas as páginas, lê o endereço nos dois formatos, e o que vem a mais não passa', async () => {
  const more = Array.from({ length: 7 }, (_, index) => cloud.add({ provider: 'magalu', name: 'm' + index, region: 'br-ne1' }))
  cloud.settings.pageSize = 3
  const { items, failed } = await magalu().list()
  cloud.settings.pageSize = 50
  assert.deepEqual([items.length, failed, items.filter(item => item.region === 'br-ne1').length], [8, [], 7])
  assert.deepEqual(items[0], { provider: 'magalu', ref: MREF, uid: M.id, name: 'vps-dev', region: 'br-se1', zone: 'br-se1-a', size: 'BV4-8-100', state: 'running', busy: false, ipFixed: true, publicIps: ['203.0.113.20'], privateIps: ['192.0.2.10'], guards: [] })
  assert.ok(!JSON.stringify(items).includes('IyEv'), 'user_data ficou no intermediador')
  const { network: _network, ...row } = sample('magalu-maquinas.json').instances[0]
  cloud.fail(/instances\/\S+$/, { body: { ...row, network: { ports: [{ ipAddresses: { publicIpAddress: '203.0.113.21', privateIpAddress: '172.18.0.21' } }] } } }, 1)
  assert.deepEqual((({ publicIps, privateIps }) => [publicIps, privateIps])(await magalu().get(MREF)), [['203.0.113.21'], ['172.18.0.21']])
  // One region out does not hide the other, and it says which.
  const stop = cloud.fail(/GET \/br-ne1/)
  const partial = await magalu().list()
  assert.deepEqual([partial.items.length, partial.failed.map(item => item.where)], [1, ['br-ne1']])
  stop()
  const all = cloud.fail(/^GET/, { status: 401, body: sample('magalu-erro-credencial.json') })
  await assert.rejects(magalu().list(), problem('credential'))
  all()
  for (const item of more) cloud.machines.splice(cloud.machines.indexOf(item), 1)
})

test('Magalu: estado e situação juntos; o que não se conhece é desconhecido, e ligar que falhou é erro', async () => {
  const base = sample('magalu-maquinas.json').instances[0], read = async (more: object) => { cloud.fail(/instances\/\S+$/, { body: { ...base, ...more } }, 1); const { state, busy } = await magalu().get(MREF); return [state, busy] }
  assert.deepEqual(await read({ state: 'running', status: 'stopping' }), ['stopping', true])
  assert.deepEqual(await read({ state: 'stopped', status: 'completed' }), ['stopped', false])
  assert.deepEqual(await read(sample('magalu-falhou-ao-ligar.json')), ['error', false])
  assert.deepEqual(await read({ state: 'suspended', status: 'completed' }), ['suspended', false])
  assert.deepEqual(await read({ state: 'running', status: 'sonhando' }), ['unknown', true])
  assert.deepEqual(await read({ state: 'nova-palavra', status: 'completed' }), ['unknown', false])
  assert.deepEqual(await read({ state: undefined, status: undefined }), ['unknown', true])
})

test('Magalu: 204 vazio, parar e ligar uma vez, já parada não chama, e reiniciar não acaba na primeira leitura', async () => {
  const driver = magalu(), posts = () => cloud.sent(/^POST/), before = posts()
  await driver.act(MREF, 'stop', 'a')
  await assert.rejects(driver.act(MREF, 'start', 'b'), problem('busy'))
  await settle(driver, MREF, 'stopped')
  assert.deepEqual([await driver.act(MREF, 'stop', 'c'), posts() - before], [{ already: true }, 1])
  await assert.rejects(driver.act(MREF, 'restart', 'd'), problem('wrong-state'))
  assert.ok('missing' in await driver.console(MREF))
  await driver.act(MREF, 'start', 'e')
  await settle(driver, MREF, 'running')
  assert.equal(posts() - before, 2)
  cloud.settings.reads = 3
  await driver.act(MREF, 'restart', 'f')
  const seen = [await driver.get(MREF), await driver.get(MREF)].map(({ state, busy }) => [state, busy])
  // The first one still says on and at rest: whoever follows waits for the machine itself to come back.
  assert.deepEqual(seen, [['running', false], ['starting', true]])
  cloud.settings.reads = 1
  await settle(driver, MREF, 'running')
  cloud.settings.denied.add('stop')
  await assert.rejects(driver.act(MREF, 'stop', 'g'), problem('denied'))
  cloud.settings.denied.clear()
})

test('Magalu: console de partida, cópias só desta máquina com o nome que ela aceita, e nada fora da lista', async () => {
  const driver = magalu()
  assert.match((await driver.console(MREF) as { text: string }).text, /Linux version/)
  const other = cloud.add({ provider: 'magalu', copies: [{ id: 'x', name: 'dela', at: 1 }] })
  await driver.snapshots!.create(MREF, 'Antes da atualização!')
  assert.deepEqual((await driver.snapshots!.list(MREF)).map(({ name, state, bytes }) => [name, state, bytes]), [['antes-da-atualizacao', 'ready', 100 * 1024 ** 3]])
  cloud.machines.splice(cloud.machines.indexOf(other), 1)
  const before = cloud.requests.length, one = '/br-se1/compute/v1/instances/' + M.id
  for (const [method, path] of [['POST', '/br-se1/compute/v1/instances'], ['DELETE', one], ['POST', one + '/suspend'], ['POST', one + '/retype'], ['PATCH', one + '/rename'], ['GET', '/br-mc1/compute/v1/instances'], ['GET', one + '/../../../../audit/v0/events'], ['GET', '/br-se1/network/v0/public_ips'], ['POST', one + '/stop?force=true'], ['DELETE', '/br-se1/compute/v1/snapshots/' + M.id]]) assert.throws(() => magaluRule(method, path), { status: 422 }, method + ' ' + path)
  for (const ref of ['br-mc1/' + M.id, 'br-se1/../x', 'br-se1', '', 'evil.exemplo.com/' + M.id]) await assert.rejects(driver.get(ref), ref)
  assert.equal(cloud.requests.length, before)
})

test('EC2: nome “007” é texto; uma, nenhuma e várias; IP emprestado muda, e grupo ou disco local avisam', async () => {
  const [one] = (await ec2().list()).items
  assert.deepEqual(one, { provider: 'aws-ec2', ref: EREF, uid: E.id, name: '007', region: 'sa-east-1', zone: 'sa-east-1a', size: 't3.small', state: 'running', busy: false, publicIps: ['203.0.113.30'], privateIps: ['192.0.2.10'], ipFixed: false, guards: [] })
  // The sample of Amazon itself, with two reservations and a machine that is off.
  cloud.fail(/DescribeInstances/, { body: sample('ec2-describe-instances.xml') }, 1)
  const { items } = await ec2('sa-east-1').list()
  assert.deepEqual(items.map(item => [item.uid, item.name, item.state, item.publicIps, item.ipFixed]), [['i-1234567890abcdef0', 'vps-dev', 'running', ['203.0.113.10'], false], ['i-0598c7d356eba48d7', '007', 'stopped', [], undefined]])
  assert.deepEqual((await ec2('us-east-1').list()).items, [])
  const extra = [cloud.add({ provider: 'aws-ec2', region: 'us-east-1', tags: { 'aws:autoscaling:groupName': 'web' } }), cloud.add({ provider: 'aws-ec2', region: 'us-east-1', disk: 'instance-store' }), cloud.add({ provider: 'aws-ec2', region: 'us-east-1' })]
  cloud.settings.pageSize = 2
  const all = await ec2().list()
  cloud.settings.pageSize = 50
  assert.deepEqual([all.items.length, all.items.slice(1).map(item => item.guards), all.items.at(-1)!.ipFixed], [4, [['group'], ['local-disk'], []], true])
  await assert.rejects(ec2().act('us-east-1/' + extra[0].id, 'stop', 'a'), problem('protected'))
  const stop = cloud.fail(/ec2 DescribeInstances/, { status: 403, body: '<Response><Errors><Error><Code>UnauthorizedOperation</Code><Message>arn:aws:iam::123456789012:user/otg</Message></Error></Errors></Response>' }, 1)
  const partial = await ec2().list()
  assert.equal(partial.failed.length, 1)
  assert.match(partial.failed[0].reason, /não tem permissão/)
  stop()
  for (const item of extra) cloud.machines.splice(cloud.machines.indexOf(item), 1)
})

test('EC2: o ensaio diz o que a chave pode sem executar nada, e o número da conta não vai no texto do erro', async () => {
  const driver = ec2()
  assert.deepEqual((await driver.check()), { account: 'final 9012', can: { view: true, start: 'unknown', stop: 'unknown', restart: 'unknown', console: 'unknown', cost: 'unknown' } })
  assert.deepEqual((({ start, stop, restart }) => [start, stop, restart])((await driver.check(EREF)).can), [true, true, true])
  cloud.settings.denied.add('StartInstances')
  assert.deepEqual((({ start, stop }) => [start, stop])((await driver.check(EREF)).can), [false, true])
  cloud.settings.denied.clear()
  cloud.settings.denied.add('DescribeInstances')
  assert.equal((await driver.check()).can.view, false)
  await assert.rejects(driver.get(EREF), (error: unknown) => error instanceof CloudFailure && error.problem === 'denied' && !error.said!.includes('123456789012') && !error.message.includes('arn'))
  cloud.settings.denied.clear()
  assert.deepEqual([E.state, cloud.sent(/(Start|Stop|Reboot)Instances$/)], ['running', 0])
})

test('EC2: parar, com a leitura ainda velha, uma chamada só; erros pelo nome e nunca pelo status', async () => {
  const driver = ec2('sa-east-1'), calls = () => cloud.sent(/(Start|Stop|Reboot)Instances$/), before = calls()
  cloud.settings.stale = 2
  await driver.act(EREF, 'stop', 'a')
  // Amazon still tells the state before the action.
  assert.equal((await driver.get(EREF)).state, 'running')
  await settle(driver, EREF, 'stopped')
  cloud.settings.stale = 0
  assert.deepEqual([await driver.act(EREF, 'stop', 'b'), calls() - before], [{ already: true }, 1])
  assert.deepEqual([(await driver.get(EREF)).publicIps, (await driver.get(EREF)).ipFixed], [[], undefined])
  const xml = (code: string, message = '') => '<?xml version="1.0"?><Response><Errors><Error><Code>' + code + '</Code><Message>' + message + '</Message></Error></Errors><RequestID>x</RequestID></Response>'
  for (const [status, code, wanted] of [[500, 'InsufficientInstanceCapacity', 'no-capacity'], [503, 'RequestLimitExceeded', 'too-many'], [400, 'RequestExpired', 'clock'], [400, 'OperationNotPermitted', 'protected'], [400, 'IncorrectInstanceState', 'wrong-state'], [401, 'AuthFailure', 'credential'], [400, 'InvalidInstanceID.NotFound', 'not-found'], [503, 'Unavailable', 'unreachable'], [500, 'QualquerOutro', 'unreachable']] as const) {
    const sent = calls()
    cloud.fail(/StartInstances$/, { status, body: xml(code) }, 1)
    await assert.rejects(ec2('sa-east-1').act(EREF, 'start', 'c'), problem(wanted), code)
    assert.equal(calls() - sent, 1, code + ' não se repete')
  }
  cloud.fail(/DescribeInstances/, { body: '<html>outra coisa</html>' }, 1)
  await assert.rejects(driver.get(EREF), problem('unreachable'))
  await driver.act(EREF, 'start', 'd')
  await settle(driver, EREF, 'running')
  assert.notDeepEqual((await driver.get(EREF)).publicIps, ['203.0.113.30'])
})

test('EC2: console decodificado com a hora dele, também em máquina antiga; medidas sem inventar memória', async () => {
  const driver = ec2()
  assert.deepEqual(await driver.console(EREF), { text: E.console.join('\n') + '\n', at: Date.parse('2026-12-26T01:12:41.000Z') })
  cloud.fail(/GetConsoleOutput/, { status: 400, body: '<Response><Errors><Error><Code>UnsupportedOperation</Code><Message>Latest</Message></Error></Errors></Response>' }, 1)
  assert.match((await driver.console(EREF) as { text: string }).text, /Linux version/)
  assert.equal(cloud.requests.at(-1)!.body.Latest, undefined)
  E.console = []
  cloud.fail(/GetConsoleOutput/, { body: '<GetConsoleOutputResponse><instanceId>x</instanceId><timestamp>2026-12-26T01:12:41.000Z</timestamp></GetConsoleOutputResponse>' }, 1)
  assert.ok('missing' in await driver.console(EREF))
  const measures = await driver.metrics!(EREF)
  assert.deepEqual([(measures.cpu as { value: number }).value, 'ram' in measures, 'net' in measures], [3.2, false, false])
  assert.ok(cloud.requests.filter(item => item.key.startsWith('monitoring')).every(item => item.key === 'monitoring GetMetricStatistics'), 'a outra consulta é cobrada')
})

test('Lightsail: age pelo nome, conhece pelo uid, e o id parecido com o do EC2 só sugere', async () => {
  const driver = lightsail(), { items: [one] } = await driver.list()
  assert.deepEqual([one.ref, one.uid, one.state, one.publicIps, one.ipFixed, /^i-/.test(one.alias!)], [LREF, L.id, 'running', ['203.0.113.40'], true, true])
  cloud.fail(/GetInstances/, { body: sample('lightsail-instancias.json') }, 1)
  assert.deepEqual((await lightsail('us-east-1').list()).items.map(item => [item.uid, item.name, item.state, item.ipFixed]), [['93d19bc4-bd2a-4deb-9048-4EXAMPLE4236', 'vps-dev', 'running', true], ['bd08b156-5c35-4b89-9e90-8EXAMPLEd006', 'vps-deploy', 'stopped', false]])
  const calls = () => cloud.sent(/lightsail (Start|Stop|Reboot)Instance$/), before = calls()
  await driver.act(LREF, 'stop', 'a')
  await settle(driver, LREF, 'stopped')
  assert.deepEqual([await driver.act(LREF, 'stop', 'b'), calls() - before], [{ already: true }, 1])
  assert.equal((await driver.history!(LREF))[0].action, 'StopInstance')
  await driver.act(LREF, 'start', 'c')
  await settle(driver, LREF, 'running')
  assert.ok('missing' in await driver.console(LREF))
  assert.equal(((await driver.metrics!(LREF)).cpu as { value: number }).value, 4.5)
})

test('Lightsail: tudo é 400, e o nome do erro decide', async () => {
  const read = (type: string, message = '', status = 400) => { cloud.fail(/GetInstance$/, { status, body: { __type: type, message } }, 1); return lightsail().get(LREF) }
  for (const [type, wanted, message] of [['NotFoundException', 'not-found', ''], ['AccessDeniedException', 'denied', ''], ['UnrecognizedClientException', 'credential', ''], ['com.amazon.coral.service#UnrecognizedClientException', 'credential', ''], ['OperationFailureException', 'wrong-state', ''], ['OperationFailureException', 'no-capacity', 'Insufficient capacity'], ['InvalidSignatureException', 'clock', 'Signature expired: 20261227'], ['InvalidSignatureException', 'credential', 'does not match']] as const) await assert.rejects(read(type, message), problem(wanted), type)
})

test('Amazon: outra região no endereço, forçar, apagar e criar não saem; a chave não aparece em erro nenhum', async () => {
  const call = createAws(() => ({ ...KEYS.aws }), createLimiter(50)), before = cloud.requests.length
  for (const action of ['TerminateInstances', 'RunInstances', 'ModifyInstanceAttribute', 'CreateTags', '__proto__', 'constructor']) await assert.rejects(call('ec2', 'us-east-1', action), { status: 422 })
  await assert.rejects(call('lightsail', 'us-east-1', 'GetInstanceAccessDetails'), { status: 422 })
  for (const region of ['evil.exemplo.com/', 'us-east-1.exemplo', '', 'US-EAST-1']) await assert.rejects(call('ec2', region, 'DescribeInstances'), problem('not-found'))
  for (const ref of ['i-0123456789', 'evil.exemplo.com/i-0123456789', 'us-east-1/i-0123456789/x', 'us-east-1/../x']) { await assert.rejects(ec2().get(ref)); await assert.rejects(lightsail().get(ref + '\n')) }
  assert.equal(cloud.requests.length, before)
  cloud.fail(/./, { status: 400, body: { __type: 'X', message: 'key ' + KEYS.aws.secretAccessKey + ' of ' + KEYS.aws.accessKeyId } }, 1)
  await assert.rejects(call('lightsail', 'us-east-1', 'GetInstances'), (error: unknown) => error instanceof CloudFailure && ![KEYS.aws.secretAccessKey, KEYS.aws.accessKeyId].some(secret => (error.said! + error.message).includes(secret)))
  const wrong = createEc2(() => ({ accessKeyId: 'AKIAOUTRA00000000000', secretAccessKey: 'x'.repeat(40) }))
  await assert.rejects(wrong.check(), problem('credential'))
})

test('ação com 503 ou sem resposta sai uma vez em cada provedor, e a leitura se repete', async () => {
  const restore = shortTimeout()
  try {
    for (const [driver, ref, act, read] of [[magalu(), MREF, /^POST/, /^GET/], [ec2(), EREF, /StopInstances$/, /DescribeInstances/], [lightsail(), LREF, /StopInstance$/, /GetInstance$/]] as const) for (const fault of [{ status: 503, body: 'x' }, { hang: true as const }]) {
      const before = cloud.sent(act), stop = cloud.fail(act, fault)
      await assert.rejects(driver.act(ref, 'stop', 'a'), problem('unreachable'))
      stop()
      assert.equal(cloud.sent(act) - before, 1)
      const reads = cloud.sent(read), off = cloud.fail(read, fault)
      await assert.rejects(driver.get(ref), problem('unreachable'))
      off()
      assert.equal(cloud.sent(read) - reads, 3)
    }
  } finally { restore() }
})