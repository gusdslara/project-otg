import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { digest, type Data } from '../../src/common.ts'
import { addUser } from '../access/world.ts'
import { skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { fakeCloud } from './fake.ts'
import { fastPower, fleet, puppet, relayIn, type Fleet } from './support.ts'

await startPostgres()
const cloud = await fakeCloud(), clock = fastPower(), restoreHome = relayIn()
cloud.use()
after(async () => { clock.restore(); restoreHome(); await cloud.close(); await stopCluster() })
const starts = () => cloud.sent(/StartInstances$/), hosts = { casa: digest('pc-casa'), outro: digest('pc-outro'), segundo: digest('pc-segundo') }
const OUT = /seu acesso não alcança ligar/
async function scene(work: (f: Fleet) => Promise<void>) {
  const f = await fleet(cloud, { hosts })
  try { await work(f) } finally { await cloud.calm(); await f.close(); cloud.machines.length = 0 }
}
/** "segundo" calls and says the same start of the system as "casa". */
async function second(f: Fleet) {
  const other = puppet(f, 'segundo', { name: 'vps-dev 2' })
  f.others.push(other)
  other.state.boot = f.context.told('casa')!.bootId!
  await other.on()
  await until(() => f.context.services.cloud!.same('segundo').length === 2, 'dizerem ser a mesma')
  return other
}
async function person(f: Fleet, name: string, grants: Data[]) {
  await addUser(f.directory!, 'dev', { name, grants } as never)
  const token = await f.enter(name.toLowerCase())
  await f.elevate(token)
  return token
}
async function stopped(f: Fleet) { f.vm.state = 'stopped'; await f.casa.off(); await until(async () => (await f.power()).power.state === 'stopped', 'o provedor dizer que parou') }
const POWER = ['machines.power'], confirm = (f: Fleet) => f.must('POST', 'machines/segundo/cloud', { action: 'link', account: f.account, ref: f.ref, uid: f.vm.id })
/** What a report could say of the machine of somebody else. */
const secrets = (f: Fleet) => [f.vm.id, f.vm.name, f.vm.ips[0]!, 'Conta de teste', 'vps-dev"', 'conversa-alheia']

test('um OTG que só diz ser da mesma máquina não liga a outra, não vê nada dela, e a administração é avisada uma vez', { skip }, () => scene(async f => {
  const davi = await person(f, 'Davi', [{ machine: 'segundo', extras: POWER }]), told: Data[] = [], tell = f.context.tellAdmins
  f.context.tellAdmins = given => { told.push(given); tell(given) }
  f.casa.work({ kind: 'session', what: { text: 'conversa-alheia' }, project: 'alheio', owner: 'outra-pessoa' } as never)
  await until(async () => (await f.power()).busy.length === 1, 'o trabalho de casa chegar')
  await second(f)
  const report = await f.power('segundo', davi), all = JSON.stringify(report)
  assert.deepEqual([report.link, report.busy, report.actions], [undefined, [], []])
  for (const secret of secrets(f)) assert.ok(!all.includes(secret), secret)
  const plan = await f.plan('stop', 'segundo', davi)
  assert.deepEqual([plan.target, plan.busy, plan.people, plan.sites, plan.names], [null, [], [], [], []])
  for (const secret of secrets(f)) assert.ok(!JSON.stringify(plan).includes(secret), secret)
  await until(() => told.length > 0, 'o aviso')
  assert.deepEqual([told.length, told[0]!.title.text, told[0]!.body.params], [1, 'Duas máquinas dizem ser a mesma', { guest: 'vps-dev 2', host: 'vps-dev' }])
  assert.deepEqual([(await f.power()).claims, (await f.power('segundo')).claims], [['segundo'], ['casa']])
  await stopped(f)
  const before = starts()
  assert.equal((await f.start('segundo', davi)).status, 409)
  // Not even who administers starts it by the one that nobody confirmed.
  assert.equal((await f.start('segundo')).status, 409)
  assert.equal(starts(), before)
  // And it does not get in the way of the machine that is linked.
  assert.equal((await f.start()).status, 202)
  assert.equal((await f.ended()).state, 'done')
  assert.equal(told.length, 1)
}))

test('quem administra confirma escolhendo a mesma máquina do provedor; daí em diante liga só quem alcança os dois OTGs', { skip }, () => scene(async f => {
  const davi = await person(f, 'Davi', [{ machine: 'segundo', extras: POWER }]), rui = await person(f, 'Rui', [{ machine: 'casa', extras: POWER }, { machine: 'segundo', extras: POWER }])
  await second(f)
  const { items } = await f.must('GET', 'cloud/accounts/' + f.account + '/instances')
  assert.deepEqual([items[0].machine, items[0].claims], ['casa', ['segundo']])
  await confirm(f)
  const kept = f.context.services.cloud!
  assert.deepEqual([kept.link('segundo')?.uid, kept.link('casa')?.uid, (await f.power()).claims], [f.vm.id, f.vm.id, undefined])
  const report = await f.power('segundo', davi)
  assert.deepEqual([report.link, report.actions], [{ provider: 'aws-ec2' }, []])
  for (const secret of secrets(f)) assert.ok(!JSON.stringify(report).includes(secret), secret)
  assert.match(report.power.can.start.reason.text ?? report.power.can.start.reason, OUT)
  await stopped(f)
  const before = starts(), refused = await f.start('segundo', davi)
  assert.equal(refused.status, 409)
  assert.match(refused.body.error, OUT)
  const asked = await f.send('POST', 'machines/segundo/wake', { start: true, call: { route: 'POST start', body: { project: 'meu', agent: 'claude', text: 'x' }, id: '0d2f7c1e-2222-4222-8333-944455556666' } }, davi)
  assert.deepEqual([asked.status, starts()], [409, before])
  assert.equal((await f.start('segundo', rui)).status, 202)
  assert.equal((await f.ended()).state, 'done')
}))

test('a confirmação vale depois de o painel reiniciar e cai quando os dois deixam de dizer o mesmo', { skip }, () => scene(async f => {
  const other = await second(f)
  await confirm(f)
  await f.fall()
  await until(() => f.context.services.cloud!.link('segundo')?.uid === f.vm.id, 'o vínculo continuar')
  // A start of its own, for longer than a restart takes.
  other.state.boot = '0d2f7c1e-3333-4222-8333-944455556666'
  const now = Date.now
  let ahead = 0
  try {
    await until(() => f.context.told('segundo')?.bootId === other.state.boot, 'dizer outro início')
    // Little by little, and both call at each step: one that is silent says nothing of the other.
    Date.now = () => now() + ahead
    for (; ahead < 140_000 && f.context.services.cloud!.link('segundo'); ahead += 4000) { const from = Date.now(); await until(() => ['casa', 'segundo'].every(id => (f.context.told(id)?.seenAt ?? 0) > from), 'os dois chamarem') }
    assert.ok(ahead >= 120_000, String(ahead))
    assert.equal(f.context.services.cloud!.link('segundo'), undefined)
  } finally { Date.now = now }
  other.state.boot = f.context.told('casa')!.bootId!
  await until(() => f.context.services.cloud!.same('segundo').length === 2, 'dizerem ser a mesma de novo')
  assert.equal(f.context.services.cloud!.link('segundo'), undefined)
}))

test('quem só vê a máquina recebe o provedor e o estado; a conta é de quem pode ligar, e o id dela de quem administra', { skip }, () => scene(async f => {
  const bia = await person(f, 'Bia', [{ machine: 'casa' }]), rui = await person(f, 'Rui', [{ machine: 'casa', extras: POWER }])
  const seen = await f.power('casa', bia)
  assert.deepEqual([Object.keys(seen.link), seen.link.provider, seen.power.state], [['provider'], 'aws-ec2', 'running'])
  for (const secret of [f.vm.id, 'Conta de teste', f.vm.ips[0]!]) assert.ok(!JSON.stringify(seen).includes(secret), secret)
  const powers = await f.power('casa', rui)
  assert.deepEqual([powers.link.uid, powers.link.accountName, powers.link.account], [f.vm.id, 'Conta de teste', null])
  assert.equal((await f.power()).link.account, f.account)
}))
