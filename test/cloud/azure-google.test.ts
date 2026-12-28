import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { speakAzure } from './azure-fake.ts'
import { fakeCloud, KEYS, secretsOf } from './fake.ts'
import { speakGoogle } from './google-fake.ts'
import { fastPower, fleet, relayIn, written, type Fleet } from './support.ts'

await startPostgres()
const cloud = await fakeCloud(), clock = fastPower(), restoreHome = relayIn(), azure = speakAzure(cloud), google = speakGoogle(cloud), said: string[] = []
cloud.use()
const print = console.error
console.error = (...parts: unknown[]) => { said.push(parts.map(String).join(' ')); print(...parts) }
after(async () => { console.error = print; clock.restore(); restoreHome(); await cloud.close(); await stopCluster() })
const acts = () => cloud.sent(/^POST .*\/(start|stop|deallocate|restart|reset|powerOff)$/i), notes = (plan: Data) => (plan.notes as Data[]).map(note => note.text)
async function scene(provider: 'azure' | 'google', work: (f: Fleet) => Promise<void>, options: Parameters<typeof fleet>[1] = {}) {
  const f = await fleet(cloud, { provider, ...options })
  try { await work(f) } finally { cloud.settings.held = false; cloud.settings.denied.clear(); Object.assign(azure, { full: false, stale: 0, operations: false }); google.full = false; await cloud.calm(); await f.close(); cloud.machines.length = 0 }
}
/** What is known of the keys and of the passes, in everything that was answered, written or told. */
async function clean(f: Fleet, ...more: unknown[]) {
  const everything = JSON.stringify([more, await f.power(), await f.see('casa'), await f.must('GET', 'cloud/accounts'), await f.lines(), f.told, said]) + await written(f.url)
  for (const secret of [...secretsOf(), 'assinatura-temporaria', 'assinatura-da-operacao', 'passe-de-teste', 'azure-blob']) assert.ok(!everything.includes(secret), secret.slice(0, 24))
}

for (const [provider, verb, texts] of [
  ['azure', 'deallocate', ['Vamos parar e liberar a máquina: a computação deixa de ser cobrada. Discos e IP fixo continuam.', 'O disco temporário, se ela tiver um, é apagado ao liberar.', 'Ao ligar de novo, pode faltar vaga na região.']],
  ['google', 'stop', ['A máquina deixa de ser cobrada. Discos e IP fixo continuam.', 'O IP pode mudar. Depois de ligar, o OTG confere e avisa.', 'Ao ligar de novo, pode faltar vaga na região.']],
] as const) {
  test(provider + ': parar e ligar com uma chamada de cada, o relay caindo no meio, e nenhum segredo em lugar nenhum', { skip }, () => scene(provider, async f => {
    const plan = await f.plan(), before = acts()
    assert.equal(plan.blocked, undefined, JSON.stringify(plan.blocked))
    assert.deepEqual(notes(plan).slice(0, texts.length), texts)
    cloud.settings.held = true
    assert.equal((await f.run(plan)).status, 202)
    await f.flow('machine')
    await f.fall()
    cloud.settings.held = false
    assert.deepEqual([(await f.ended()).state, f.vm.state, acts() - before], ['done', 'stopped', 1])
    assert.match(cloud.requests.findLast(item => item.method === 'POST' && item.provider === provider && !/testIam|retrieve|CostManagement/.test(item.path))!.path, new RegExp('/' + verb + '$'))
    // What it said before stopping is kept, sealed: with it off neither of them is counted on for that.
    const log = await f.must('GET', 'machines/casa/power/log')
    assert.match(log.console.text, /Linux version/)
    const again = await f.plan()
    assert.equal(again.blocked.text, 'A máquina já está parada.')
    assert.equal((await f.run(again)).status, 409)
    assert.equal(acts() - before, 1)
    assert.equal((await f.start()).status, 202)
    assert.deepEqual([(await f.ended()).state, acts() - before], ['done', 2])
    if (provider === 'google') { const ids = google.ids.slice(-2), { actions } = await f.power(); assert.deepEqual(ids, actions.map((item: Data) => item.id).reverse()) }
    await clean(f, plan, again, log)
    // Another machine with that name is not this one, whatever the case the number is written in.
    f.vm.id = provider === 'azure' ? '99999999-9999-4999-8999-999999999999' : '9999999999999999999'
    const other = await f.plan()
    assert.match(other.blocked.text, /outra máquina/)
    assert.equal(acts() - before, 2)
  }))

  test(provider + ': sem vaga depois do pedido, a frase é a certa e a pessoa decide; o que é automático tenta de novo com outro número', { skip }, () => scene(provider, async f => {
    await f.run(await f.plan())
    await f.ended()
    const full = provider === 'azure' ? azure : google, before = acts()
    full.full = true
    await f.start()
    const refused = await f.ended()
    assert.deepEqual([refused.action, refused.state, refused.why.text, acts() - before], ['start', 'failed', 'O provedor está sem vaga para ligar esta máquina agora. Tente de novo em alguns minutos.', 1])
    assert.equal(f.vm.state, 'stopped')
    const asked = await f.context.services.cloud!.start('casa', { kind: 'schedule' })
    assert.ok('id' in asked, JSON.stringify(asked))
    await until(async () => (await f.power()).power.flow?.why?.text.includes('tenta de novo sozinho'), 'dizer que tenta de novo', 30_000)
    full.full = false
    assert.deepEqual([(await f.ended()).state, f.vm.state, acts() - before >= 3], ['done', 'running', true])
    if (provider === 'google') assert.equal(new Set(google.ids).size, google.ids.length, 'cada tentativa tem o seu número')
  }))
}

test('azure desligada por dentro: segue cobrada e não conta como parada; liberar faz uma chamada, e liberada, nenhuma', { skip }, () => scene('azure', async f => {
  f.casa.cut()
  f.vm.state = 'stopped-billed'
  await until(async () => (await f.see('casa'))!.state === 'offline', 'a máquina sumir')
  const plan = await f.plan(), { power } = await f.power(), before = acts()
  assert.deepEqual([power.state, power.can.stop.ready, power.can.start.ready, power.can.restart.ready], ['stopped-billed', true, true, false])
  assert.deepEqual([plan.blocked, plan.confirm, notes(plan)[0]], [undefined, 'vps-dev', 'O sistema dela já está desligado. Liberar só acaba com a cobrança.'])
  // The same locks: the name typed, and the machine of the panel never.
  assert.equal((await f.run(plan, { confirm: 'outra' })).status, 400)
  assert.equal((await f.run(plan)).status, 202)
  assert.deepEqual([(await f.ended()).state, f.vm.state, acts() - before], ['done', 'stopped', 1])
  assert.deepEqual([(await f.plan()).blocked.text, (await f.power()).power.state, acts() - before, cloud.sent(/powerOff/i)], ['A máquina já está parada.', 'stopped', 1, 0])
}))

test('azure: a falha de vaga de ontem, que ela ainda mostra depois de aceitar o pedido, não encerra o de agora', { skip }, () => scene('azure', async f => {
  await f.run(await f.plan())
  await f.ended()
  azure.full = true
  await f.start()
  assert.equal((await f.ended()).state, 'failed')
  Object.assign(azure, { full: false, stale: 3 })
  const before = acts()
  await f.start()
  assert.deepEqual([(await f.ended()).state, f.vm.state, acts() - before], ['done', 'running', 1])
}))

test('azure: a espera que a consulta de gasto pede não segura ligar, parar nem ler a máquina', { skip }, () => scene('azure', async f => {
  await f.run(await f.plan())
  await f.ended()
  const before = acts(), asked = cloud.sent(/CostManagement/)
  cloud.fail(/CostManagement/, { status: 429, headers: { 'x-ms-ratelimit-microsoft.costmanagement-qpu-retry-after': '3000' }, body: {} }, 1)
  await f.context.services.costs!.report()
  await until(async () => (await f.context.services.costs!.report()).clouds[0]?.state === 'failed', 'o gasto ser recusado')
  assert.deepEqual([(await f.start()).status, (await f.ended()).state, f.vm.state, (await f.power()).problem], [202, 'done', 'running', undefined])
  assert.equal((await f.run(await f.plan())).status, 202)
  assert.deepEqual([(await f.ended()).state, acts() - before, cloud.sent(/CostManagement/) - asked], ['done', 2, 1])
}))

test('google: disco local impede a parada, reiniciar pelo provedor avisa que é na força, e a chave de só ver não liga nem para', { skip }, async () => {
  await scene('google', async f => {
    const before = acts()
    assert.match((await f.plan()).blocked.text, /disco que se perde ao parar/)
    assert.equal(acts() - before, 0)
    const restart = await f.plan('restart')
    assert.ok(notes(restart).includes('Este provedor desliga na força, como tirar da tomada.'))
  }, { machine: { disk: 'instance-store' } })
  await scene('google', async f => {
    await f.must('PATCH', 'cloud/accounts/' + f.account, { secret: { ...KEYS.google, scope: 'view' } })
    const before = acts()
    assert.match((await f.plan()).blocked.text, /não pode parar máquinas/)
    assert.equal(acts() - before, 0)
  })
})

test('a conta: o arquivo do Google é lido aqui, só a parte que interessa é guardada, e o segredo da Azure avisa antes de vencer', { skip }, () => scene('google', async f => {
  const { items } = await f.must('GET', 'cloud/accounts')
  assert.deepEqual([items[0].tail, items[0].provider, items[0].can.view], ['5a6b', 'google', true])
  for (const file of ['não é um arquivo', JSON.stringify({ type: 'service_account' }), KEYS.google.file.replace('service_account', 'authorized_user')]) {
    const answer = await f.send('POST', 'cloud/accounts', { provider: 'google', name: 'x', secret: { scope: 'act', file } })
    assert.deepEqual([answer.status, answer.body.field], [400, 'file'])
  }
  const day = 86_400_000, { account } = await f.must('POST', 'cloud/accounts', { provider: 'azure', name: 'Azure de teste', secret: KEYS.azure, expiresAt: Date.now() + 29 * day })
  assert.deepEqual([account.state, account.tail], ['expiring', '7E3B'])
  assert.equal((await f.send('POST', 'cloud/accounts', { provider: 'azure', name: 'x', secret: { ...KEYS.azure, tenant: 'login.exemplo.com/x' } })).body.field, 'tenant')
  await clean(f)
}))
