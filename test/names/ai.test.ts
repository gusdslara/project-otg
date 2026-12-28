import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { cloudClock } from '../../src/cloud/caller.ts'
import type { Data } from '../../src/common.ts'
import { nameFor } from '../../src/names/rules.ts'
import { addUser } from '../access/world.ts'
import { skip, startPostgres, stopCluster } from '../kanban/support.ts'
import { IP, namesWorld, ZONE } from './world.ts'

await startPostgres()
after(stopCluster)
const settle = (a: Awaited<ReturnType<typeof namesWorld>>, addressByAi: string, id = a.board[0]!.id) => a.send('POST', 'kanban/projects/' + id + '/domain', { addressByAi })
/** The first address of the project, by a person: from then on its domain and the IP of the machine are known. */
const known = (a: Awaited<ReturnType<typeof namesWorld>>) => a.make({ action: 'create', name: 'loja', zone: ZONE, machine: 'casa', project: a.board[0]!.id })

test('a IA só escolhe o rótulo: o nome é sempre o do projeto dela', () => {
  const others = ['Loja Admin', 'Blog', 'Painel Interno']
  for (const [label, name] of [['card', 'loja-card'], ['loja', 'loja'], ['loja-teste', 'loja-teste'], [' Previa ', 'loja-previa'], ['a', 'loja-a'], ['lojinha', 'loja-lojinha']]) assert.deepEqual(nameFor(label, 'Loja', others), { name })
  for (const label of ['@', '*', '', undefined, null, 7.5, 'www', 'mail', 'smtp', 'autodiscover', '_dmarc', '-a', 'a-', 'a.b', 'a b', 'a/b', '*.dev', 'x'.repeat(31), 'ç', 'blog', 'blog-2', 'admin', 'loja-admin', 'loja-admin-2', 'painel-interno']) assert.ok('refused' in nameFor(label, 'Loja', others), String(label))
  for (const project of ['www', 'Mail', '***']) assert.ok('refused' in nameFor('card', project, []), project)
  // The project with the longer name keeps its own.
  assert.deepEqual(nameFor('card', 'Loja Admin', ['Loja']), { name: 'loja-admin-card' })
})

test('pedir: o card espera, só names/run aprova, e retomar é seguir sem o endereço', { skip }, async () => {
  const a = await namesWorld()
  try {
    await known(a)
    const card = await a.card(), before = a.writes().length, asked = await a.ask(card, 'card', { reason: 'Mostrar no celular <b>já</b>' })
    assert.deepEqual([asked.status, asked.body], [200, { state: 'waiting', name: 'loja-card.' + ZONE }])
    // The same run asking again changes nothing.
    assert.equal((await a.ask(card, 'card')).body.state, 'waiting')
    await a.stop(card)
    const { requests } = await a.report()
    assert.deepEqual(requests.map(({ card, name, machine, project, reason }) => [card, name, machine, project, reason]), [[card.id, 'loja-card.' + ZONE, 'casa', a.board[0]!.id, 'Mostrar no celular <b>já</b>']])
    assert.equal(a.writes().length, before)

    // Whoever takes care of cards resumes it, and that approves nothing.
    await addUser(a.directory!, 'dev', { name: 'bia', grants: [{ extras: ['settings.manage'] }] })
    const bia = await a.enter('bia')
    await a.elevate(bia)
    assert.equal((await a.send('POST', 'names/plan', { action: 'approve', request: requests[0]!.id }, bia)).status, 403)
    assert.equal((await a.send('POST', 'kanban/cards/' + card.id + '/action', { action: 'resume' }, bia)).status, 200)
    assert.deepEqual((await a.report()).requests, [])
    const again = await a.again(card)
    assert.ok(again.fence > card.fence)
    for (let turn = 0; turn < 2; turn++) { const { body } = await a.ask(again, 'card'); assert.equal(body.state, 'refused'); assert.match(body.why, /^Não autorizado/) }
    assert.equal(a.writes().length, before)
    assert.equal((await a.send('POST', 'names/plan', { action: 'approve', request: requests[0]!.id })).status, 404)

    const second = await a.ask(again, 'previa')
    assert.equal(second.body.state, 'waiting')
    await a.stop(again)
    const [request] = (await a.report()).requests, shown = await a.plan({ action: 'approve', request: request!.id })
    assert.deepEqual([shown.changes, a.writes().length], [[{ do: 'create', name: 'loja-previa.' + ZONE, type: 'A', value: IP }], before])
    const done = await a.run(shown)
    assert.deepEqual([done.status, done.body.requests, a.values('loja-previa'), a.writes().length], [200, [], [IP], before + 1])
    // The card goes on by itself, and the AI hears that it was approved.
    const last = await a.again(again)
    assert.ok(last.comments.some((item: Data) => item.text.includes('https://loja-previa.' + ZONE)), JSON.stringify(last.comments))
    assert.deepEqual((await a.ask(last, 'previa')).body, { state: 'ready', url: 'https://loja-previa.' + ZONE })
    const { records } = await a.report(), note = records.find(({ name }) => name === 'loja-previa')!
    assert.deepEqual([note.owned, note.card, note.project, note.machine], [true, card.id, a.board[0]!.id, 'casa'])
    const { events } = await a.read(card)
    assert.ok(events.some((item: Data) => item.text === 'A IA pediu o endereço loja-previa.' + ZONE + '.'))
    const lines = (await a.lines()).map(({ action, target, result }) => [action, target, result].join(' '))
    assert.ok(lines.includes('names ask loja-card.' + ZONE + ' ok') && lines.includes('names ask loja-card.' + ZONE + ' denied') && lines.includes('names create A loja-previa.' + ZONE + ' ' + IP + ' ok'), lines.join('\n'))
  } finally { await a.close() }
})

test('automático cria sem parar, mas só com o domínio e o IP que uma pessoa já confirmou; nunca, nem pergunta', { skip }, async () => {
  const a = await namesWorld()
  try {
    await settle(a, 'auto')
    const card = await a.card()
    assert.match((await a.ask(card, 'card')).body.why, /ainda não tem um domínio/)
    // The address written in the project may be changed by whoever takes care of cards: it only suggests.
    await a.send('PATCH', 'kanban/projects/' + a.board[0]!.id, { url: 'https://loja.' + ZONE })
    assert.equal((await a.ask(card, 'card')).body.state, 'waiting')
    await known(a)
    const before = a.writes().length, made = await a.ask(card, 'previa')
    assert.deepEqual([made.body, a.values('loja-previa'), a.writes().length], [{ state: 'ready', url: 'https://loja-previa.' + ZONE, created: true }, [IP], before + 1])
    assert.equal((await a.read(card)).card.flag, null)
    await settle(a, 'never')
    assert.deepEqual([(await a.ask(card, 'outra')).body.state, a.writes().length], ['refused', before + 1])
  } finally { await a.close() }
})

test('os limites da IA valem no painel: nada do que é recusado chega ao DNS', { skip }, async () => {
  const a = await namesWorld({ projects: ['Loja', 'Blog'] })
  try {
    await known(a)
    await settle(a, 'auto')
    a.put({ name: 'loja-correio', type: 'MX', values: ['10 mx.exemplo.com'] }); a.put({ name: 'loja-sub', type: 'NS', values: ['ns1.exemplo.com'] }); a.put({ name: 'loja-off', type: 'A', values: [{ content: IP, is_disabled: true }] })
    a.cloud.requests.splice(0)
    await a.plan({ action: 'create', name: 'x', zone: ZONE, machine: 'casa' }) // It reads the zone again.
    const card = await a.card()
    for (const label of ['@', '*', 'www', 'blog', 'correio', 'sub', 'off', 'mail', '_x']) { const { body } = await a.ask(card, label); assert.equal(body.state, 'refused', label + ' ' + JSON.stringify(body)) }
    // Of another machine, of a run that ended, or of none.
    const machine = (pc: string, more: Data = {}) => a.ask(card, 'card', more, pc)
    await a.hello('outro')
    assert.deepEqual([(await machine('outro')).status, (await machine('casa', { fence: card.fence - 1 })).status, (await machine('casa', { fence: card.fence + 1 })).status, (await machine('casa', { card: '00000000-0000-4000-8000-000000000000' })).status], [404, 409, 409, 404])
    assert.equal((await a.call('POST', '/host/casa/kanban/address', { card: card.id, fence: card.fence, label: 'card', reason: 'x' }, 'pc-outro')).status, 401)
    assert.equal(a.writes().length, 0)

    for (const label of ['um', 'dois', 'tres']) assert.equal((await a.ask(card, label)).body.state, 'ready', label)
    const fourth = await a.ask(card, 'quatro')
    assert.match(fourth.body.why, /3 endereços, que é o limite/)
    // Only the label counts: extra fields say nothing, and the zone the machine answers for can only refuse.
    assert.equal((await a.ask(card, 'um', { value: '198.51.100.1', type: 'CNAME', name: '@' })).body.url, 'https://loja-um.' + ZONE)
    assert.match((await a.ask(card, 'um', { zone: 'outro.com' })).body.why, /^Esta máquina atende por outro\.com, e os endereços deste projeto ficam em exemplo\.com\./)
    assert.equal(a.writes().length, 3)
    assert.ok(a.writes().every(({ method, body }) => method === 'POST' && body.type === 'A' && body.content === IP && /^loja-/.test(body.name)))
    await a.stop(card)
    // Ten a day for the project, whatever the cards.
    for (let turn = 0; turn < 7; turn++) { if (turn % 3 === 0) { if (turn) await a.stop(current!); current = await a.card() } assert.equal((await a.ask(current!, 'n' + turn)).body.state, 'ready') }
    await a.stop(current!)
    assert.match((await a.ask(await a.card(), 'n8')).body.why, /10 pedidos de endereço hoje/)
    assert.equal(a.writes().length, 10)
  } finally { await a.close() }
  var current: { id: string; number: number; fence: number } | undefined
})

test('com os endereços de dev preparados, o nome já responde e nada é escrito; sem o asterisco, cada um é um pedido', { skip }, async () => {
  const a = await namesWorld()
  try {
    await a.make({ action: 'prepare', zone: ZONE, prefix: 'dev', machine: 'casa' })
    const card = await a.card(), before = a.writes().length
    assert.deepEqual([(await a.ask(card, 'card')).body, a.writes().length], [{ state: 'ready', url: 'https://' + ['loja-card', 'dev', ZONE].join('.') }, before])
    a.cloud.settings.denied.add('*')
    await a.make({ action: 'prepare', zone: ZONE, prefix: 'teste', machine: 'casa' })
    assert.deepEqual((await a.ask(card, 'card')).body, { state: 'waiting', name: 'loja-card.teste.' + ZONE })
  } finally { await a.close() }
})

test('o automático pede a senha digitada agora, e não a de uma hora atrás', { skip }, async t => {
  const a = await namesWorld()
  try {
    await known(a)
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 6 * 60_000 })
    const late = await settle(a, 'auto')
    assert.deepEqual([late.status, late.body.elevate, late.body.fresh], [403, true, true])
    assert.deepEqual((await a.report()).projects.map(({ addressByAi }) => addressByAi), ['ask'])
    // The other two only close, so the hour is enough.
    assert.equal((await settle(a, 'never')).status, 200)
    await a.elevate(a.owner)
    assert.equal((await settle(a, 'auto')).status, 200)
  } finally { t.mock.timers.reset(); await a.close() }
})

test('a máquina diz o nome do projeto: se ele muda, o automático volta a esperar por uma pessoa', { skip }, async () => {
  const a = await namesWorld(), { id } = a.board[0]!
  const rename = (name: string) => a.machine('register', { projects: [{ path: '/srv/loja', name }], agents: { claude: { coder: true, reviewer: true } } })
  try {
    await known(a)
    await settle(a, 'auto')
    const card = await a.card(), before = a.writes().length
    await rename('Api')
    assert.deepEqual([(await a.ask(card, 'login')).body, a.writes().length], [{ state: 'waiting', name: 'api-login.' + ZONE }, before])
    await a.stop(card)
    const [request] = (await a.report()).requests, plan = await a.plan({ action: 'approve', request: request!.id })
    assert.deepEqual(plan.notes.at(-1)!.params, { machine: 'vps-dev', before: 'loja', now: 'api' })
    // Another change after the request was seen confirms nothing.
    await rename('Painel')
    assert.equal((await a.run(plan)).status, 200)
    const again = await a.again(card)
    assert.equal((await a.ask(again, 'x')).body.state, 'waiting')
    await a.stop(again)
    await a.make({ action: 'approve', request: (await a.report()).requests[0]!.id })
    // Approved with the name it has now: from here on it goes alone again.
    assert.deepEqual((await a.ask(await a.again(card), 'y')).body, { state: 'ready', url: 'https://painel-y.' + ZONE, created: true })
    assert.equal((await a.report()).projects.find(({ project }) => project === id)!.addressByAi, 'auto')
  } finally { await a.close() }
})

test('o asterisco vale enquanto está no DNS e aponta para a máquina; apagado no caderno, a máquina deixa de estar pronta na hora', { skip }, async () => {
  const a = await namesWorld()
  try {
    await a.make({ action: 'prepare', zone: ZONE, prefix: 'dev', machine: 'casa' })
    const card = await a.card(), ask = async (label: string) => { await a.report(ZONE); return (await a.ask(card, label)).body }
    const look = () => a.plan({ action: 'create', name: 'olhar', zone: ZONE, machine: 'casa' }) // It reads the zone again.
    a.put({ name: ['loja-site', 'dev'].join('.'), type: 'A', values: ['198.51.100.9'] })
    await look()
    const taken = await ask('site')
    assert.deepEqual([taken.state, /já está em uso \(A 198\.51\.100\.9\)/.test(taken.why), (await ask('card')).state], ['refused', true, 'ready'])
    const star = a.zone().find(row => row.name === '*.dev')!
    star.records[0].content = '198.51.100.9'
    await look()
    assert.match((await ask('card')).why, /^O registro \*\.dev\.exemplo\.com não aponta mais/)
    star.records[0].content = IP
    await look()
    assert.equal((await ask('card')).state, 'ready')
    await a.make({ action: 'remove', record: (await a.report()).records.find(({ name }) => name === '*.dev')!.id })
    assert.deepEqual([(await a.report()).places.map(({ dev, wildcard }) => [dev, wildcard]), a.values('*.dev')], [[[undefined, undefined]], []])
    // Without a domain of its own, the project has nowhere to ask for.
    assert.match((await ask('card')).why, /ainda não tem um domínio/)
  } finally { await a.close() }
})

test('um limite do provedor não vira uma recusa: diz o motivo e o tempo, e depois cria', { skip }, async t => {
  const a = await namesWorld(), clock = cloudClock.now
  try {
    await known(a)
    await settle(a, 'auto')
    const card = await a.card(), before = a.writes().length
    a.cloud.fail(/^POST \/api\/dns.*records/, { status: 429, headers: { 'retry-after': '40' }, body: {} }, 1)
    const first = await a.ask(card, 'card'), soon = await a.ask(card, 'card')
    assert.deepEqual([first.status, first.body.retryAfter, soon.status, a.writes().length], [429, 40, 429, before + 1])
    assert.ok(soon.body.retryAfter > 30 && soon.body.retryAfter <= 40)
    assert.match(soon.body.error, /^A última tentativa falhou: .+ Tente de novo em \d+ s\.$/)
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 41_000 })
    cloudClock.now = () => clock() + 60_000
    assert.deepEqual([(await a.ask(card, 'card')).body, a.values('loja-card')], [{ state: 'ready', url: 'https://loja-card.' + ZONE, created: true }, [IP]])
    // It is still one request of the three of the card.
    for (const [label, state] of [['b', 'ready'], ['c', 'ready'], ['d', 'refused']]) assert.equal((await a.ask(card, label!)).body.state, state, label)
  } finally { cloudClock.now = clock; t.mock.timers.reset(); await a.close() }
})
