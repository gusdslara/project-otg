import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { digest, type Data } from '../../src/common.ts'
import { skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { fakeCloud, KEYS } from './fake.ts'
import { fastPower, fleet, puppet, relayIn, type Fleet } from './support.ts'

// Which machine an action reaches, and what proves that the key turns it back on.
await startPostgres()
const cloud = await fakeCloud(), clock = fastPower(), restoreHome = relayIn()
cloud.use()
after(async () => { clock.restore(); restoreHome(); await cloud.close(); await stopCluster() })
const calls = () => cloud.sent(/(Stop|Start|Reboot)Instances?$|(POST .*\/(stop|start|restart|reboot)$)/)
async function scene(work: (f: Fleet) => Promise<void>, options: Parameters<typeof fleet>[1] = {}) {
  const f = await fleet(cloud, options)
  try { await work(f) } finally { cloud.settings.held = false; cloud.settings.denied.clear(); await cloud.calm(); await f.close(); cloud.machines.length = 0 }
}
const link = (f: Fleet, id: string, vm: { id: string }, confirm = 'vps-dev', id_ = f.account) => f.send('POST', 'machines/' + id + '/cloud', { action: 'link', account: id_, ref: vm.id, uid: vm.id, role: 'dev', confirm })
const THREE = { casa: digest('pc-casa'), outro: digest('pc-outro'), segundo: digest('pc-segundo') }

test('o vínculo mudou entre a prévia e o clique: a prévia antiga não executa, e a nova mostra a outra máquina', { skip }, () => scene(async f => {
  const two = cloud.add({ provider: 'hostinger', name: 'outra-maquina', ips: ['203.0.113.222'] }), plan = await f.plan(), before = calls()
  assert.equal((await link(f, 'casa', two)).status, 200)
  const { status, body } = await f.run(plan)
  assert.deepEqual([status, body.plan?.target.name, calls() - before, f.vm.state, two.state], [409, 'outra-maquina', 0, 'running', 'running'])
  assert.match(body.error, /vínculo com o provedor mudou/)
}, { provider: 'hostinger' }))

test('a máquina do provedor com o IP da máquina do painel não se vincula a outra, e o vínculo de antes não a para', { skip }, () => scene(async f => {
  // Linked while the other one had not said where it is.
  assert.equal((await f.plan()).blocked, undefined)
  f.outro.state.addresses = [f.vm.ips[0], '10.0.0.5']
  await until(async () => (await f.see('outro'))!.addresses?.length, 'os endereços chegarem')
  const before = calls(), plan = await f.plan()
  assert.match(plan.blocked?.text ?? 'não bloqueou', /máquina de que o painel depende/)
  assert.equal((await f.run(plan, { confirm: 'vps-dev' })).status, 409)
  assert.match((await f.power()).problem.text, /máquina de que o painel depende/)
  await f.must('POST', 'machines/casa/cloud', { action: 'unlink' })
  const again = await link(f, 'casa', f.vm)
  assert.deepEqual([again.status, calls() - before], [409, 0])
  assert.match(again.body.error, /IP/)
  // Somebody says the panel is in none of them: it is still the address of another machine.
  await f.must('POST', 'machines/outro/cloud', { action: 'relay', here: false, confirm: 'vps-deploy' })
  assert.equal((await link(f, 'casa', f.vm)).status, 409)
  // The address left it, and the link stands again.
  f.outro.state.addresses = ['203.0.113.251']
  await until(async () => (await f.see('outro'))!.addresses?.[0] === '203.0.113.251', 'o endereço mudar')
  assert.equal((await link(f, 'casa', f.vm)).status, 200)
  assert.equal((await f.plan()).blocked, undefined)
}, { provider: 'hostinger' }))

test('dois OTGs da mesma máquina com vínculos diferentes: nenhum dos dois para, até sobrar um', { skip }, () => scene(async f => {
  const two = cloud.add({ provider: 'hostinger', name: 'producao-de-outro', ips: ['203.0.113.224'] }), second = puppet(f, 'segundo', { name: 'vps-dev 2' }), before = calls()
  f.others.push(second)
  f.machines.update('segundo', { role: 'dev' })
  await second.on()
  await until(async () => (await f.see('segundo'))?.state === 'online', 'o segundo chamar')
  assert.equal((await link(f, 'segundo', two, 'vps-dev 2')).status, 200)
  // Only now the panel learns that they are the same machine.
  second.state.boot = f.casa.state.boot
  await until(() => f.context.services.cloud!.same('segundo').length === 2, 'virarem a mesma')
  for (const id of ['casa', 'segundo']) for (const action of ['stop', 'restart']) {
    const plan = await f.plan(action, id)
    assert.match(plan.blocked?.text ?? 'não bloqueou', /vínculos diferentes/, id + ' ' + action)
    assert.equal((await f.run(plan, { confirm: plan.confirm ?? 'x' }, id)).status, 409)
  }
  assert.equal(calls() - before, 0)
  await f.must('POST', 'machines/segundo/cloud', { action: 'unlink', confirm: 'vps-dev 2' })
  assert.equal(f.context.services.cloud!.link('segundo'), undefined, 'sem ninguém confirmar, não herda o vínculo')
  assert.equal((await link(f, 'segundo', f.vm, 'vps-dev 2')).status, 200)
  const plan = await f.plan('stop', 'segundo')
  assert.deepEqual([plan.blocked, plan.target.name], [undefined, 'dev-1'])
}, { provider: 'hostinger', hosts: THREE }))

test('trocar o vínculo não passa por um instante sem vínculo', { skip }, () => scene(async f => {
  const two = cloud.add({ provider: 'hostinger', name: 'outra-maquina', ips: ['203.0.113.224'] }), seen = new Set<string>()
  let open = true
  const watch = (async () => { while (open) { seen.add(f.context.services.cloud!.link('casa')?.uid ?? 'nenhum'); await new Promise(setImmediate) } })()
  try { assert.equal((await link(f, 'casa', two)).status, 200) } finally { open = false; await watch }
  assert.deepEqual([seen.has('nenhum'), f.context.services.cloud!.link('casa')?.uid], [false, two.id])
}, { provider: 'hostinger' }))

test('parada sem confirmação e vínculo trocado: a outra máquina não confirma a parada desta', { skip }, () => scene(async f => {
  const two = cloud.add({ provider: 'hostinger', name: 'dois', ips: ['203.0.113.223'], state: 'stopped' })
  cloud.settings.held = true
  f.vm.power = undefined
  assert.equal((await f.run(await f.plan())).status, 202)
  await f.flow('late')
  assert.equal((await link(f, 'casa', two)).status, 200)
  const pg = (await import('pg')).default, client = new pg.Client({ connectionString: f.url })
  await client.connect()
  try {
    const row = await until(async () => (await client.query('select state, ended_at, why from cloud.actions where ended_at is not null')).rows[0], 'a ação terminar') as Data
    assert.equal(row.state, 'late')
    assert.match(row.why.text, /vínculo com o provedor mudou/)
  } finally { await client.end() }
  assert.deepEqual([f.told.some(notice => /vps-dev parou/.test(notice.title)), f.vm.state], [false, 'running'])
}, { provider: 'hostinger' }))

test('ligar o que já está ligado não prova nada: só um pedido aceito pelo provedor vira a prova de que a chave a liga', { skip }, () => scene(async f => {
  cloud.settings.denied.add('start')
  const before = calls(), noted = async () => (await f.plan()).notes.some((note: Data) => /Nunca ligamos/.test(note.text))
  const { status, body } = await f.start()
  assert.deepEqual([status, body.error], [409, 'A máquina já está ligada.'])
  // Asked by a rule it is not a refusal, and proves nothing either.
  const asked = await f.context.services.cloud!.start('casa', { kind: 'schedule' })
  assert.ok('id' in asked)
  assert.equal((await f.ended()).state, 'done')
  assert.deepEqual([calls() - before, (await f.power()).link.startedAt, await noted()], [0, null, true])
  assert.ok(!JSON.stringify((await f.plan()).notes).includes('Da última vez'))
}, { provider: 'magalu' }))

test('a chave que foi recusada ao ligar não para mais a máquina, até ser informada de novo', { skip }, () => scene(async f => {
  cloud.settings.denied.add('start')
  await f.run(await f.plan())
  assert.equal((await f.ended()).state, 'done')
  await f.start()
  assert.equal((await f.ended()).state, 'failed')
  // To try again is always possible: the permission may have been given at the provider.
  assert.equal((await f.see('casa'))!.power.can.start.ready, true)
  const back = async () => { f.vm.state = 'running'; await f.casa.on(); await until(async () => (await f.see('casa'))!.state === 'online', 'voltar') }
  await back()
  const before = calls(), plan = await f.plan()
  assert.match(plan.blocked?.text ?? 'não bloqueou', /recusou ligar esta máquina/)
  assert.equal((await f.run(plan, { confirm: 'vps-dev' })).status, 409)
  // It is written down: another relay over the same database says the same.
  await f.fall()
  assert.match((await f.plan()).blocked?.text ?? 'não bloqueou', /recusou ligar esta máquina/)
  assert.equal(calls() - before, 0)
  cloud.settings.denied.clear()
  await f.must('PATCH', 'cloud/accounts/' + f.account, { secret: { ...KEYS.magalu } })
  assert.equal((await f.plan()).blocked, undefined)
  // The other way out: a start that the provider takes.
  cloud.settings.denied.add('start')
  await f.run(await f.plan()); await f.ended(); await f.start(); await f.ended()
  cloud.settings.denied.clear()
  await f.start()
  assert.equal((await f.ended()).state, 'done')
  assert.equal((await f.plan()).blocked, undefined)
}, { provider: 'magalu' }))

test('a permissão consertada no provedor vale na hora de ligar, sem esperar a próxima conferência', { skip }, () => scene(async f => {
  cloud.settings.denied.add('StartInstances')
  await f.plan()
  f.vm.state = 'stopped'
  await f.casa.off()
  await until(async () => (await f.see('casa'))!.state === 'offline', 'a máquina sumir')
  assert.match((await f.start()).body.error, /não pode ligar/)
  cloud.settings.denied.clear()
  assert.equal((await f.start()).status, 202)
  assert.equal((await f.ended()).state, 'done')
}))
