import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, beforeEach, test } from 'node:test'
import { azureRule, createAzure } from '../../src/cloud/azure.ts'
import { CloudFailure } from '../../src/cloud/driver.ts'
import { places } from '../../src/cloud/places.ts'
import { speakAzure } from './azure-fake.ts'
import { fakeCloud, KEYS, sample } from './fake.ts'
import { quickClock, shortTimeout } from './support.ts'

const real = { ...places }, cloud = await fakeCloud(), clock = quickClock(), azure = speakAzure(cloud)
cloud.use()
after(async () => { clock.restore(); await cloud.close() })
const V = cloud.add({ provider: 'azure', name: 'vps-dev', ips: ['203.0.113.50'] }), REF = 'rg-otg/vps-dev'
beforeEach(() => { Object.assign(V, { state: 'running', moving: undefined }); Object.assign(azure, { full: false, stale: 0, operations: false, next: undefined, statuses: undefined, lasts: 3599 }); cloud.settings.denied.clear() })
const problem = (wanted: string) => (error: unknown) => error instanceof CloudFailure && error.problem === wanted
const driver = (more: Partial<Record<keyof typeof KEYS.azure, string>> = {}) => createAzure(() => ({ ...KEYS.azure, ...more })), acts = () => cloud.sent(/^POST .*\/(start|deallocate|restart|powerOff)$/i)

test('o estado vem da situação da máquina: desligada por dentro continua cobrada, e sem estado ninguém sabe', async () => {
  const read = async (statuses: unknown) => { azure.statuses = statuses; const { state, busy } = await driver().get(REF); return [state, busy] }
  for (const [code, wanted] of [['creating', 'starting'], ['starting', 'starting'], ['running', 'running'], ['stopping', 'stopping'], ['stopped', 'stopped-billed'], ['deallocating', 'stopping'], ['deallocated', 'stopped'], ['nova-palavra', 'unknown'], ['constructor', 'unknown']]) assert.equal((await read([{ code: 'PowerState/' + code }]))[0], wanted, code)
  assert.deepEqual(await read(sample('azure-instance-view.json').statuses), ['stopped', false])
  for (const none of [[], [{ code: 'ProvisioningState/succeeded' }], [{}], 'texto', {}]) assert.deepEqual(await read(none), ['unknown', false])
  assert.deepEqual(await read([{ code: 'ProvisioningState/updating' }, { code: 'PowerState/running' }]), ['running', true])
  azure.statuses = undefined
  // In the list as well: the machine whose state did not come is there, and is not taken for off.
  cloud.fail(/instanceView$/, { status: 404, body: { error: { code: 'NotFound' } } }, 1)
  assert.deepEqual((await driver().list()).items.map(item => [item.name, item.state]), [['vps-dev', 'unknown']])
})

test('lista por grupo, junta os endereços sem diferenciar maiúsculas, e nada além dos campos conhecidos passa', async () => {
  const more = Array.from({ length: 4 }, (_, index) => cloud.add({ provider: 'azure', name: 'm' + index, tags: { group: 'outro-grupo' }, ...(index === 3 ? { disk: 'instance-store' as const } : {}) }))
  cloud.settings.pageSize = 2
  const { items, failed } = await driver({ groups: 'rg-otg, Outro-Grupo , RG-OTG' }).list()
  cloud.settings.pageSize = 50
  assert.deepEqual([items.length, failed, items.at(-1)!.guards], [5, [], ['local-disk']])
  assert.deepEqual(items[0], { provider: 'azure', ref: REF, uid: V.id, name: 'vps-dev', region: 'brazilsouth', size: 'Standard_B2s', state: 'running', busy: false, publicIps: ['203.0.113.50'], privateIps: ['192.0.2.10'], ipFixed: true, guards: [] })
  assert.deepEqual(await driver().get('RG-OTG/vps-dev'), items[0])
  assert.ok(!JSON.stringify(items).includes('c2VncmVkbw'), 'o que instala a máquina ficou no intermediador')
  // One group out does not hide the other, and it says which. When connecting, every group has to open.
  const two = driver({ groups: 'rg-otg,que-nao-existe' }), stop = cloud.fail(/que-nao-existe/, { status: 403, body: { error: { code: 'AuthorizationFailed', message: 'x' } } })
  const partial = await two.list()
  assert.deepEqual([partial.items.length, partial.failed.map(item => item.where), (await two.check()).can.view], [1, ['que-nao-existe'], false])
  stop()
  // Without the network role the machine is still there, only without its address.
  cloud.settings.denied.add('networkInterfaces').add('publicIPAddresses')
  const blind = await driver().get(REF)
  assert.deepEqual([blind.publicIps, blind.ipFixed, (await driver().list()).items.length], [[], undefined, 1])
  for (const item of more) cloud.machines.splice(cloud.machines.indexOf(item), 1)
})

test('a página seguinte só é seguida na própria Azure, no mesmo grupo e com o mesmo pedido', async () => {
  const two = cloud.add({ provider: 'azure', name: 'segunda' }), group = '/subscriptions/' + KEYS.azure.subscription + '/resourceGroups/'
  cloud.settings.pageSize = 1
  for (const next of ['https://outro-lugar.exemplo.com/subscriptions', cloud.url + '/azure.exemplo.com/x', cloud.url + '/azure' + group + 'alheio/providers/Microsoft.Compute/virtualMachines?api-version=2026-04-01', cloud.url + '/azure' + group + 'rg-otg/providers/Microsoft.KeyVault/vaults?api-version=2026-04-01', 'isto não é endereço']) {
    azure.next = next
    const before = cloud.requests.length
    await assert.rejects(driver().list(), next)
    assert.ok(cloud.requests.slice(before).every(item => ['azure', 'azure-login'].includes(item.provider) && !/alheio|KeyVault/.test(item.path)), next)
  }
  cloud.settings.pageSize = 50
  cloud.machines.splice(cloud.machines.indexOf(two), 1)
})

test('parar é liberar: chama deallocate uma vez, também na que está desligada e cobrada, e nenhuma na que já foi liberada', async () => {
  const one = driver(), before = acts()
  await one.act(REF, 'stop', 'a')
  assert.match(cloud.requests.findLast(item => item.method === 'POST' && item.provider === 'azure')!.path, /\/deallocate$/)
  await assert.rejects(one.act(REF, 'start', 'b'), problem('busy'))
  for (let turn = 0; turn < 10 && (await one.get(REF)).state !== 'stopped'; turn++);
  assert.deepEqual([await one.act(REF, 'stop', 'c'), acts() - before], [{ already: true }, 1])
  V.state = 'stopped-billed'
  assert.equal((await one.get(REF)).state, 'stopped-billed')
  assert.equal('already' in await one.act(REF, 'stop', 'd'), false)
  assert.equal(acts() - before, 2)
  for (let turn = 0; turn < 10 && (await one.get(REF)).state !== 'stopped'; turn++);
  assert.equal(V.state, 'stopped')
  // Off and charged also turns on, and does not restart. Of what nobody knows, nothing is asked.
  V.state = 'stopped-billed'
  await assert.rejects(one.act(REF, 'restart', 'e'), problem('wrong-state'))
  await one.act(REF, 'start', 'f')
  azure.statuses = []
  for (const action of ['start', 'stop', 'restart'] as const) await assert.rejects(one.act(REF, action, 'g'), problem('wrong-state'))
  assert.deepEqual([acts() - before, cloud.sent(/powerOff/i)], [3, 0])
})

test('desligar sem liberar, apagar, criar, outro grupo e outra assinatura não saem daqui; nem estão no código', async () => {
  const before = cloud.requests.length, one = '/subscriptions/' + KEYS.azure.subscription + '/resourceGroups/rg-otg/providers/Microsoft.Compute/virtualMachines/vps-dev', version = '?api-version=2026-04-01', key = { ...KEYS.azure }
  assert.ok(azureRule('POST', one + '/deallocate' + version, key))
  for (const [method, path] of [
    ['POST', one + '/powerOff' + version], ['POST', one + '/PowerOff' + version], ['POST', one + '/poweroff' + version], ['DELETE', one + version], ['PUT', one + version], ['PATCH', one + version], ['POST', one + '/redeploy' + version], ['POST', one + '/reimage' + version], ['POST', one + '/runCommand' + version], ['POST', one + '/deallocate' + version + '&hibernate=true'],
    ['GET', one], ['GET', one.replace('rg-otg', 'alheio') + version], ['GET', one.replace(KEYS.azure.subscription, '00000000-0000-4000-8000-000000000001') + version], ['GET', one + '/../../../../x' + version], ['GET', one.replace('Microsoft.Compute/virtualMachines/vps-dev', 'Microsoft.Storage/storageAccounts') + version], ['POST', one + '/start' + version + '?x'],
  ]) assert.throws(() => azureRule(method, path, key), { status: 422 }, method + ' ' + path)
  for (const ref of ['alheio/vps-dev', 'rg-otg/../x', 'rg-otg', '', 'rg-otg/vps-dev/powerOff', 'rg-otg/vps-dev?x']) await assert.rejects(driver().get(ref), problem('not-found'), ref)
  assert.equal(cloud.requests.length, before)
  assert.doesNotMatch(readFileSync(new URL('../../src/cloud/azure.ts', import.meta.url), 'utf8').replace(/\/\/.*$/gm, ''), /powerOff/i)
})

test('sem vaga: na hora, na operação, e pela própria máquina quando a chave não lê operações', async () => {
  V.state = 'stopped'
  const one = driver(), before = acts()
  for (const code of ['AllocationFailed', 'ZonalAllocationFailed', 'OverconstrainedAllocationRequest', 'SkuNotAvailable']) { cloud.fail(/\/start$/, { status: 409, body: { error: { code, message: 'x' } } }, 1); await assert.rejects(one.act(REF, 'start', 'a'), problem('no-capacity'), code) }
  azure.full = true
  for (const operations of [true, false]) {
    azure.operations = operations
    const { follow } = await one.act(REF, 'start', 'b')
    assert.match(follow!, /^brazilsouth\/[0-9a-f-]{36}@[0-9T:.+Z-]+$/, 'a assinatura da operação não é guardada')
    assert.equal(await one.followed!(REF, follow!), 'no-capacity', String(operations))
  }
  assert.equal(acts() - before, 6)
  Object.assign(azure, { full: false, operations: true })
  const { follow } = await one.act(REF, 'start', 'c')
  assert.equal(await one.followed!(REF, follow!), 'running')
  for (let turn = 0; turn < 10 && (await one.get(REF)).busy; turn++);
  assert.equal(await one.followed!(REF, follow!), 'ok')
  await assert.rejects(one.followed!(REF, 'brazilsouth/../../x'))
})

test('erros: chave, papel, trava, muitos pedidos com a espera própria; e o segredo não aparece em nenhum', async () => {
  const wrong = driver({ secret: 'outro-segredo-que-ninguem-tem-0000' })
  await assert.rejects(wrong.check(), (error: unknown) => problem('credential')(error) && !/outro-segredo/.test((error as CloudFailure).said ?? ''))
  await assert.rejects(driver({ tenant: '00000000-0000-0000-0000-000000000001' }).check(), (error: unknown) => problem('credential')(error) && (error as CloudFailure).tag === 'AADSTS90002')
  const calls: [number, string, string][] = [[403, 'AuthorizationFailed', 'denied'], [409, 'ScopeLocked', 'protected'], [409, 'OperationNotAllowed', 'wrong-state'], [409, 'AnotherOperationInProgress', 'busy'], [404, 'ResourceNotFound', 'not-found']]
  for (const [status, code, wanted] of calls) { cloud.fail(/\/deallocate$/, { status, body: { error: { code, message: 'O segredo é ' + KEYS.azure.secret } } }, 1); await assert.rejects(driver().act(REF, 'stop', 'a'), (error: unknown) => problem(wanted)(error) && !(error as CloudFailure).said!.includes(KEYS.azure.secret), code) }
  cloud.fail(/\/deallocate$/, { status: 429, headers: { 'retry-after': '2', 'x-ms-ratelimit-microsoft.costmanagement-qpu-retry-after': '45' }, body: {} }, 1)
  await assert.rejects(driver().act(REF, 'stop', 'a'), (error: unknown) => problem('too-many')(error) && (error as CloudFailure).retryAfter === 45)
})

test('o passe fica na memória, serve a vários pedidos, é renovado antes do fim e só vai à Azure', async () => {
  const one = driver(), before = azure.passes.length
  await Promise.all([one.list(), one.get(REF), one.get(REF)])
  assert.equal(azure.passes.length - before, 1)
  // It ends in four minutes, and is renewed five before.
  azure.lasts = 240
  const short = driver()
  await short.get(REF); await short.get(REF)
  assert.equal(azure.passes.length - before, 7, 'três por leitura: a máquina e a situação dividem um, a placa e o endereço pedem outros')
  azure.lasts = 3599
  // One that was ended there is asked for again by a reading, and an action is not sent twice.
  const had = driver()
  await had.get(REF)
  azure.passes.push('outro')
  await had.get(REF)
  cloud.fail(/\/deallocate$/, { status: 401, body: { error: { code: 'ExpiredAuthenticationToken', message: 'x' } } }, 1)
  const sent = acts()
  await assert.rejects(had.act(REF, 'stop', 'a'), problem('credential'))
  assert.equal(acts() - sent, 1)
  assert.deepEqual([real.azure, real.azureLogin], ['https://management.azure.com', 'https://login.microsoftonline.com'])
  assert.ok(cloud.requests.filter(item => item.headers.authorization).every(item => item.provider === 'azure'))
})

test('console: o relay baixa o final, sem o passe, só no domínio da Azure, e o endereço temporário não aparece em lugar nenhum', async () => {
  const one = driver(), got = await one.console(REF) as { text: string }
  assert.match(got.text, /Linux version/)
  assert.ok(!JSON.stringify(got).includes('assinatura-temporaria'))
  assert.deepEqual([azure.blobs.length, azure.blobs[0].headers.authorization], [1, undefined])
  azure.blob = 'linha velha\n'.repeat(60_000) + 'fim do console'
  const long = await one.console(REF) as { text: string; cut?: boolean }
  assert.deepEqual([long.cut, long.text.length <= 256 * 1024, long.text.startsWith('linha velha'), long.text.endsWith('fim do console')], [true, true, true, true])
  azure.blob = undefined
  for (const uri of ['https://outro-lugar.exemplo.com/console.log?sig=assinatura-temporaria-de-teste', 'https://exemplo.com/.blob.core.windows.net/x', 'file:///etc/passwd', undefined]) {
    cloud.fail(/retrieveBootDiagnosticsData$/, { body: { serialConsoleLogBlobUri: uri } }, 1)
    const refused = await one.console(REF)
    assert.ok('missing' in refused && !JSON.stringify(refused).includes('assinatura'), uri)
  }
  assert.equal(azure.blobs.length, 2)
  assert.ok(real.azureBlobs.test('https://md-exemplo.z1.blob.storage.azure.net/x/console.log?sig=1') && real.azureBlobs.test('https://exemplo.blob.core.windows.net/x'))
  for (const bad of ['https://exemplo.blob.core.windows.net.exemplo.com/x', 'http://exemplo.blob.core.windows.net/x', 'https://exemplo.com/a.blob.core.windows.net/', 'https://x@exemplo.com/.blob.core.windows.net/']) assert.ok(!real.azureBlobs.test(bad), bad)
  cloud.fail(/retrieveBootDiagnosticsData$/, { status: 409, body: { error: { code: 'OperationNotAllowed', message: 'x' } } }, 1)
  assert.ok('missing' in await one.console(REF))
})

test('medidas: buraco não é zero; ação com 503 ou sem resposta sai uma vez, e a leitura se repete', async () => {
  const one = driver(), measures = await one.metrics!(REF)
  assert.deepEqual([measures.cpu, 'net' in measures, 'ram' in measures], [{ value: 4.2, at: Date.parse('2026-12-26T01:00:00Z') }, false, false])
  const restore = shortTimeout()
  try {
    for (const fault of [{ status: 503, body: 'x' }, { hang: true as const }]) {
      const before = acts(), stop = cloud.fail(/\/deallocate$/, fault)
      await assert.rejects(one.act(REF, 'stop', 'a'), problem('unreachable'))
      stop()
      assert.equal(acts() - before, 1)
      const reads = cloud.sent(/instanceView$/), off = cloud.fail(/instanceView$/, fault)
      await assert.rejects(one.get(REF), problem('unreachable'))
      off()
      assert.equal(cloud.sent(/instanceView$/) - reads, 3)
    }
  } finally { restore() }
})
