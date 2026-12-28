import assert from 'node:assert/strict'
import { after, describe, test } from 'node:test'
import { digest, type Data } from '../../src/common.ts'
import { ruleTiming } from '../../src/power/cycle.ts'
import { POWER_BLOCKS } from '../../shared/power.ts'
import { addUser } from '../access/world.ts'
import { fakeCloud } from '../cloud/fake.ts'
import { fastPower, puppet, relayIn } from '../cloud/support.ts'
import { skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { MIN, ruleTime, smart, type Smart } from './world.ts'

await startPostgres()
const cloud = await fakeCloud(), clock = fastPower(), time = ruleTime(), home = relayIn()
cloud.use()
after(async () => { time.restore(); clock.restore(); home(); await cloud.close(); await stopCluster() })
async function scene(work: (f: Smart) => Promise<void>, options: Parameters<typeof smart>[2] = {}) {
  const f = await smart(cloud, time, options)
  try { await work(f) } finally { cloud.settings.held = false; cloud.settings.denied.clear(); await cloud.calm(); await f.close(); cloud.machines.length = 0; ruleTiming.bootMs = 60_000 }
}
const stops = () => cloud.sent(/StopInstances$/), DAY = 24 * 60 * MIN
const site = (address: string) => ({ kind: 'site' as const, what: { text: '{{name}}, em {{address}}', params: { name: 'loja', address } }, project: 'app', holds: false as const })
const night = [{ days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '24:00' }]

describe('bloqueios fixos: nenhum deixa contar, e cada um diz o motivo e como liberar', { skip }, () => {
  const proved = new Set<string>()
  /** Blocked for as long as it takes, and free when it ends. */
  async function held(f: Smart, block: string, why: RegExp, fix: RegExp) {
    const before = stops(), idle = await f.phase('blocked')
    assert.deepEqual([idle.block, why.test(idle.why.text), fix.test(idle.fix.text)], [block, true, true], JSON.stringify(idle))
    time.state.passed += 300 * MIN; await f.seen()
    assert.deepEqual([(await f.cycle())!.idle_since, stops() - before, (await f.idle())!.phase], [null, 0, 'blocked'])
    proved.add(block)
  }
  test('sem ligação comprovada com a chave de agora, chave que vence, trava remote.ops, celular e outro OTG ocupado', () => scene(async f => {
    await f.stops()
    await held(f, 'unproved', /não ligou esta máquina com a chave de agora/, /Pare e ligue/)
    await f.run(await f.plan()); await until(() => f.vm.state === 'stopped', 'parar', 30_000); await f.ended(); await f.start(); await f.ended()
    await f.phase('idle')

    await f.must('PATCH', 'cloud/accounts/' + f.account, { expiresAt: Date.now() + 5 * DAY })
    await held(f, 'expiring', /vence em menos de 7 dias/, /Troque a chave/)
    await f.must('PATCH', 'cloud/accounts/' + f.account, { expiresAt: Date.now() + 30 * DAY })
    await f.phase('idle')

    f.casa.state.locked = true
    await held(f, 'locked', /remote\.ops/, /Abra remote\.ops/)
    f.casa.state.locked = false
    await f.phase('idle')

    const { profile } = f.context
    f.context.profile = id => { const known = profile(id); return known?.info ? { ...known, info: { ...known.info, role: 'phone' } } : known }
    await held(f, 'phone', /celular/, /provedor de nuvem/)
    f.context.profile = profile
    await f.phase('idle')

    const second = puppet(f, 'segundo', { name: 'vps-dev-2' })
    f.others.push(second)
    // Without a role chosen it would be of production, and the rule would go back to never.
    await f.must('PATCH', 'machines/segundo', { role: 'dev' })
    second.state.boot = f.casa.state.boot
    second.work({ kind: 'session', what: { text: 'x' }, project: 'app' })
    await second.on()
    await until(() => f.context.services.cloud!.same('casa').length === 2, 'os dois OTGs serem da mesma máquina')
    await held(f, 'other', /Outro OTG desta mesma máquina/, /Espere/)
    // The rule is of the machine, and not of the OTG where somebody made it.
    assert.equal((await f.idle('segundo'))!.block, 'other')
    second.work()
    await f.phase('idle')
    ruleTiming.bootMs = 0
    // Connected, and its first call left before it looked at what runs: that is not a machine that does not answer.
    const { told } = f.context
    f.context.told = id => { const { work: _, workAt: __, ...seen } = told(id) ?? {}; return id === 'segundo' ? seen as ReturnType<typeof told> : told(id) }
    await held(f, 'silent', /Ainda não se sabe/, /Espere um instante/)
    f.context.told = told
    await f.phase('idle')
    second.cut()
    await held(f, 'silent', /não responde/, /Confira o OTG/)
  }, { proved: false, hosts: { casa: digest('pc-casa'), outro: digest('pc-outro'), segundo: digest('pc-segundo') } }))

  test('máquina do painel, sem provedor, chave que não liga e OTG antigo', async () => {
    await scene(async f => {
      assert.equal((await f.rule({ mode: 'idle', zone: 'UTC' })).status, 200)
      await held(f, 'panel', /painel/, /Provedor/)
      await f.must('POST', 'machines/casa/cloud', { action: 'relay', here: true, confirm: 'vps-dev' })
      await held(f, 'panel', /painel/, /nunca param/)
    }, { relay: false, proved: false })
    await scene(async f => {
      await f.must('PATCH', 'machines/casa', { role: 'dev' })
      assert.equal((await f.rule({ mode: 'idle', zone: 'UTC' })).status, 200)
      await held(f, 'provider', /Sem o provedor/, /Conecte a conta/)
    }, { link: false, proved: false })
    await scene(async f => {
      await f.stops()
      await f.phase('idle')
      f.casa.cut()
      const legacy = puppet(f, 'casa', { name: 'vps-dev', old: true })
      f.others.push(legacy)
      await legacy.on()
      await held(f, 'old', /antigo/, /Atualize/)
      legacy.cut()
    })
    await scene(async f => {
      await f.stops()
      await f.phase('idle')
      // The provider now says that this name is of another machine: the same check of the button.
      const { cloud: service } = f.context.services, { view } = service!
      service!.view = (id, who) => { const seen = view(id, who); return seen && id === 'casa' && !seen.flow ? { ...seen, can: { ...seen.can, stop: { ready: false, reason: 'A chave desta conta não pode parar máquinas.' } } } : seen }
      await held(f, 'key', /não pode parar máquinas/, /Provedor/)
      service!.view = view
    })
  })

  test('IP que muda: um nome fora do caderno bloqueia; no caderno, ou com IP fixo, não', () => scene(async f => {
    await f.stops()
    await f.phase('idle')
    const { names } = f.context.services, plain = names!.records
    f.casa.work(site('loja.exemplo.com'))
    // A public site makes it a machine of production, unless somebody who saw it says otherwise.
    await until(async () => (await f.power()).production, 'virar produção')
    await f.must('POST', 'machines/casa/cloud', { action: 'link', account: f.account, ref: f.ref, uid: f.vm.id, role: 'dev', confirm: 'vps-dev' })
    await until(async () => !(await f.power()).production, 'deixar de ser produção')
    await f.stops()
    const unproved = (await until(async () => { const idle = await f.idle(); return idle?.phase === 'blocked' && idle }, 'bloquear')) as Data
    if (unproved.block === 'unproved') assert.fail('o mesmo vínculo não perde a prova')
    await held(f, 'address', /IP dela pode mudar/, /Fixe o IP/)
    assert.equal((await f.idle())!.why.params.name, 'loja.exemplo.com')
    // Of another project: who does not reach the site reads the reason without its name.
    await addUser(f.directory!, 'dev', { name: 'Davi', grants: [{ projects: [{ id: 'blog', path: '/srv/blog' }] }] })
    const seen = (await f.idle('casa', await f.enter('davi')))!
    assert.deepEqual([seen.block, seen.why.text], ['address', 'O IP dela pode mudar ao ligar, e um site dela não está no caderno de nomes do OTG.'])
    assert.ok(!JSON.stringify(seen).includes('loja'))
    names!.records = async () => [{ id: '1', zone: 'exemplo.com', name: 'loja', type: 'A', value: '203.0.113.10', owned: true, machine: 'casa' }]
    await f.phase('idle')
    names!.records = async () => [{ id: '1', zone: 'exemplo.com', name: '*', type: 'A', value: '203.0.113.10', owned: true, machine: 'casa' }]
    await f.phase('idle')
    names!.records = async () => [{ id: '1', zone: 'exemplo.com', name: 'outra', type: 'A', value: '203.0.113.10', owned: true, machine: 'casa' }]
    await f.phase('blocked')
    names!.records = plain
  }, { machine: { fixedIp: false } }))
  test('todos os bloqueios da lista foram vistos', () => { assert.deepEqual([...proved].sort(), [...POWER_BLOCKS].sort()) })
})

describe('quem muda a regra, e o cuidado com produção', { skip }, () => {
  test('produção não sai de nunca parar sem senha de agora, nome digitado e horário, nem por rota chamada à mão', () => scene(async f => {
    const wanted = { mode: 'idle', zone: 'UTC', hours: night, observe: false }, never = async () => assert.equal((await f.power()).rule, null)
    assert.equal((await f.power()).production, true)
    const late = await f.login()
    const cold = await f.rule({ ...wanted, confirm: 'vps-dev' }, 'casa', late)
    assert.deepEqual([cold.status, cold.body.elevate, cold.body.fresh], [403, true, true]); await never()
    f.casa.work(site('loja.exemplo.com'))
    await until(() => f.context.told('casa')?.work?.busy.length, 'o site aparecer')
    const asks = await f.rule(wanted)
    assert.deepEqual([asks.status, asks.body.confirm, asks.body.down], [409, 'vps-dev', ['loja.exemplo.com']]); await never()
    assert.equal((await f.rule({ ...wanted, confirm: 'vps' })).status, 400); await never()
    assert.equal((await f.rule({ mode: 'idle', zone: 'UTC', confirm: 'vps-dev' })).status, 400); await never()
    assert.equal((await f.rule({ ...wanted, warnMin: 10, confirm: 'vps-dev' })).status, 400); await never()
    const { status, body } = await f.rule({ ...wanted, confirm: 'vps-dev' })
    assert.equal(status, 200, JSON.stringify(body))
    assert.deepEqual([body.rule.mode, body.rule.warnMin, body.rule.afterMin, Boolean(body.rule.observing), 'production' in body.rule], ['idle', 30, 60, true, false])
    // To begin to stop asks for the name again.
    assert.equal((await f.rule({ observe: false })).status, 409)
    assert.equal((await f.rule({ observe: false, confirm: 'vps-dev' })).body.rule.observing, undefined)
    // To be more careful asks for nothing else.
    assert.equal((await f.rule({ mode: 'never' })).body.rule.mode, 'never')
  }, { role: null, proved: false }))

  test('dev que vira produção volta sozinha para nunca parar, e quem administra fica sabendo', () => scene(async f => {
    await f.stops()
    await f.phase('idle')
    f.casa.work(site('loja.exemplo.com'))
    await until(async () => (await f.power()).rule.mode === 'never', 'a regra voltar')
    await f.phase('off')
    assert.equal((await f.power()).production, true)
    assert.ok(f.told.some(({ title }) => title === 'vps-dev não para mais sozinha'))
    assert.ok((await f.lines()).some(line => line.action === 'power rule' && line.user_id === null))
    const before = stops(); time.state.passed += 500 * MIN; await f.seen()
    assert.equal(stops() - before, 0)
  }))

  test('regra só de quem administra; adiar é de quem trabalha nela; soltar o de outro, só quem administra', () => scene(async f => {
    await f.stops()
    await addUser(f.directory!, 'dev', { name: 'Davi', grants: [{ projects: [{ id: 'app', path: '/srv/app' }] }] })
    await addUser(f.directory!, 'dev', { name: 'Bia', grants: [{ projects: [{ id: 'app', path: '/srv/app' }] }] })
    const davi = await f.enter('davi'), bia = await f.enter('bia')
    await f.elevate(davi)
    assert.equal((await f.rule({ mode: 'never' }, 'casa', davi)).status, 403)
    assert.equal((await f.hold({ action: 'today' }, 'expirou')).status, 401)
    const now = () => Date.now() + time.state.passed
    assert.equal((await f.hold({ action: 'hold', until: null }, davi)).status, 403)
    assert.equal((await f.hold({ action: 'hold', until: now() + 25 * 60 * MIN }, davi)).status, 400)
    const made = await f.hold({ action: 'hold', until: now() + 60 * MIN, note: 'demonstração para o cliente' }, davi)
    assert.equal(made.status, 200, JSON.stringify(made.body))
    const [mine] = made.body.holds
    assert.deepEqual([mine.kind, mine.by.name, mine.can, mine.note], ['hold', 'Davi', true, 'demonstração para o cliente'])
    // Each one sees that somebody holds it. Who, and why, only whoever could let go of it.
    const [other] = (await f.must('GET', 'machines/casa/power', undefined, bia)).holds
    assert.deepEqual([other.by, other.can, other.note], [null, false, undefined])
    assert.equal((await f.hold({ action: 'cancel', id: mine.id }, bia)).status, 403)
    assert.equal((await f.hold({ action: 'cancel', id: '0d2f7c1e-0000-4222-8333-000000000000' }, bia)).status, 404)
    assert.equal((await f.hold({ action: 'cancel', id: mine.id })).status, 200)
    // The same button twice is one request.
    await f.hold({ action: 'hold', until: now() + 60 * MIN }, davi); await f.hold({ action: 'hold', until: now() + 61 * MIN }, davi)
    assert.equal((await f.power()).holds.length, 1)
    await f.phase('busy')
    time.state.passed += 62 * MIN
    await f.phase('idle')
    // Until midnight there, and not for 24 hours.
    const today = (await f.hold({ action: 'today' }, davi)).body.holds[0]
    assert.equal(new Date(today.until).toISOString().slice(11), '00:00:00.000Z')
    assert.ok(today.until - now() <= DAY)
    // One of the terminal lives in the machine.
    await f.hold({ action: 'cancel', id: today.id }, davi)
    f.casa.work({ kind: 'hold', what: { text: 'Mantida ligada pelo terminal' }, id: 'terminal-1' })
    await f.phase('busy')
    assert.equal((await f.hold({ action: 'cancel', id: 'terminal-1' }, davi)).status, 403)
    f.casa.state.quiet = { id: 'terminal-1', sent: false }
    assert.equal((await f.hold({ action: 'cancel', id: 'terminal-1' })).status, 200)
    assert.ok(f.casa.state.asked.some(item => item.action === 'cancel-stop' && item.id === 'terminal-1' && item.who !== 'otg'))
  }))

  test('quem pediu "Manter ligada" vê o próprio pedido e o cancela, e o dos outros continua sem nome', () => scene(async f => {
    for (const name of ['Davi', 'Eva']) await addUser(f.directory!, 'dev', { name, grants: [{ projects: [{ id: 'app', path: '/srv/app' }] }] })
    await f.stops()
    const davi = await f.enter('davi'), eva = await f.enter('eva')
    assert.equal((await f.hold({ action: 'hold', until: Date.now() + time.state.passed + 60 * MIN, note: 'demonstração' }, davi)).status, 200)
    const held = async (token?: string) => (await f.power('casa', token)).busy.find(({ kind }: Data) => kind === 'hold') as Data, mine = await until(() => held(davi), 'segurar') as Data
    const texts = async (token?: string) => JSON.stringify((await f.see('casa', token))!.power.holding)
    assert.deepEqual([mine.what.params.note, mine.id], ['demonstração', (await f.power('casa', davi)).holds[0].id])
    assert.match(await texts(davi), /demonstração/)
    assert.match(await texts(), /demonstração/)
    assert.deepEqual([(await held(eva)).what.text, (await held(eva)).id, /Davi|demonstração/.test(await texts(eva))], ['Outros', undefined, false])
    assert.equal((await f.hold({ action: 'cancel', id: mine.id }, davi)).status, 200)
    await f.phase('idle')
  }))

  test('"Ligada por" de quem tem um projeto não mostra nome de fora, e o administrador vê tudo menos a conversa de um só', () => scene(async f => {
    await addUser(f.directory!, 'dev', { name: 'Davi', grants: [{ projects: [{ id: 'app', path: '/srv/app' }] }] })
    const davi = await f.enter('davi')
    const { profile } = f.context
    f.casa.work({ kind: 'session', what: { text: 'Conversa “{{title}}”', params: { title: 'Do meu projeto' } }, project: 'app' }, { kind: 'session', what: { text: 'Conversa “{{title}}”', params: { title: 'SEGREDO-DE-OUTRO' } }, project: 'loja' }, { kind: 'session', what: { text: 'Conversa geral “{{title}}”', params: { title: 'SEGREDO-GERAL' } }, project: 'geral', owner: 'outra-pessoa' })
    f.board.cards = [{ id: 'c1', title: 'Card do app', project: '/srv/app', stage: 'queued', claimable: true }, { id: 'c2', title: 'SEGREDO-CARD', project: '/srv/loja', stage: 'queued', claimable: true }]
    f.context.profile = id => ({ projects: [{ id: 'app', path: '/srv/app' }, { id: 'loja', path: '/srv/loja' }], ...(profile(id)?.info ? { info: profile(id)!.info! } : {}) })
    // The cards come from the relay, and the conversations from the machine: each at its time.
    await until(async () => { const text = JSON.stringify((await f.see('casa'))!.power.holding ?? ''); return text.includes('SEGREDO-CARD') && text.includes('SEGREDO-DE-OUTRO') }, 'aparecer')
    const seen = JSON.stringify([(await f.see('casa', davi))!.power, await f.must('GET', 'machines/casa/power', undefined, davi)])
    assert.ok(seen.includes('Do meu projeto') && seen.includes('Outros'), seen)
    assert.ok(!seen.includes('SEGREDO'), seen)
    const all = JSON.stringify([(await f.see('casa'))!.power, await f.power()])
    assert.ok(all.includes('SEGREDO-DE-OUTRO') && !all.includes('SEGREDO-GERAL'))
  }, { proved: false }))
})
