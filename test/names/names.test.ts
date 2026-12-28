import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { say } from '../../src/names/text.ts'
import { addUser } from '../access/world.ts'
import { KEYS } from '../cloud/fake.ts'
import { skip, startPostgres, stopCluster } from '../kanban/support.ts'
import { IP, namesWorld, ZONE } from './world.ts'

await startPostgres()
after(stopCluster)

test('criar um endereço: a prévia não escreve, a confirmação escreve uma vez, e o caderno diz o que é do OTG', { skip }, async () => {
  const a = await namesWorld()
  try {
    const input = { action: 'create', name: 'Loja', zone: ZONE, machine: 'casa', project: a.board[0]!.id } as const, shown = await a.plan(input)
    assert.deepEqual([shown.changes, shown.blocked, a.writes().length], [[{ do: 'create', name: 'loja.' + ZONE, type: 'A', value: IP }], undefined, 0])
    // What the machine says of itself is shown to be checked, and after a person confirmed it, it is known.
    assert.match(shown.notes[0]!.text, /foi dito por ela mesma/)
    const done = await a.run(shown)
    assert.deepEqual([done.status, a.values('loja'), a.writes().map(({ method, body }) => [method, body])], [200, [IP], [['POST', { name: 'loja', type: 'A', content: IP, ttl: 300 }]]])
    assert.deepEqual([(await a.run(shown)).status, a.writes().length], [409, 1])
    assert.deepEqual((await a.plan({ ...input, name: 'blog' })).notes, [])

    const { records, zones, places } = await a.report()
    assert.deepEqual([zones, places], [[{ name: ZONE, provider: 'hostinger', ready: true }], [{ machine: 'casa', address: IP, auto: false }]])
    assert.deepEqual(records.map(({ name, type, value, owned, machine, disabled }) => [name, type, value, owned, machine, disabled]), [['@', 'A', '203.0.113.10', false, undefined, undefined], ['app', 'A', '203.0.113.10', false, undefined, true], ['loja', 'A', IP, true, 'casa', undefined], ['www', 'CNAME', 'exemplo.com.', false, undefined, undefined]])
    // Already right: nothing changes. Taken by anything else, off, or below a delegation: refused.
    a.put({ name: 'correio', type: 'MX', values: ['10 mx.exemplo.com'] }); a.put({ name: 'equipe', type: 'NS', values: ['ns1.exemplo.com'] })
    assert.deepEqual((await a.plan(input)).changes, [])
    for (const [name, why] of [['@', /já está em uso/], ['app', /desativado no painel da Hostinger/], ['correio', /em uso \(MX/], ['equipe', /outros servidores de DNS/], ['loja.equipe', /outros servidores de DNS/], ['www', /em uso \(CNAME/]] as const) {
      // The sentence and its values come apart, for the screen to say it in the language of who reads.
      const { blocked } = await a.plan({ ...input, name })
      assert.equal(blocked!.params!.name, name === '@' ? ZONE : name.replace('loja.', '') + '.' + ZONE)
      assert.match(say(blocked!), why)
    }
    for (const name of ['*', '_dmarc', 'a b', '-a', 'a..b', 'a/b']) assert.equal((await a.send('POST', 'names/plan', { ...input, name })).status, 400, name)
    assert.equal((await a.send('POST', 'names/plan', { ...input, zone: 'outro.com' })).status, 404)
    assert.equal(a.writes().length, 1)

    // The plan is of who opened it, and the DNS that changed in between asks for a new look.
    const other = await a.plan({ ...input, name: 'blog' }), second = await a.login()
    await a.elevate(second)
    assert.equal((await a.run(other, {}, second)).status, 409)
    a.put({ name: 'blog', type: 'TXT', values: ['oi'] })
    assert.equal((await a.run(other)).status, 409)
    assert.equal(a.writes().length, 1)
    const lines = (await a.lines()).filter(({ action }) => String(action).startsWith('names '))
    assert.ok(lines.some(({ action, target, machine }) => action === 'names create' && target === 'A loja.exemplo.com ' + IP && machine === 'casa'))
    assert.ok(!JSON.stringify(await a.lines()).includes(KEYS.hostinger.token))
  } finally { await a.close() }
})

test('a máquina vinculada ao provedor já chega ao caderno com o IP confirmado, e a prévia a chama pelo nome que a tela mostra', { skip }, async () => {
  const a = await namesWorld()
  try {
    assert.deepEqual((await a.report()).places, [])
    const vm = a.cloud.add({ provider: 'hostinger', name: 'dev-1', ips: [IP] }), account = (await a.send('GET', 'cloud/accounts')).body.items[0].id
    const linked = await a.send('POST', 'machines/casa/cloud', { action: 'link', account, ref: vm.id, uid: vm.id })
    assert.equal(linked.status, 200, linked.body.error)
    assert.deepEqual((await a.report()).places, [{ machine: 'casa', address: IP }])
    const shown = await a.plan({ action: 'prepare', zone: ZONE, prefix: 'dev', machine: 'casa' })
    // Nobody named it in the panel: the name is the one it says, never the id.
    assert.deepEqual([shown.title.params!.machine, shown.notes.some(note => /foi dito por ela mesma/.test(note.text))], ['vps-dev', false])
  } finally { await a.close() }
})

test('mudar e apagar: só o que está no caderno e continua como o OTG escreveu', { skip }, async () => {
  const a = await namesWorld()
  try {
    for (const name of ['loja', 'blog', 'velho']) await a.make({ action: 'create', name, zone: ZONE, machine: 'casa' })
    const id = async (name: string) => (await a.report()).records.find(record => record.name === name)!.id, NEW = '203.0.113.99'
    // Somebody added a second value by hand, and changed another one.
    a.zone().find(row => row.name === 'loja')!.records.push({ content: '198.51.100.7', is_disabled: false })
    a.zone().find(row => row.name === 'blog')!.records[0].content = '198.51.100.8'
    a.cloud.requests.splice(0)
    const moved = await a.plan({ action: 'follow', machine: 'casa', value: NEW })
    assert.deepEqual([moved.changes.map(({ name, before, value }) => [name, before, value]), moved.notes.length], [[['loja.' + ZONE, IP, NEW], ['velho.' + ZONE, IP, NEW]], 1])
    assert.equal((await a.run(moved)).status, 200)
    assert.deepEqual([a.values('loja'), a.values('blog'), a.values('velho')], [[NEW, '198.51.100.7'], ['198.51.100.8'], [NEW]])
    const blog = (await a.report()).records.find(record => record.name === 'blog')!
    assert.deepEqual([blog.owned, blog.value, blog.found], [false, IP, '198.51.100.8'])
    assert.match((await a.plan({ action: 'follow', record: blog.id, value: NEW })).blocked!.text, /não altera o que não é dele/)

    const drop = await a.plan({ action: 'remove', record: await id('loja') })
    assert.deepEqual([drop.confirm, (await a.run(drop)).status, (await a.run(drop, { confirm: 'loja.' + ZONE })).status, a.values('loja')], ['loja.' + ZONE, 400, 200, ['198.51.100.7']])
    const removals = a.writes().filter(({ method }) => method === 'DELETE')
    assert.deepEqual(removals.map(({ body }) => body), [{ filters: [{ name: 'loja', type: 'A', content: NEW }] }])
    // Only the note goes away.
    const note = await a.plan({ action: 'remove', record: blog.id })
    assert.deepEqual([note.changes, note.confirm, (await a.run(note)).status, a.values('blog')], [[], undefined, 200, ['198.51.100.8']])
    assert.equal(a.writes().filter(({ method }) => method === 'DELETE').length, 1)
    assert.equal((await a.send('POST', 'names/plan', { action: 'remove', record: 'exemplo.com www CNAME exemplo.com.' })).status, 404)
    // By itself, only when the machine was marked for that.
    const names = a.context.services.names!
    assert.deepEqual(await names.follow('casa', IP), { changed: [], left: ['velho.' + ZONE] })
    await a.make({ action: 'auto', machine: 'casa', on: true })
    assert.deepEqual([await names.follow('casa', IP), a.values('velho')], [{ changed: ['velho.' + ZONE], left: [] }, [IP]])
    assert.deepEqual((await names.records('casa')).map(({ name }) => name), ['velho'])
    // The page offers to change them when the provider already says another address.
    const { cloud } = a.context.services, place = async (ip: string) => { Object.assign(a.context.services, { cloud: { ...cloud, link: () => ({ ips: [ip] }) } }); return (await a.report()).places.find(({ machine }) => machine === 'casa')! }
    const { address } = await place('203.0.113.50')
    assert.deepEqual([(await place('203.0.113.50')).now, (await place(address!)).now], ['203.0.113.50', undefined])
  } finally { await a.close() }
})

test('o que dá errado no provedor: 429 é uma gravação só, silêncio é conferido, e outro registro ao mesmo tempo tira só o do OTG', { skip }, async () => {
  const a = await namesWorld()
  try {
    const input = { action: 'create', zone: ZONE, machine: 'casa' } as const, create = async (name: string) => a.run(await a.plan({ ...input, name }))
    a.cloud.fail(/^POST \/api\/dns.*records/, { status: 429, headers: { 'retry-after': '40' }, body: { message: 'Too many' } }, 1)
    const busy = await create('loja')
    assert.deepEqual([busy.status, busy.body.retryAfter, a.writes().length, (await a.context.services.names!.records()).length], [429, 40, 1, 0])
    await a.close()
  } catch (error) { await a.close().catch(() => {}); throw error }
  const b = await namesWorld()
  try {
    const create = async (name: string) => b.run(await b.plan({ action: 'create', zone: ZONE, machine: 'casa', name }))
    for (const status of [409, 422]) { b.cloud.fail(/^POST \/api\/dns.*records/, { status, body: { message: 'Recusado' } }, 1); assert.equal((await create('loja')).status, status) }
    assert.equal((await b.context.services.names!.records()).length, 0)
    // It was obeyed and only the answer was lost: it is there, so it is ours.
    b.cloud.fail(/^POST \/api\/dns.*records/, { status: 503, body: 'fora', after: true }, 1)
    assert.deepEqual([(await create('loja')).status, b.values('loja'), (await b.context.services.names!.records()).length], [200, [IP], 1])
    b.cloud.fail(/^POST \/api\/dns.*records/, { status: 503, body: 'fora' }, 1)
    assert.deepEqual([(await create('blog')).status, b.values('blog'), (await b.context.services.names!.records()).length], [502, [], 1])
    // Between the reading and the writing, somebody else took the name.
    const shown = await b.plan({ action: 'create', zone: ZONE, machine: 'casa', name: 'junto' }), sent = b.cloud.requests.push.bind(b.cloud.requests)
    b.cloud.requests.push = (...items) => { for (const item of items) if (item.method === 'POST' && item.path.endsWith('/records')) b.put({ name: 'junto', type: 'A', values: ['198.51.100.5'] }); return sent(...items) }
    const raced = await b.run(shown)
    b.cloud.requests.push = sent
    assert.deepEqual([raced.status, b.values('junto'), (await b.context.services.names!.records()).length], [409, ['198.51.100.5'], 1])
    assert.match(raced.body.error, /Outro registro surgiu/)
    // Two at once in the same zone go one after the other, and only one of them creates.
    const both = await Promise.all([b.plan({ action: 'create', zone: ZONE, machine: 'casa', name: 'par' }), b.plan({ action: 'create', zone: ZONE, machine: 'casa', name: 'par' })]), before = b.writes().length
    const answers = await Promise.all(both.map(plan => b.run(plan)))
    // The second one either finds it as asked, or is told that the DNS changed since its preview. It never writes.
    assert.ok(answers.some(({ status }) => status === 200) && answers.every(({ status }) => status === 200 || status === 409), JSON.stringify(answers))
    assert.deepEqual([b.writes().length - before, b.values('par')], [1, [IP]])
  } finally { await b.close() }
})

test('preparar endereços de dev: um registro para todos; sem o asterisco, um para cada projeto', { skip }, async () => {
  const a = await namesWorld({ projects: ['Loja', 'Blog da Ana'] })
  try {
    const input = { action: 'prepare', zone: ZONE, prefix: 'dev', machine: 'casa' } as const, shown = await a.plan(input)
    assert.deepEqual([shown.changes, a.writes().length, a.cloud.sent(/validate/)], [[{ do: 'create', name: '*.dev.' + ZONE, type: 'A', value: IP }], 0, 1])
    const { places } = (await a.run(shown)).body
    assert.deepEqual([places, a.values('*.dev')], [[{ machine: 'casa', address: IP, dev: 'dev.' + ZONE, wildcard: true, auto: false }], [IP]])
    await a.hello('outro', '203.0.113.30')
    assert.match((await a.plan({ ...input, machine: 'outro' })).blocked!.text, /já é dos endereços de dev/)
    for (const prefix of ['@', '*', '_a', 'a b']) assert.equal((await a.send('POST', 'names/plan', { ...input, prefix })).status, 400, prefix)

    a.cloud.settings.denied.add('*')
    const fixed = await a.plan({ ...input, prefix: 'teste' })
    assert.deepEqual([fixed.changes.map(({ name }) => name), fixed.notes.at(-1)!.text.includes('não aceita')], [['blog-da-ana.teste.' + ZONE, 'loja.teste.' + ZONE], true])
    const later = (await a.run(fixed)).body.places
    assert.deepEqual([later[0].dev, later[0].wildcard, a.values('loja.teste')], ['teste.' + ZONE, false, [IP]])
  } finally { await a.close() }
})

test('só quem administra vê e muda nomes, e a senha é pedida de novo para escrever', { skip }, async () => {
  const a = await namesWorld()
  try {
    await addUser(a.directory!, 'dev', { name: 'bia', grants: [{ extras: ['settings.manage'] }] })
    const bia = await a.enter('bia'), late = await a.login()
    await a.elevate(bia)
    for (const [method, path, body] of [['GET', 'names'], ['POST', 'names/plan', { action: 'create', name: 'x', zone: ZONE, machine: 'casa' }], ['POST', 'names/run', { plan: 'x' }]] as const) assert.equal((await a.send(method, path, body, bia)).status, 403, path)
    const shown = await a.plan({ action: 'create', name: 'loja', zone: ZONE, machine: 'casa' }, late), refused = await a.run(shown, {}, late)
    assert.deepEqual([refused.status, refused.body.elevate, a.writes().length], [403, true, 0])
    // Neither who takes care of cards changes what the AI may ask for, by the route of the project.
    const { id } = a.board[0]!
    assert.equal((await a.send('POST', 'kanban/projects/' + id + '/domain', { addressByAi: 'auto' }, bia)).status, 403)
    await a.send('PATCH', 'kanban/projects/' + id, { addressByAi: 'auto', maxAttempts: 2 }, bia)
    assert.deepEqual([(await a.send('GET', 'kanban/projects')).body.projects[0].maxAttempts, (await a.report()).projects], [2, []])
    assert.equal((await a.send('POST', 'kanban/projects/' + id + '/domain', { addressByAi: 'sempre' })).status, 400)
    assert.equal((await a.send('POST', 'kanban/projects/00000000-0000-4000-8000-000000000000/domain', { addressByAi: 'auto' })).status, 404)
    assert.equal((await a.send('POST', 'kanban/projects/' + id + '/domain', { addressByAi: 'auto' })).status, 200)
    assert.deepEqual((await a.report()).projects, [{ project: id, addressByAi: 'auto' }])
  } finally { await a.close() }
})
