import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { addUser } from '../access/world.ts'
import { skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { fakeCloud, secretsOf } from './fake.ts'
import { fastPower, fleet, relayIn, written, type Fleet } from './support.ts'

await startPostgres()
const cloud = await fakeCloud(), clock = fastPower(), restoreHome = relayIn()
cloud.use()
after(async () => { clock.restore(); restoreHome(); await cloud.close(); await stopCluster() })
const talk = (title: string, more: Data = {}) => ({ kind: 'session' as const, what: { text: 'Conversa “{{title}}”', params: { title } }, project: 'app', ...more })
const calls = (match = /(Stop|Start|Reboot)Instances?$|(POST .*\/(stop|start|restart|reboot)$)/) => cloud.sent(match)
async function scene(work: (f: Fleet) => Promise<void>, options: Parameters<typeof fleet>[1] = {}) {
  const f = await fleet(cloud, options)
  try { await work(f) } finally { cloud.settings.held = false; cloud.settings.denied.clear(); cloud.settings.reads = 1; await cloud.calm(); await f.close(); cloud.machines.length = 0 }
}

/** The database takes a while to write the first end of this kind, and refuses the second one. */
async function hinder(f: Fleet, state: 'done' | 'late') {
  const pg = (await import('pg')).default, client = new pg.Client({ connectionString: f.url })
  await client.connect()
  try {
    await client.query(`create sequence public.ends; create function public.hinder() returns trigger language plpgsql security definer as $$ begin
      case nextval('public.ends') when 1 then perform pg_sleep(0.6); when 2 then raise exception 'cheio'; else null; end case; return new; end $$;
      create trigger hinder before update on cloud.actions for each row when (new.state = '${state}' and old.state <> '${state}') execute function public.hinder()`)
  } finally { await client.end() }
}

test('parar e ligar: a máquina prepara, o provedor recebe um pedido de cada, e a linha termina certa', { skip }, () => scene(async f => {
  f.casa.work(talk('Migrar o cadastro'))
  const plan = await f.plan(), before = calls()
  assert.deepEqual([plan.via, plan.target.name, plan.target.region, plan.confirm, plan.blocked, plan.busy.map((item: Data) => item.what.params.title)], ['provider', 'dev-1', 'sa-east-1', 'vps-dev', undefined, ['Migrar o cadastro']])
  assert.match(JSON.stringify(plan.notes), /deixa de ser cobrada/)
  const answer = await f.run(plan)
  assert.equal(answer.status, 202)
  assert.equal(answer.body.power.flow.action, 'stop')
  const done = await f.ended()
  assert.deepEqual([done.action, done.state, done.by.kind, f.vm.state, calls() - before], ['stop', 'done', 'person', 'stopped', 1])
  // First quiet, and quiet for longer before the call.
  const prepared = f.casa.state.asked.filter(item => item.action === 'prepare-stop')
  assert.deepEqual([prepared[0].sent, prepared[0].who, prepared.some(item => item.sent === true)], [undefined, 'otg', true])
  const seen = await f.see('casa')
  assert.deepEqual([seen!.power.state, seen!.power.stoppedBy.kind, seen!.power.can.start.ready, seen!.power.can.stop.ready], ['stopped', 'person', true, false])

  assert.equal((await f.start()).status, 202)
  const up = await f.ended()
  assert.deepEqual([up.action, up.state, calls() - before], ['start', 'done', 2])
  await until(async () => (await f.see('casa'))!.state === 'online', 'a máquina voltar')
  assert.equal((await f.power()).power.state, 'running')
  assert.ok((await f.power()).link.startedAt > 0, 'a prova de que esta chave a liga')
  const lines = (await f.lines()).filter(line => /^power /.test(line.action)).map(line => [line.action, line.machine, line.target, line.params.provider, line.params.account, line.result])
  assert.deepEqual(lines, [['power stop', 'casa', 'dev-1', 'aws-ec2', 'Conta de teste', 'started'], ['power stop', 'casa', 'dev-1', 'aws-ec2', 'Conta de teste', 'ok'], ['power start', 'casa', 'dev-1', 'aws-ec2', 'Conta de teste', 'started'], ['power start', 'casa', 'dev-1', 'aws-ec2', 'Conta de teste', 'ok']])
  const everything = JSON.stringify([answer.body, await f.power(), await f.see('casa'), await f.lines(), f.told, f.kept]) + await written(f.url)
  for (const secret of secretsOf()) assert.ok(!everything.includes(secret))
}))

test('503, sem resposta e 429 depois do pedido de parar: um pedido só; já parada, nenhum', { skip }, async () => {
  for (const [name, fault, wanted] of [['503 sem obedecer', { status: 503, body: 'x' }, 'failed'], ['obedeceu e a resposta se perdeu', { status: 503, body: 'x', after: true as const }, 'done'], ['429', { status: 429, body: '{"message":"Too Many Requests"}' }, 'failed']] as const) {
    await scene(async f => {
      const plan = await f.plan(), before = calls()
      cloud.fail(/POST .*\/stop$/, fault, 5)
      assert.equal((await f.run(plan)).status, 202)
      const done = await f.ended()
      assert.deepEqual([done.state, calls() - before], [wanted, 1], name)
      if (wanted === 'failed') {
        await until(() => !f.casa.state.quiet, 'a máquina voltar ao normal: ' + name)
        assert.equal(f.vm.state, 'running')
        assert.equal((await f.power()).power.flow.step, 'refused')
      }
    }, { provider: 'hostinger' })
  }
  await scene(async f => {
    const plan = await f.plan(), before = calls()
    // Somebody turned it off at the provider between the two.
    f.vm.state = 'stopped'
    f.casa.cut()
    await until(async () => (await f.see('casa'))!.state === 'offline', 'a máquina sumir')
    const { status, body } = await f.run(plan)
    assert.deepEqual([status, body.error, calls() - before], [409, 'A máquina já está parada.', 0])
  }, { provider: 'hostinger' })
})

test('prévia vencida, usada, de outra pessoa ou de outra máquina não executa; sem o nome exato, também não', { skip }, () => scene(async f => {
  await addUser(f.directory!, 'admin', { name: 'Ana' })
  const ana = await f.enter('ana')
  await f.elevate(ana)
  f.casa.work(talk('x'))
  const plan = await f.plan(), before = calls()
  for (const [why, answer] of [['outra pessoa', await f.run(plan, {}, 'casa', ana)], ['outra máquina', await f.run(plan, {}, 'outro')], ['nenhuma', await f.run({ id: 'x' })]] as const) assert.deepEqual([answer.status, answer.body.expired], [409, true], why)
  for (const confirm of ['VPS-DEV', 'casa', '', undefined, 7]) assert.equal((await f.run(plan, { confirm })).status, 400, String(confirm))
  assert.equal((await f.run(plan, { when: 'quando der' })).status, 400)
  const other = await f.plan()
  assert.equal((await f.run(plan)).status, 202)
  assert.deepEqual([(await f.run(plan)).status, (await f.run(plan)).body.expired], [409, true])
  // Another plan, still good, finds the machine already stopping.
  assert.equal((await f.run(other)).status, 409)
  await f.ended()
  assert.equal(calls() - before, 1)
}))

test('trabalho novo entre a prévia e o clique devolve a prévia atualizada; sem trabalho nenhum não pede o nome', { skip }, () => scene(async f => {
  const plan = await f.plan(), before = calls()
  assert.equal(plan.confirm, undefined)
  f.casa.work(talk('Começou agora'))
  const { status, body } = await f.run(plan)
  assert.deepEqual([status, body.plan.busy.length, body.plan.confirm, calls() - before], [409, 1, 'vps-dev', 0])
  assert.equal((await f.run(body.plan)).status, 202)
  assert.equal((await f.ended()).state, 'done')
}))

test('publicando nunca é interrompido: a parada espera, e cancelar devolve a máquina ao normal', { skip }, () => scene(async f => {
  const publishing = { kind: 'publishing' as const, what: { text: 'Card #{{number}}, publicando', params: { number: 7 } }, project: 'app' }, before = calls()
  f.casa.work(publishing)
  const plan = await f.plan()
  assert.match(JSON.stringify(plan.notes), /espera ela terminar/)
  assert.equal((await f.run(plan)).status, 202)
  await until(async () => /publicação/.test((await f.power()).power.flow?.why?.text ?? ''), 'esperar a publicação')
  assert.equal(calls() - before, 0)
  // Turning on what was not turned off yet is to give up.
  assert.equal((await f.start()).status, 202)
  const { state, why } = await f.ended()
  assert.deepEqual([state, why.text], ['failed', 'Cancelada por {{name}}.'])
  await until(() => !f.casa.state.quiet, 'a máquina voltar ao normal')
  assert.deepEqual([(await f.power()).power.flow, calls() - before], [undefined, 0])

  assert.equal((await f.run(await f.plan())).status, 202)
  await until(async () => /publicação/.test((await f.power()).power.flow?.why?.text ?? ''), 'esperar de novo')
  f.casa.work()
  assert.deepEqual([(await f.ended()).state, calls() - before], ['done', 1])
}))

test('quem mexeu no painel há pouco não é trabalho: não entra na prévia, não pede o nome e não desfaz "Esperar terminarem"; a parada que ninguém pediu continua a esperar', { skip }, () => scene(async f => {
  const person = { kind: 'person' as const, what: { text: 'Alguém usou o painel há pouco' }, project: null, owner: null }
  f.casa.work(person)
  const { busy, confirm } = await f.plan()
  assert.deepEqual([busy, confirm], [[], undefined])
  // Whoever asked for the stop answers the question of the conversation it waits for.
  f.casa.work(talk('A primeira'))
  const before = calls()
  assert.equal((await f.run(await f.plan(), { when: 'idle' })).status, 202)
  await clock.pass(60_000)
  f.casa.work(talk('A primeira'), person)
  await clock.pass(60_000)
  f.casa.work(person)
  const { state, why } = await f.ended()
  assert.deepEqual([state, why, calls() - before], ['done', undefined, 1])
  await f.start(); await f.ended()
  await until(async () => (await f.see('casa'))?.state === 'online', 'a máquina voltar')
  f.casa.work(person)
  const asked = await f.context.services.cloud!.stop('casa', { kind: 'idle' })
  assert.match('refused' in asked ? asked.refused.text : '', /voltou a trabalhar/)
}))

test('esperar terminarem: para quando acaba; com coisa nova, com outra pessoa ou sem o acesso de quem pediu, não para e avisa', { skip }, async () => {
  const wait = async (f: Fleet, token?: string) => { f.casa.work(talk('A primeira')); const plan = await f.plan('stop', 'casa', token), answer = await f.run(plan, { when: 'idle' }, 'casa', token); assert.equal(answer.status, 202); assert.equal(answer.body.power.flow.step, 'preparing'); assert.match(answer.body.power.flow.why.text, /Esperando terminar/); return calls() }
  await scene(async f => {
    const before = await wait(f)
    await clock.pass(20 * 60_000)
    assert.deepEqual([calls() - before, f.casa.state.quiet], [0, undefined], 'enquanto trabalha, nada muda na máquina')
    f.casa.work()
    assert.deepEqual([(await f.ended()).state, calls() - before], ['done', 1])
  })
  await scene(async f => {
    const before = await wait(f)
    f.casa.work(talk('A primeira'), talk('De outra pessoa', { owner: 'u-9' }))
    await clock.pass(60_000)
    f.casa.work(talk('De outra pessoa', { owner: 'u-9' }))
    const { state, why } = await f.ended()
    assert.deepEqual([state, calls() - before, f.vm.state], ['failed', 0, 'running'])
    assert.match(why.text, /trabalho novo/)
    assert.ok(f.told.some(notice => /não parou/.test(notice.title)))
  })
  await scene(async f => {
    const id = await addUser(f.directory!, 'dev', { name: 'Davi', grants: [{ machine: 'casa', extras: ['machines.power'] }] }), dev = await f.enter('davi')
    await f.elevate(dev)
    const before = await wait(f, dev)
    await f.directory!.change(query => query('update access.grants set extras = \'{}\' where tenant_id = $1 and user_id = $2', [id]))
    f.casa.work()
    const { state, why } = await f.ended()
    assert.deepEqual([state, calls() - before], ['failed', 0])
    assert.match(why.text, /não pode mais/)
  })
  await scene(async f => {
    const before = await wait(f)
    const { state, why } = await f.ended()
    assert.deepEqual([state, calls() - before], ['failed', 0])
    assert.match(why.text, /4 h/)
  })
})

test('o provedor demora: enquanto isso a máquina fica quieta; passados 10 min fica sem confirmação, que não impede ligar', { skip }, () => scene(async f => {
  await hinder(f, 'late')
  const before = calls()
  cloud.settings.held = true
  // The machine takes its time to go off: the host goes on calling.
  f.vm.power = undefined
  assert.equal((await f.run(await f.plan())).status, 202)
  await f.flow('machine')
  await clock.pass(6 * 60_000)
  const renewed = f.casa.state.asked.filter(item => item.action === 'prepare-stop' && item.sent).length
  assert.ok(renewed >= 5, 'renovado ' + renewed + ' vezes')
  assert.equal(f.casa.state.quiet?.sent, true)
  const late = await f.flow('late')
  assert.equal(late.flow.why.text, 'O provedor ainda não confirmou.')
  assert.equal(late.can.start.ready, true)
  assert.equal(calls() - before, 1)
  // It asks to be turned on, and that waits for it to finish stopping.
  assert.equal((await f.start()).status, 202)
  await until(async () => /terminar de parar/.test((await f.power()).power.flow?.why?.text ?? ''), 'esperar parar')
  f.casa.cut()
  f.vm.power = { on: () => f.casa.on(), off: () => f.casa.off() }
  cloud.settings.held = false
  const up = await f.ended()
  assert.deepEqual([up.action, up.state, calls() - before], ['start', 'done', 2])
}))

test('ligar enquanto ainda está parando fica guardado e sai quando ela para', { skip }, () => scene(async f => {
  const before = calls()
  cloud.settings.held = true
  await f.run(await f.plan())
  await f.flow('machine')
  assert.equal((await f.start()).status, 202)
  assert.equal(calls() - before, 1)
  cloud.settings.held = false
  await until(async () => { const [last] = (await f.power()).actions; return last.action === 'start' && last.state === 'done' }, 'ligar de novo', 40_000)
  assert.equal(calls() - before, 2)
}))

test('ligada sem o OTG em 5 min diz isso e deixa o log à mão; quando ele chama, termina', { skip }, () => scene(async f => {
  await f.run(await f.plan())
  await f.ended()
  let slow = true
  f.vm.power = { on: async () => { if (!slow) await f.casa.on() }, off: () => f.casa.off() }
  assert.equal((await f.start()).status, 202)
  const late = await f.flow('late')
  assert.deepEqual([late.state, late.flow.why.text, late.can.log.ready], ['running', 'A máquina ligou, mas o OTG não respondeu. Veja o log do provedor.', true])
  const log = await f.must('GET', 'machines/casa/power/log')
  assert.match(log.console.text, /Linux version/)
  assert.deepEqual(log.events.slice(0, 2).map((event: Data) => [event.action, event.result]), [['start', 'unknown'], ['stop', 'ok']])
  slow = false
  await f.casa.on()
  assert.equal((await until(async () => { const [last] = (await f.power()).actions; return last.state === 'done' && last }, 'o OTG chamar') as Data).action, 'start')
}))

test('ligar no instante em que a parada termina: o fim que o banco ainda não guardou, ou não conseguiu guardar, não vira "outra ação em curso"', { skip }, () => scene(async f => {
  await hinder(f, 'done')
  const before = calls()
  await f.run(await f.plan())
  await f.ended()
  assert.equal((await f.start()).status, 202, 'o banco ainda está guardando')
  assert.deepEqual([(await f.ended()).action, calls() - before], ['start', 2])
  await until(async () => (await f.see('casa'))!.state === 'online', 'a máquina voltar')
  assert.equal((await f.run(await f.plan())).status, 202, 'o banco não guardou')
  assert.deepEqual([(await f.ended()).action, calls() - before], ['stop', 3])
}))

test('IP novo depois de ligar: o vínculo acompanha e a pessoa é avisada; sem vaga, diz isso', { skip }, () => scene(async f => {
  const [old] = f.vm.ips
  assert.match(JSON.stringify((await f.plan()).notes), /vai mudar/)
  await f.run(await f.plan())
  await f.ended()
  cloud.fail(/StartInstances$/, { status: 500, body: '<Response><Errors><Error><Code>InsufficientInstanceCapacity</Code><Message>x</Message></Error></Errors></Response>' }, 1)
  const before = calls()
  await f.start()
  const refused = await f.ended()
  assert.deepEqual([refused.state, calls() - before], ['failed', 1])
  assert.match(refused.why.text, /sem vaga/)
  await f.start()
  assert.equal((await f.ended()).state, 'done')
  const { link } = await f.power()
  assert.ok(link.ip && link.ip !== old && f.vm.ips.includes(link.ip))
  assert.ok(f.told.some(notice => notice.title === 'O IP de vps-dev mudou' && notice.body.includes(link.ip)))
}, { machine: { fixedIp: false } }))
