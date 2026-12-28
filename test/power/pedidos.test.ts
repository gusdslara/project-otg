import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, describe, test } from 'node:test'
import type { Data, Reply } from '../../src/common.ts'
import { ruleTiming } from '../../src/power/cycle.ts'
import { addUser } from '../access/world.ts'
import { fakeCloud } from '../cloud/fake.ts'
import { fastPower, puppet, relayIn, written } from '../cloud/support.ts'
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
const starts = () => cloud.sent(/StartInstances$/), stops = () => cloud.sent(/StopInstances$/)
const begin = (text = 'Corrigir o rodapé do TEXTO-SECRETO', id: string = randomUUID()) => ({ route: 'POST start', body: { project: 'app', agent: 'claude', text }, id })
const write = (session: string, text: string, id: string = randomUUID()) => ({ route: 'POST message', body: { session, text }, id })

/** What the machine does with what it gets, with the memory of the real one: the same id never does the work twice. */
function machine(f: Smart) {
  const plain = f.context.ask, seen = new Map<string, Reply | undefined>(), state = { work: [] as Data[], next: [] as ('fall' | 'mute' | 'stopping' | 'refuse')[], asked: 0 }
  f.context.ask = async (id, who, call, extras) => {
    if (id !== 'casa' || !['/v1/start', '/v1/message'].includes(call.path)) return plain(id, who, call, extras)
    state.asked++
    const key = who.credential + call.requestId, how = state.next.shift()
    if (seen.has(key)) return seen.get(key) ?? { status: 409, body: { error: 'Resultado anterior incerto. Atualize a sessão.' } }
    if (how === 'stopping') return { status: 409, body: { error: 'Esta máquina está parando. Mande de novo quando ela voltar.' } }
    if (how === 'refuse') return { status: 400, body: { error: 'Projeto não cadastrado.' } }
    // It wrote that it began, and died before the answer.
    if (how === 'fall') { seen.set(key, undefined); return { status: 504, body: { error: 'A máquina não confirmou a operação.' } } }
    state.work.push({ path: call.path, who: who.id, ...call.body })
    const answer = { status: 200, body: { session: call.path === '/v1/start' ? 's-' + state.work.length : call.body!.session } }
    seen.set(key, answer)
    if (how === 'mute') return { status: 504, body: { error: 'A máquina não confirmou a operação.' } }
    return answer
  }
  return state
}
async function off(f: Smart) { await f.run(await f.plan()); await until(() => f.vm.state === 'stopped', 'parar', 30_000); await f.ended() }
const settled = (f: Smart, id: string, token?: string) => until(async () => { const job = (await f.jobs(token)).find(item => item.id === id); return job && !['waiting', 'starting', 'delivering'].includes(job.state) && job }, 'o pedido terminar', 20_000) as Promise<Data>

/** One whole look at the line after now: another request that expires is only seen in it. */
async function turned(f: Smart) { const { id } = (await f.wake({ start: false, untilMs: MIN, call: write('s-0', 'vence') })).body.job; time.state.passed += 2 * MIN; await settled(f, id) }

describe('pedidos guardados', { skip }, () => {
  test('ligar e começar: guarda cifrado, liga uma vez, entrega uma vez, e a mesma chave devolve o mesmo pedido', () => scene(async f => {
    await off(f)
    const host = machine(f), before = starts(), call = begin(), { status, body: { job } } = await f.wake({ start: true, call })
    assert.deepEqual([status, job.kind, job.title, job.state, job.expiresAt - job.at], [201, 'session', 'Corrigir o rodapé do TEXTO-SECRETO', 'starting', 30 * MIN])
    assert.ok(!(await written(f.url)).includes('TEXTO-SECRETO'), 'o texto não aparece no banco')
    const again = await f.wake({ start: true, call })
    assert.equal(again.body.job.id, job.id)
    const done = await settled(f, job.id)
    assert.deepEqual([done.state, done.session, done.call, starts() - before], ['done', 's-1', undefined, 1])
    assert.deepEqual(host.work.map(({ path, text }) => [path, text]), [['/v1/start', 'Corrigir o rodapé do TEXTO-SECRETO']])
    assert.equal((await f.power()).actions[0].by.kind, 'wake')
    await f.wake({ start: true, call })
    // Another one after it goes through, and the first does not go again.
    await settled(f, (await f.wake({ start: false, call: begin('outra') })).body.job.id)
    assert.deepEqual(host.work.map(({ text }) => text), ['Corrigir o rodapé do TEXTO-SECRETO', 'outra'])
    // What was delivered lives in the machine: here the text is gone.
    assert.equal((await f.jobs()).filter(({ call }) => call).length, 0)
  }))

  test('sem machines.power, ou sem a senha da última hora, ninguém liga chamando a rota à mão', () => scene(async f => {
    await off(f)
    await addUser(f.directory!, 'dev', { name: 'Davi', grants: [{ projects: [{ id: 'app', path: '/srv/app' }] }] })
    const davi = await f.enter('davi'), before = starts(), host = machine(f)
    await f.elevate(davi)
    assert.equal((await f.wake({ start: true, call: begin() }, davi)).status, 403)
    const cold = await f.login(), late = await f.wake({ start: true, call: begin() }, cold)
    assert.deepEqual([late.status, late.body.elevate], [403, true])
    for (const [route, body] of [['POST ops', { action: 'plan' }], ['POST machine', {}], ['POST terminal', {}], ['POST files', {}], ['POST decision', {}]] as const) { const answer = await f.wake({ start: false, call: { route, body, id: randomUUID() } }, davi); assert.deepEqual([answer.status, /Só uma conversa nova/.test(answer.body.error)], [400, true], route) }
    for (const bad of [{}, { start: 'sim', call: begin() }, { start: false }, { start: false, call: { ...begin(), id: 'x' } }, { start: false, call: begin(), untilMs: 13 * 60 * MIN }, { start: false, call: { ...begin(), body: 'texto' } }]) assert.equal((await f.wake(bad, davi)).status, 400, JSON.stringify(bad))
    // It is only kept, and whoever may turn it on is told.
    const asked = await f.wake({ start: false, ask: true, call: begin('Pedido do Davi') }, davi)
    assert.equal(asked.status, 201, JSON.stringify(asked.body))
    const notice = f.told.find(({ tag }) => tag === 'power-ask:casa')!
    assert.deepEqual([notice.title, f.gets(notice)], ['Davi pede para ligar vps-dev', ['Administrador']])
    assert.ok(!JSON.stringify(notice).includes('Pedido do Davi'))
    await f.db.query('select 1')
    assert.equal(starts() - before, 0)
    // Nobody reads the request of another person, not even who administrates.
    assert.deepEqual([(await f.jobs()).length, (await f.jobs(davi)).length], [0, 1])
    await f.start()
    const done = await settled(f, asked.body.job.id, davi)
    assert.deepEqual([done.state, host.work.length, starts() - before], ['done', 1, 1])
  }))

  test('entrega com queda no meio: sem resposta vai de novo com o mesmo id; o que pode ter chegado não é repetido', () => scene(async f => {
    const { wakeTiming } = await import('../../src/power/wake.ts'), host = machine(f)
    f.casa.cut()
    await until(async () => (await f.see('casa'))!.state === 'offline', 'sair do ar', 20_000)
    host.next.push('stopping', 'mute')
    const one = (await f.wake({ start: false, untilMs: 60 * MIN, call: write('s-9', 'primeira') })).body.job
    // The relay falls with it kept.
    await f.fall().catch(() => {})
    const again = machine(f)
    again.next.push('stopping', 'mute')
    await f.casa.on()
    await until(() => again.asked >= 2, 'entregar', 20_000)
    time.state.passed += wakeTiming.againMs + 1000
    const done = await settled(f, one.id)
    assert.deepEqual([done.state, again.work.map(({ text }) => text)], ['done', ['primeira']])
    again.next.push('fall')
    const two = (await f.wake({ start: false, call: write('s-9', 'segunda') })).body.job
    await until(() => again.asked >= 4, 'entregar a segunda', 20_000)
    time.state.passed += wakeTiming.againMs + 1000
    const maybe = await settled(f, two.id)
    assert.deepEqual([maybe.state, again.work.length, maybe.call.body.text], ['maybe', 1, 'segunda'])
    assert.match(maybe.why.text, /Confira a conversa/)
    again.next.push('refuse')
    const three = await settled(f, (await f.wake({ start: false, call: begin('terceira') })).body.job.id)
    assert.deepEqual([three.state, three.why.text, three.call.body.text], ['failed', 'Projeto não cadastrado.', 'terceira'])
  }))

  test('vencido, sem acesso ou cancelado: não chega, e o texto volta com o motivo', () => scene(async f => {
    const host = machine(f), user = await addUser(f.directory!, 'dev', { name: 'Davi', grants: [{ projects: [{ id: 'app', path: '/srv/app' }] }] }), davi = await f.enter('davi')
    f.casa.cut()
    await until(async () => (await f.see('casa'))!.state === 'offline', 'sair do ar', 20_000)
    const late = (await f.wake({ start: false, untilMs: 60 * MIN, call: begin('vai vencer') }, davi)).body.job
    time.state.passed += 61 * MIN
    const expired = await settled(f, late.id, davi)
    assert.deepEqual([expired.state, expired.call.body.text], ['expired', 'vai vencer'])
    assert.ok(f.told.some(({ tag, to }) => tag === 'power-wake:' + late.id && JSON.stringify(to).includes(user)))
    const given = (await f.wake({ start: false, call: begin('cancelado') }, davi)).body.job
    assert.equal((await f.send('DELETE', 'machines/casa/wake/' + given.id, undefined, davi)).status, 200)
    assert.equal((await settled(f, given.id, davi)).state, 'cancelled')
    const lost = (await f.wake({ start: false, call: begin('perdeu o acesso') }, davi)).body.job
    await f.directory!.change(query => query('delete from access.grants where tenant_id = $1 and user_id = $2', [user]))
    await f.casa.on()
    await until(async () => (await f.row('select state from power.wake_jobs where id = $1', [lost.id]))[0]!.state === 'failed', 'recusar', 20_000)
    assert.equal(host.work.length, 0)
  }))

  test('pedido com a máquina ainda parando espera ela parar, e então liga; se ligar falha, o texto volta', () => scene(async f => {
    const host = machine(f), before = starts()
    cloud.settings.held = true
    await f.run(await f.plan())
    await until(async () => (await f.power()).power.flow?.step === 'machine' || (await f.power()).power.flow?.step === 'asked', 'o provedor receber')
    const { body: { job } } = await f.wake({ start: true, call: begin('no meio da parada') })
    assert.equal(starts() - before, 0)
    cloud.settings.held = false
    const done = await settled(f, job.id)
    assert.deepEqual([done.state, starts() - before, host.work.length], ['done', 1, 1])
    await off(f)
    cloud.fail(/StartInstances$/, { status: 403, body: '<Response><Errors><Error><Code>UnauthorizedOperation</Code><Message>x</Message></Error></Errors></Response>' }, 1)
    const failed = await settled(f, (await f.wake({ start: true, call: begin('sem permissão') })).body.job.id)
    assert.deepEqual([failed.state, failed.call.body.text, failed.why.text.length > 5], ['failed', 'sem permissão', true])
  }))

  test('quem perde a permissão no meio da parada não liga a máquina no fim dela, com pedido guardado ou pelo botão', () => scene(async f => {
    const POWER = { projects: [{ id: 'app', path: '/srv/app' }], extras: ['machines.power'] }, before = starts()
    for (const kind of ['botão', 'pedido'] as const) {
      const user = await addUser(f.directory!, 'dev', { name: kind === 'botão' ? 'Davi' : 'Eva', grants: [POWER as never] }), token = await f.enter(kind === 'botão' ? 'davi' : 'eva')
      await f.elevate(token)
      cloud.settings.held = true
      await f.run(await f.plan())
      await until(async () => ['machine', 'asked'].includes((await f.power()).power.flow?.step), 'o provedor receber')
      const asked = kind === 'botão' ? await f.start('casa', token) : await f.wake({ start: true, call: begin('vai perder') }, token)
      assert.ok(asked.status < 300, JSON.stringify(asked.body))
      await f.directory!.change(query => query('update access.grants set extras = $3 where tenant_id = $1 and user_id = $2', [user, []]))
      cloud.settings.held = false
      await until(async () => { const [last] = (await f.power()).actions; return last.action === 'stop' && last.state === 'done' }, 'a parada terminar', 30_000)
      if (kind === 'pedido') assert.match((await settled(f, asked.body.job.id, token)).why.text, /Você não pode mais ligar/)
      else await until(async () => (await f.lines()).some(line => /não pode mais fazer isso/.test(JSON.stringify(line))), 'registrar o motivo')
      await turned(f)
      assert.deepEqual([kind, starts() - before - (kind === 'pedido' ? 1 : 0), f.vm.state], [kind, 0, 'stopped'])
      if (kind === 'botão') { await f.start(); await f.ended() }
    }
    // Who still may turns it on, as asked.
    await f.start(); await f.ended()
    cloud.settings.held = true
    await f.run(await f.plan())
    await until(async () => ['machine', 'asked'].includes((await f.power()).power.flow?.step), 'o provedor receber')
    const now = starts()
    assert.equal((await f.start()).status, 202)
    cloud.settings.held = false
    await until(() => starts() - now === 1, 'ligar no fim da parada', 30_000)
  }))

  test('pedido cancelado no meio da parada não liga a máquina', () => scene(async f => {
    const host = machine(f), before = starts()
    cloud.settings.held = true
    await f.run(await f.plan())
    await until(async () => ['machine', 'asked'].includes((await f.power()).power.flow?.step), 'o provedor receber')
    const { body: { job } } = await f.wake({ start: true, call: begin('desisti') })
    assert.equal((await f.send('DELETE', 'machines/casa/wake/' + job.id)).status, 200)
    cloud.settings.held = false
    await f.ended()
    await turned(f)
    assert.deepEqual([starts() - before, host.work.length, f.vm.state], [0, 0, 'stopped'])
  }))

  test('entregue sem resposta, e quem pediu saiu ou perdeu o acesso: talvez tenha chegado; e o motivo separa uma coisa da outra', () => scene(async f => {
    const host = machine(f), grants = [{ projects: [{ id: 'app', path: '/srv/app' }] }]
    const user = await addUser(f.directory!, 'dev', { name: 'Davi', grants }), first = await f.enter('davi')
    host.next.push('mute')
    const sent = (await f.wake({ start: false, call: begin('no meio') }, first)).body.job
    await until(async () => host.work.length === 1 && (await f.jobs(first))[0]!.state === 'delivering', 'ficar sem resposta')
    f.casa.cut()
    await until(async () => (await f.see('casa'))!.state === 'offline', 'sair do ar', 20_000)
    const waits = (await f.wake({ start: false, call: begin('ainda aqui') }, first)).body.job
    assert.equal((await f.call('POST', '/v1/logout', {}, first)).status, 200)
    const second = await f.enter('davi'), maybe = await settled(f, sent.id, second), gone = await settled(f, waits.id, second)
    assert.deepEqual([maybe.state, maybe.why.text, maybe.call.body.text], ['maybe', 'A máquina não confirmou. Confira a conversa antes de mandar de novo.', 'no meio'])
    assert.deepEqual([gone.state, gone.why.text], ['failed', 'A sessão que fez este pedido foi encerrada antes de a máquina voltar.'])

    // Without the access the person still hears of it and reads their own text, and nothing of the machine.
    assert.deepEqual((await f.must('GET', 'wake', undefined, second)).items, [])
    const lost = (await f.wake({ start: false, call: begin('perdi o acesso') }, second)).body.job
    await f.directory!.change(query => query('delete from access.grants where tenant_id = $1 and user_id = $2', [user]))
    const notice = await until(() => f.told.find(({ tag }) => tag === 'power-wake:' + lost.id), 'avisar') as Data
    assert.deepEqual([notice.title, notice.body, f.gets(notice)], ['Um pedido seu não foi entregue', 'Seu acesso a esta máquina mudou antes de ela voltar.', ['Davi']])
    assert.ok(!JSON.stringify([notice.title, notice.body, notice.hash]).includes('vps-dev') && !notice.hash.includes('casa'))
    assert.equal((await f.send('GET', 'machines/casa/wake', undefined, second)).status, 404)
    const { items } = await f.must('GET', 'wake', undefined, second)
    assert.deepEqual([items.find(({ id }: Data) => id === lost.id).call.body.text, /vps-dev|casa/.test(JSON.stringify(items))], ['perdi o acesso', false])
    // Only of who asked, and gone when they say so.
    assert.deepEqual([(await f.must('GET', 'wake')).items, (await f.send('DELETE', 'wake/' + lost.id)).status], [[], 404])
    assert.equal((await f.send('DELETE', 'wake/' + lost.id, undefined, second)).status, 200)
    assert.ok(!(await f.must('GET', 'wake', undefined, second)).items.some(({ id }: Data) => id === lost.id))
  }))

  test('na mesma conversa a segunda mensagem não passa na frente da que ficou sem resposta; as outras conversas seguem', () => scene(async f => {
    const { wakeTiming } = await import('../../src/power/wake.ts'), host = machine(f)
    f.casa.cut()
    await until(async () => (await f.see('casa'))!.state === 'offline', 'sair do ar', 20_000)
    // The first one gets there without an answer, and nothing says whether the work began.
    const plain = f.context.ask
    let mute = true
    f.context.ask = async (...args) => { if (mute && args[2].path === '/v1/message' && (args[2].body as Data).text === 'primeira') return { status: 504, body: { error: 'A máquina não confirmou a operação.' } }; return plain(...args) }
    const ids: string[] = []
    for (const [session, text] of [['s-1', 'primeira'], ['s-1', 'segunda'], ['s-2', 'outra conversa']] as const) ids.push((await f.wake({ start: false, untilMs: 60 * MIN, call: write(session, text) })).body.job.id)
    await f.casa.on()
    await settled(f, ids[2]!)
    assert.deepEqual([host.work.map(({ text }) => text), (await f.jobs()).find(({ id }) => id === ids[1])!.state], [['outra conversa'], 'waiting'])
    mute = false
    time.state.passed += wakeTiming.againMs + 1000
    await settled(f, ids[1]!)
    assert.deepEqual(host.work.map(({ text }) => text), ['outra conversa', 'primeira', 'segunda'])
  }))

  test('máquina com o OTG 0.3.1 não guarda pedido, e um que já esperava volta na hora com o motivo', () => scene(async f => {
    f.casa.cut()
    await until(async () => (await f.see('casa'))!.state === 'offline', 'sair do ar', 20_000)
    const { body: { job } } = await f.wake({ start: false, call: begin('nunca chegaria') }), legacy = puppet(f, 'casa', { name: 'vps-dev', old: true })
    f.others.push(legacy)
    await legacy.on()
    const back = await settled(f, job.id)
    assert.deepEqual([back.state, back.why.text, back.call.body.text], ['failed', 'O OTG de {{machine}} é de uma versão que não recebe pedidos guardados. Atualize-o e mande de novo.', 'nunca chegaria'])
    legacy.cut()
    await until(async () => (await f.see('casa'))!.state === 'offline', 'sair do ar', 20_000)
    const { status, body } = await f.wake({ start: false, call: begin('outro') })
    assert.deepEqual([status, body.error, (await f.see('casa'))!.power.old], [409, 'O OTG de vps-dev é de uma versão que não recebe pedidos guardados. Atualize-o e mande de novo.', true])
    // To turn it on is of the provider, and does not depend on what runs there.
    assert.equal((await f.wake({ start: false, ask: true })).status, 201)
  }))

  test('pedido guardado no preparo da parada sozinha a cancela, e é entregue', () => scene(async f => {
    await f.stops()
    const host = machine(f), before = stops()
    await f.seen(); await f.phase('idle'); time.state.passed += 76 * MIN; await f.phase('warning')
    const plain = f.context.ask
    let job: Data | undefined
    f.context.ask = async (...args) => { if (!job && (args[2].body as Data)?.action === 'prepare-stop') { job = {}; job = (await f.wake({ start: true, call: begin('no último instante') })).body.job } return plain(...args) }
    await f.pass(11)
    await until(() => job?.id, 'o preparo começar')
    const done = await settled(f, job!.id)
    assert.deepEqual([done.state, stops() - before, host.work.length, f.vm.state], ['done', 0, 1, 'running'])
  }))

  test('card: liga a máquina para um card solto ao alcance de quem pede', () => scene(async f => {
    await off(f)
    const before = starts()
    assert.equal((await f.wake({ start: true, call: { route: 'POST card', body: { card: 'c1' }, id: randomUUID() } })).status, 409)
    f.board.cards = [{ id: 'c1', title: 'Corrigir rodapé', project: '/srv/app', stage: 'queued', claimable: true }]
    const { status, body: { job } } = await f.wake({ start: true, call: { route: 'POST card', body: { card: 'c1' }, id: randomUUID() } })
    assert.deepEqual([status, job.kind, job.title], [201, 'card', 'Corrigir rodapé'])
    assert.deepEqual([(await settled(f, job.id)).state, starts() - before], ['done', 1])
  }))
})
