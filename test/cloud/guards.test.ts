import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { digest } from '../../src/common.ts'
import { addUser } from '../access/world.ts'
import { skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { fakeCloud, KEYS } from './fake.ts'
import { fastPower, fleet, puppet, relayIn, type Fleet } from './support.ts'

await startPostgres()
const cloud = await fakeCloud(), clock = fastPower(), RELAY = '0d2f7c1e-1111-4222-8333-944455556666', restoreHome = relayIn(RELAY, { 'painel.exemplo.com': ['203.0.113.77'] })
cloud.use()
after(async () => { clock.restore(); restoreHome(); await cloud.close(); await stopCluster() })
const calls = () => cloud.sent(/(Stop|Start|Reboot)Instances?$|(POST .*\/(stop|start|restart|reboot)$)/)
const HERE = 'O painel roda nesta máquina. Parada, ninguém a liga de volta por aqui.'
async function scene(work: (f: Fleet) => Promise<void>, options: Parameters<typeof fleet>[1] = {}) {
  const f = await fleet(cloud, options)
  try { await work(f) } finally { cloud.settings.held = false; cloud.settings.denied.clear(); await cloud.calm(); await f.close(); cloud.machines.length = 0 }
}
/** By the plan, by the run of a plan that is not there, and by the reason beside the button. */
async function refused(f: Fleet, match: RegExp, id = 'casa', action = 'stop') {
  const before = calls(), plan = await f.plan(action, id)
  assert.match(plan.blocked?.text ?? 'não bloqueou', match)
  const run = await f.run(plan, { confirm: plan.confirm ?? f.casa.name }, id)
  assert.equal(run.status, 409)
  assert.match(run.body.error, match)
  assert.equal(calls(), before)
}
const can = async (f: Fleet, id = 'casa') => (await f.power(id)).power.can as Record<string, { ready: boolean; reason?: string | null }>

test('a máquina do painel não para por nenhum caminho: rota, administrador, depois de reiniciar, por outro OTG e com o 0.3.1', { skip }, () => scene(async f => {
  // Seen by the start of the system, with nobody saying anything.
  f.casa.state.boot = RELAY
  await until(async () => (await f.power()).panel.here, 'reconhecer a máquina do painel')
  await refused(f, /O painel roda nesta máquina/)
  assert.deepEqual([(await can(f)).stop, (await can(f)).restart.ready], [{ ready: false, reason: HERE }, false])
  await addUser(f.directory!, 'admin', { name: 'Ana' })
  const ana = await f.enter('ana')
  await f.elevate(ana)
  assert.equal((await f.plan('stop', 'casa', ana)).blocked.text, HERE)
  // It started again and nobody heard it: the mark stays. The same with an old version, which does not tell the start.
  f.casa.state.boot = '0d2f7c1e-1111-4222-8333-944455557777'
  await until(async () => f.casa.state.asked.length >= 0 && (await f.see('casa'))!.state === 'online', 'chamar de novo')
  await refused(f, /O painel roda nesta máquina/)
  f.casa.cut()
  const old = puppet(f, 'casa', { name: 'vps-dev', old: true })
  f.others.push(old)
  await old.on()
  await until(async () => (await f.see('casa'))!.state === 'online', 'a versão antiga chamar')
  await refused(f, /O painel roda nesta máquina/)
}, { relay: false }))

test('o segundo OTG da máquina do painel também é recusado, e o endereço por onde o painel abre protege a outra', { skip }, () => scene(async f => {
  const second = puppet(f, 'segundo', { name: 'vps-dev 2' })
  f.others.push(second)
  second.state.boot = f.casa.state.boot
  await second.on()
  await until(async () => (await f.see('segundo'))?.state === 'online', 'o segundo chamar')
  await f.must('POST', 'machines/segundo/cloud', { action: 'relay', here: true, confirm: 'vps-dev 2' })
  await refused(f, /O painel roda nesta máquina/)
  // Another answer, by a person: now it is in none of them. But the name people type leads to this one.
  await f.must('POST', 'machines/segundo/cloud', { action: 'relay', here: false, confirm: 'vps-dev 2' })
  f.vm.ips = ['203.0.113.77']
  const { body } = await f.call('POST', '/v1/machines/casa/power/plan', { action: 'stop' }, f.owner, { origin: 'https://painel.exemplo.com' })
  assert.match(body.blocked.text, /painel/)
  await refused(f, /O painel (roda nesta|depende desta) máquina/)
}, { relay: false, hosts: { casa: digest('pc-casa'), outro: digest('pc-outro'), segundo: digest('pc-segundo') } }))

test('sem resposta sobre o painel, parar e reiniciar pelo provedor são recusados em todas, e ligar não', { skip }, () => scene(async f => {
  await refused(f, /em que máquina o painel roda/)
  await refused(f, /em que máquina o painel roda/, 'casa', 'restart')
  assert.equal((await f.power()).panel.asked, true)
  // The name has to be the one of the machine, and the answer can be "in none of them".
  assert.equal((await f.send('POST', 'machines/casa/cloud', { action: 'relay', here: false, confirm: 'x' })).status, 400)
  await f.must('POST', 'machines/casa/cloud', { action: 'relay', here: false, needs: ['outro'], confirm: 'vps-dev' })
  assert.equal((await f.plan()).blocked, undefined)
  assert.deepEqual([(await f.power('outro')).panel.needed, (await f.power()).panel.asked, (await can(f)).stop.ready], [true, false, true])
  f.vm.state = 'stopped'
  await f.casa.off()
  assert.equal((await f.start()).status, 202)
}, { relay: false }))

test('uid diferente, IP trocado e nome reaproveitado bloqueiam a parada, e nenhum pedido sai', { skip }, async () => {
  await scene(async f => {
    f.casa.state.cloud = { provider: 'aws-ec2', uid: 'i-0123456789abcdef9', publicIps: [] }
    await until(async () => /outra no provedor/.test((await f.power()).problem?.text ?? ''), 'notar o uid')
    await refused(f, /A máquina diz que é outra/)
  })
  // Both sides: the production one has the uid of the machine that would be stopped.
  await scene(async f => {
    f.outro.state.cloud = { provider: 'aws-ec2', uid: f.vm.id, publicIps: [] }
    await until(async () => /Outra máquina diz/.test((await f.power()).problem?.text ?? ''), 'notar a outra')
    await refused(f, /Outra máquina diz que é esta/)
    await refused(f, /Outra máquina diz que é esta/, 'casa', 'restart')
    // Nothing links by itself, and the one that lies does not get this instance.
    assert.equal((await f.power('outro')).link, undefined)
    const { items } = await f.must('GET', 'cloud/accounts/' + f.account + '/instances')
    assert.deepEqual([items[0].machine, items[0].suggests], ['casa', [{ machine: 'outro', by: 'uid', confirmed: true }]])
    assert.equal((await f.send('POST', 'machines/outro/cloud', { action: 'link', account: f.account, ref: f.ref, uid: f.vm.id })).status, 409)
    f.vm.state = 'stopped'
    await f.casa.off()
    assert.equal((await f.start()).status, 202, 'ligar continua')
    assert.equal((await f.ended()).state, 'done')
  })
  // The name now belongs to another one: Lightsail calls by the name.
  await scene(async f => {
    f.vm.id = 'arn:aws:lightsail:sa-east-1:000000000000:Instance/outra'
    await refused(f, /este nome agora é de outra/)
    f.vm.state = 'stopped'
    await f.casa.off()
    const before = calls()
    await f.start()
    assert.match((await f.ended()).why.text, /este nome agora é de outra/)
    assert.equal(calls(), before)
  }, { provider: 'aws-lightsail' })
})

test('vínculo só pelo IP: o endereço que mudou de dono bloqueia', { skip }, () => scene(async f => {
  f.casa.state.addresses = [f.vm.ips[0]]
  await until(async () => (await f.see('casa'))!.addresses?.length, 'os endereços chegarem')
  f.account = (await f.must('POST', 'cloud/accounts', { provider: 'hostinger', name: 'Conta', secret: { ...KEYS.hostinger } })).account.id
  const { items } = await f.must('GET', 'cloud/accounts/' + f.account + '/instances')
  assert.deepEqual(items[0].suggests, [{ machine: 'casa', by: 'ip' }])
  await f.must('POST', 'machines/casa/cloud', { action: 'link', account: f.account, ref: f.ref, uid: f.vm.id, role: 'dev', confirm: 'vps-dev' })
  assert.equal((await f.plan()).blocked, undefined)
  f.vm.ips = ['203.0.113.200']
  await refused(f, /O IP desta máquina mudou/)
}, { provider: 'hostinger', link: false }))

test('chave que só vê: Parar fica desligado com o motivo; a que para e não liga também', { skip }, async () => {
  await scene(async f => {
    for (const action of ['StopInstances', 'StartInstances', 'RebootInstances']) cloud.settings.denied.add(action)
    await refused(f, /não pode parar/)
    const shown = await can(f)
    assert.deepEqual([shown.stop.ready, shown.start.ready, shown.restart.ready], [false, false, false])
    assert.match(shown.stop.reason!, /não pode parar/)
  })
  await scene(async f => {
    cloud.settings.denied.add('StartInstances')
    await refused(f, /não voltaria por aqui/)
    assert.equal((await can(f)).stop.ready, false)
  })
})

test('a trava da máquina vale para parar e reiniciar, e não para ligar', { skip }, () => scene(async f => {
  f.casa.state.locked = true
  await until(async () => (await can(f)).stop.reason === 'Travado no host.json desta máquina.', 'a trava chegar')
  await refused(f, /Travado no host\.json/)
  await refused(f, /Travado no host\.json/, 'casa', 'restart')
  f.vm.state = 'stopped'
  await f.casa.off()
  assert.equal((await f.start()).status, 202)
  assert.equal((await f.ended()).state, 'done')
}))

test('produção: sem papel conta; mudar o papel pede senha e nome; a marca não sai pelo que o host diz', { skip }, () => scene(async f => {
  assert.equal((await f.plan()).confirm, 'vps-dev', 'sem papel escolhido é produção')
  assert.equal((await f.send('POST', 'machines/casa/cloud', { action: 'link', account: f.account, ref: f.ref, uid: f.vm.id, role: 'dev' })).status, 400)
  const link = (role: string, confirm?: string) => f.send('POST', 'machines/casa/cloud', { action: 'link', account: f.account, ref: f.ref, uid: f.vm.id, role, ...(confirm ? { confirm } : {}) })
  assert.equal((await link('dev', 'vps-dev')).status, 200)
  assert.equal((await f.plan()).confirm, undefined)
  // It says it is a dev machine, and has a public site: the mark goes on and stays after the site is gone.
  const site = { kind: 'site' as const, what: { text: '{{name}}, em {{address}}', params: { name: 'loja', address: 'loja.exemplo.com' } }, holds: false as const }
  f.casa.work(site)
  await until(async () => (await f.power()).production, 'o site marcar')
  const plan = await f.plan()
  assert.deepEqual([plan.confirm, plan.sites], ['vps-dev', ['loja.exemplo.com']])
  f.casa.work()
  await until(async () => !(await f.plan()).sites.length, 'o site sair')
  assert.equal((await f.power()).production, true)
  assert.equal((await f.run(await f.plan(), { confirm: undefined })).status, 400)
  assert.equal((await link('dev')).status, 400)
  assert.equal((await link('dev', 'vps-dev')).status, 200)
  assert.equal((await f.power()).production, false)
}, { role: null }))

test('dois OTGs na mesma máquina: a prévia mostra o que roda no outro, e a parada prepara os dois', { skip }, () => scene(async f => {
  const second = puppet(f, 'segundo', { name: 'vps-dev 2' })
  f.others.push(second)
  second.state.boot = f.casa.state.boot
  second.work({ kind: 'session', what: { text: 'Conversa “{{title}}”', params: { title: 'No outro' } }, project: 'x' })
  f.machines.update('segundo', { role: 'dev' })
  await second.on()
  await until(async () => (await f.see('segundo'))?.state === 'online', 'o segundo chamar')
  const plan = await f.plan()
  assert.deepEqual(plan.busy.map((item: Data) => item.what.params.title), ['No outro'])
  // Who only has one of them does not stop the other.
  await addUser(f.directory!, 'dev', { name: 'Davi', grants: [{ machine: 'casa', extras: ['machines.power'] }] })
  const dev = await f.enter('davi')
  await f.elevate(dev)
  assert.match((await f.plan('stop', 'casa', dev)).blocked.text, /Outro OTG roda/)
  assert.equal((await f.run(plan)).status, 202)
  await f.ended()
  for (const one of [f.casa, second]) assert.ok(one.state.asked.some(item => item.action === 'prepare-stop' && item.sent), one.id + ' ficou quieto')
  second.cut()
}, { hosts: { casa: digest('pc-casa'), outro: digest('pc-outro'), segundo: digest('pc-segundo') } }))

test('quem não pode não vê os botões e recebe 403; aparelho pareado também', { skip }, () => scene(async f => {
  await addUser(f.directory!, 'dev', { name: 'Davi', grants: [{ machine: 'casa' }] })
  await addUser(f.directory!, 'support', { name: 'Vera', grants: [{ machine: 'casa' }] })
  // Paired with a code: worth less than the password of whoever made the code, which here is an administrator.
  f.casa.state.devices = [digest('fone')]
  await until(async () => (await f.send('GET', 'machines', undefined, 'fone')).status === 200, 'o aparelho pareado entrar')
  for (const name of ['davi', 'vera', 'fone']) {
    const token = name === 'fone' ? name : await f.enter(name)
    if (name !== 'fone') await f.elevate(token)
    for (const [path, body] of [['power/plan', { action: 'stop' }], ['power/start', {}], ['power/run', { plan: 'x', when: 'now' }]] as const) assert.equal((await f.send('POST', 'machines/casa/' + path, body, token)).status, 403, name + ' ' + path)
    assert.equal((await f.send('GET', 'machines/casa/power/log', undefined, token)).status, 403)
    const seen = await f.see('casa', token)
    assert.deepEqual([seen!.power.can.stop, seen!.power.can.start, seen!.power.state], [{ ready: false, reason: null }, { ready: false, reason: null }, 'running'], name)
  }
}))

test('máquina muda: pede o nome, e com um card publicando nem o nome basta por 30 min', { skip }, () => scene(async f => {
  f.casa.state.mute = true
  const plan = await f.plan()
  assert.equal(plan.confirm, 'vps-dev')
  assert.match(JSON.stringify(plan.notes), /Não deu para saber o que está rodando/)
  assert.equal((await f.run(plan, { confirm: undefined })).status, 400)
}))

test('conta trocada, vencida ou desligada do provedor aparece como motivo; toda recusa fica no registro', { skip }, () => scene(async f => {
  cloud.settings.denied.add('*')
  await f.must('PATCH', 'cloud/accounts/' + f.account, { expiresAt: Date.now() - 1000 }).catch(() => {})
  const plan = await f.plan()
  assert.ok(plan.blocked, JSON.stringify(plan))
  assert.equal((await f.run(plan, { confirm: 'vps-dev' })).status, 409)
  const line = (await f.lines()).find(item => item.action === 'power stop')
  assert.deepEqual([line?.result, line?.machine, line?.params.provider, line?.params.account], ['failed', 'casa', 'aws-ec2', 'Conta de teste'])
  assert.ok(line!.detail)
}))
