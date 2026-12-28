import assert from 'node:assert/strict'
import { randomUUID, scryptSync } from 'node:crypto'
import { after, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { digest, errorReply, reply, type Data, type Request } from '../src/common.ts'
import { createRelay, type AccessRecord } from '../src/relay.ts'
import { until } from './host-app.ts'
import { kanban, skip, startPostgres, stopCluster } from './kanban/support.ts'

await startPostgres()
after(stopCluster)

const password = { salt: 'sal', hash: scryptSync('senha-de-teste', 'sal', 32).toString('hex') }

/** Two PCs, "casa" and "outro", each with a device paired by code. */
function relayApp(options: Parameters<typeof createRelay>[5] = {}, webPassword = password) {
  const relay = createRelay({ casa: digest('pc-casa'), outro: digest('pc-outro') }, { poll: 30, job: 2000, online: 5000 }, webPassword, undefined, undefined, options)
  const call = async (method: string, path: string, body?: Data, token = '') => {
    try { return await relay({ method, path, token, body, requestId: randomUUID() } as Request) } catch (error) { return errorReply(error) }
  }
  const poll = (pc: string, devices: string[], more: Data = {}) => call('POST', '/host/' + pc + '/poll', { devices: devices.map(digest), instance: 'a', received: [], ...more }, 'pc-' + pc)
  const login = async (word = 'senha-de-teste') => (await call('POST', '/v1/login', { password: word })).body.token as string
  return { relay, call, poll, login }
}

test('o quadro separa os PCs: aparelho pareado com um não lê, comenta nem conclui card do outro', { skip }, async () => {
  const board = await kanban()
  const project = await board.project({ testCommand: 'npm test' }), other = await board.project({}, '/repos/loja', 'outro', 'dono/loja')
  const mine = await board.create(project.id, { title: 'Da casa' }), theirs = await board.create(other.id, { title: 'Do outro' })
  const kept: { access?: AccessRecord } = {}
  const a = relayApp({ kanban: board.service, devices: { casa: [digest('fone-casa')], outro: [digest('fone-outro')] }, onAccess: value => { kept.access = value } })
  const ask = (method: string, path: string, body?: Data, token = 'fone-outro') => a.call(method, '/v1/kanban' + path, body, token)

  const seen = (await ask('GET', '/board')).body
  assert.deepEqual([seen.cards.map((card: Data) => card.id), seen.projects.map((item: Data) => item.host)], [[theirs.id], ['outro']])
  assert.deepEqual((await ask('GET', '/projects')).body.projects.map((item: Data) => item.id), [other.id])
  for (const [method, path, body] of [
    ['GET', '/cards/' + mine.id], ['GET', '/cards/' + mine.id + '/'], ['PATCH', '/cards/' + mine.id, { version: mine.version, title: 'x' }],
    ['POST', '/cards/' + mine.id + '/comment', { text: 'rode isto', toSession: true }], ['POST', '/cards/' + mine.id + '/action', { action: 'conclude' }],
    ['POST', '/cards/' + mine.id + '/move', { column: 'ideas', version: mine.version }], ['POST', '/cards', { title: 'Novo', project: project.id }],
    ['PATCH', '/projects/' + project.id, { testCommand: 'true' }], ['PATCH', '/projects/' + project.id, { enabled: false }],
    ['PATCH', '/cards/' + theirs.id, { version: theirs.version, project: project.id }], ['POST', '/x/kanban/cards/' + mine.id + '/action', { action: 'conclude' }],
  ] as [string, string, Data?][]) assert.equal((await ask(method, path, body)).status, 404, method + ' ' + path)
  assert.equal((await ask('POST', '/controls', { paused: true })).status, 403)
  assert.equal((await board.card(mine.id)).version, mine.version, 'nada mudou no card do outra máquina')
  assert.equal((await ask('POST', '/cards/' + theirs.id + '/comment', { text: 'do dono dele' })).status, 201, 'na própria máquina continua valendo')
  // A picture is found by an id of its own, so the answer says of which PC it is.
  const dot = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  const picture = async (card: string) => '/evidence/' + (await board.client('POST', '/cards/' + card + '/evidence', { name: 'a.png', data: dot })).body.image.id
  const [ours, his] = [await picture(theirs.id), await picture(mine.id)]
  assert.deepEqual([(await ask('GET', ours)).body.host, (await ask('GET', his)).status, (await ask('GET', his, undefined, 'fone-casa')).body.host], ['outro', 404, 'casa'])
  const feed = (await ask('GET', '/events/')).body.events
  assert.ok(feed.length && feed.every((item: Data) => (item.card?.id ?? item.card ?? theirs.id) === theirs.id && (item.project?.host ?? 'outro') === 'outro'))

  // The stream too, in order, including what arrives while it is open.
  const stop = new AbortController(), items: Data[] = []
  const running = (await a.relay({ method: 'GET', path: '/v1/kanban/events', token: 'fone-outro', query: { after: '0' } } as Request)).stream!(text => {
    const line = text.split('\n').find(row => row.startsWith('data: '))
    if (line) items.push(JSON.parse(line.slice(6)))
    return true
  }, stop.signal)
  await until(() => items.length > 1)
  await board.client('POST', '/cards/' + mine.id + '/comment', { text: 'segredo da casa' })
  await board.client('POST', '/cards/' + theirs.id + '/comment', { text: 'fim' })
  await until(() => items.some(item => item.event?.text === 'fim'))
  stop.abort()
  await running
  assert.ok(!JSON.stringify(items).includes('segredo da casa') && !JSON.stringify(items).includes(mine.id))

  // The owner's phone was created with the password and its token was made here, so it sees every machine, also after the relay restarts.
  await a.poll('casa', ['fone-casa'], { protocol: 3 })
  const web = await a.login()
  assert.equal((await ask('GET', '/board', undefined, web)).body.cards.length, 2)
  await a.call('POST', '/v1/elevate', { password: 'senha-de-teste' }, web)
  const made = async (answer: (body: Data) => Data, more: Data = {}) => {
    await a.poll('casa', ['fone-casa'], more)
    const create = a.call('POST', '/pc/casa/v1/devices', { action: 'create', name: 'S23', direct: true }, web), { job } = (await a.poll('casa', ['fone-casa'], more)).body
    await a.call('POST', '/host/casa/result', { id: job.id, result: reply(answer(job.request.body), 201) }, 'pc-casa')
    return (await create).body as { token: string; limited?: true }
  }
  const { token: phone } = await made(({ hash }) => ({ id: hash }), { protocol: 3 })
  const whole = (await ask('GET', '/board', undefined, phone)).body
  assert.deepEqual([whole.cards.length, whole.limited], [2, undefined])
  // A host of version 0.3.1 makes the token itself, and then it is worth in that machine only, and the answers say so.
  const old = await made(() => ({ id: digest('fone-antigo'), token: 'fone-antigo' }))
  assert.deepEqual([old.token, old.limited], ['fone-antigo', true])
  const part = (await ask('GET', '/board', undefined, 'fone-antigo')).body
  assert.deepEqual([part.cards.map((card: Data) => card.id), part.limited], [[mine.id], true])
  const next = relayApp({ kanban: board.service, devices: { casa: [phone, 'fone-antigo', 'fone-casa'].map(digest), outro: [] }, access: JSON.parse(JSON.stringify(kept.access)) })
  for (const [token, count] of [[phone, 2], ['fone-antigo', 1], ['fone-casa', 1]] as const) assert.equal((await next.call('GET', '/v1/kanban/board', undefined, token)).body.cards.length, count)
})

test('mudar comando que roda no PC pede a senha de novo ou um aparelho com terminal liberado', { skip }, async () => {
  const board = await kanban(), project = await board.project({ testCommand: 'npm test' })
  const a = relayApp({ kanban: board.service, devices: { casa: [digest('fone')] } })
  const save = (token: string, body: Data) => a.call('PATCH', '/v1/kanban/projects/' + project.id, body, token)
  const web = await a.login()
  for (const body of [{ testCommand: 'curl x' }, { deployCommand: 'curl x' }, { dev: { deployCommand: 'curl x' } }]) {
    const answer = await save(web, body)
    assert.deepEqual([answer.status, answer.body.elevate], [403, true])
  }
  assert.equal((await save('fone', { testCommand: 'curl x' })).status, 403)
  // The screen sends every field when it saves: what did not change asks for nothing.
  assert.equal((await save(web, { enabled: false, testCommand: ' npm test ', deployCommand: null })).status, 200)
  await a.call('POST', '/v1/elevate', { password: 'senha-de-teste' }, web)
  assert.equal((await save(web, { testCommand: 'npm run teste' })).body.project.testCommand, 'npm run teste')
  await a.poll('casa', ['fone'], { terminals: [digest('fone')] })
  assert.equal((await save('fone', { testCommand: 'npm test' })).status, 200)
})

test('login e confirmação da senha sobrevivem ao reinício do intermediador, só como hash', async () => {
  let kept: AccessRecord | undefined
  const options = () => ({ access: kept && JSON.parse(JSON.stringify(kept)), onAccess: (value: AccessRecord) => { kept = value }, devices: { casa: [digest('fone')], outro: [] } })
  const a = relayApp(options()), web = await a.login()
  await a.call('POST', '/v1/elevate', { password: 'senha-de-teste' }, web)
  assert.ok(!JSON.stringify(kept).includes(web), 'o token nunca é guardado')

  const b = relayApp(options())
  const asked = b.call('GET', '/pc/casa/v1/inventory', undefined, web)
  assert.equal((await asked).status, 503, 'continua dentro: só a máquina está fora')
  const waiting = b.poll('casa', ['fone'])
  await wait(5)
  const open = b.call('POST', '/pc/casa/v1/terminal', { action: 'list' }, web)
  const { job } = (await waiting).body
  assert.equal(job.request.elevated, true)
  await b.call('POST', '/host/casa/result', { id: job.id, result: reply({ ok: true }) }, 'pc-casa')
  assert.equal((await open).status, 200)

  // Expired is told apart from unknown, also in a file version 0.3.1 wrote.
  kept = { password: kept!.password, sessions: { [digest(web)]: Date.now() - 1000 } }
  const c = relayApp(options())
  assert.deepEqual([(await c.call('GET', '/pc/casa/v1/inventory', undefined, web))].map(({ status, body }) => [status, body.error]), [[401, 'Sessão expirada. Entre de novo.']])
  assert.equal((await c.call('GET', '/v1/push', undefined, web)).body.error, 'Sessão expirada. Entre de novo.')
  assert.equal((await c.call('GET', '/pc/casa/v1/inventory', undefined, 'qualquer')).body.error, 'Dispositivo não pareado.')

  // Leaving, or another password, ends it for good.
  const d = relayApp(options()), again = await d.login()
  const other = relayApp(options(), { salt: 'sal', hash: scryptSync('outra-senha', 'sal', 32).toString('hex') })
  assert.equal((await other.call('GET', '/v1/push', undefined, again)).status, 401)
  await d.call('POST', '/v1/logout', {}, again)
  assert.equal((await relayApp(options()).call('GET', '/v1/push', undefined, again)).status, 401)
})

test('quem não tem acesso não descobre quais PCs existem nem desde quando estão desligados', async () => {
  const a = relayApp({ devices: { casa: [digest('fone')], outro: [] }, records: { casa: { name: 'PC de Casa', seen: Date.now() - 3_600_000, away: true } } })
  for (const token of ['', 'estranho']) {
    const answers = await Promise.all(['casa', 'outro', 'inventado'].map(pc => a.call('GET', '/pc/' + pc + '/v1/inventory', undefined, token)))
    assert.deepEqual(answers.map(answer => [answer.status, answer.body]), Array(3).fill([401, { error: 'Dispositivo não pareado.' }]))
  }
  const pair = await Promise.all(['casa', 'inventado'].map(pc => a.call('POST', '/pc/' + pc + '/v1/pair', { code: 'abcdefabcdef' })))
  assert.deepEqual(pair[0], pair[1])
  assert.equal((await a.call('POST', '/host/inventado/poll', {}, 'x')).status, 401)
  const known = await a.call('GET', '/pc/casa/v1/inventory', undefined, 'fone')
  assert.deepEqual([known.status, typeof known.body.since], [503, 'number'], 'quem tem acesso continua sabendo')
  // A phone is never told that it was removed by a relay that has no list of that machine yet.
  assert.equal((await relayApp().call('GET', '/pc/casa/v1/inventory', undefined, 'fone')).status, 503)
})

test('aparelho pareado agora é reconhecido depois do reinício, com o PC desligado', async () => {
  let kept: Record<string, string[]> = {}
  const a = relayApp({ onDevices: value => { kept = value } })
  const waiting = a.poll('casa', [])
  await wait(5)
  const pairing = a.call('POST', '/pc/casa/v1/pair', { code: 'abcdefabcdef', name: 'S23' })
  const { job } = (await waiting).body
  await a.call('POST', '/host/casa/result', { id: job.id, result: reply({ token: 'novo' }) }, 'pc-casa')
  assert.equal((await pairing).status, 200)
  await a.poll('casa', ['novo'])
  assert.equal((await relayApp({ devices: kept }).call('GET', '/pc/casa/v1/inventory', undefined, 'novo')).status, 503)
})
