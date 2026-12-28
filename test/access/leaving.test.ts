import assert from 'node:assert/strict'
import { createECDH, randomBytes } from 'node:crypto'
import { after, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { issueActivation } from '../../src/access/accounts.ts'
import { createDirectory } from '../../src/access/directory.ts'
import { digest, type Data } from '../../src/common.ts'
import { createPush } from '../../src/push.ts'
import { hostApp, until } from '../host-app.ts'
import { database, skip, startPostgres, stopCluster } from '../kanban/support.ts'
import { PASSWORD, webPassword } from '../people.ts'
import { addUser, folder, world, type World } from './world.ts'

await startPostgres()
after(stopCluster)

const STRONG = 'girafa-telhado-martelo-9', OTHER = 'canoa-bigorna-violeta-4', DAY = 86_400_000
const send = (a: World, method: string, path: string, token = '', body?: Data, more: Data = {}) => a.call(method, '/v1/' + path, body, token, { origin: 'https://otg.exemplo.com', ...more })
async function admin(a: World) { const token = await a.login(); await a.elevate(token); return token }
async function second(a: World) { const id = await addUser(a.directory!, 'admin', { name: 'Bia' }), token = await a.enter('bia'); await a.elevate(token); return { id, token } }
const pair = async (a: World, app: ReturnType<typeof hostApp>, name: string) => (await a.call('POST', '/pc/casa/v1/pair', { code: app.store.issuePairing(), name })).body as { token: string; pending?: boolean }
const tokenOf = (url: string) => url.split('/convite/')[1]

for (const [how, leave] of [['desativado', { state: 'disabled' }], ['rebaixado', { role: 'dev' }], ['removido', undefined]] as const) {
  test('o celular pareado por código sai com o dono ' + how + ': não vira de outro administrador, nem na rede local', { skip }, async () => {
    const app = hostApp(), a = await world()
    try {
      await a.connect(app)
      const owner = a.directory!.owner()!.id, phone = (await pair(a, app, 'Fone do dono')).token
      assert.equal((await send(a, 'GET', 'me', phone)).body.user.id, owner)
      const bia = await second(a), row = app.store.create('geral', 'antigravity', 'Assunto da Bia', null, null, { owner: bia.id, kind: 'general' })
      app.store.append(row.id, 'user', 'palavra rara')
      app.store.onSession(row.id)
      const reads = async () => (await a.call('GET', '/pc/casa/v1/sessions/' + row.id, undefined, phone)).status
      assert.equal(await reads(), 404)
      assert.equal((await send(a, leave ? 'PATCH' : 'DELETE', 'users/' + owner, bia.token, leave)).status, 200)
      assert.deepEqual([(await send(a, 'GET', 'me', phone)).status, (await a.call('GET', '/pc/casa/v1/inventory', undefined, phone)).status, await reads()], [401, 401, 401])
      await until(() => !app.store.authorized(phone))
      assert.equal((await app.host.handle({ method: 'GET', path: '/v1/inventory', token: phone })).status, 401)
      // One paired from now on is of whoever is here.
      const next = (await pair(a, app, 'Fone da Bia'))
      if (how === 'removido') assert.equal((await send(a, 'GET', 'me', next.token)).body.user.id, bia.id)
    } finally { await a.close(); app.close() }
  })
}

test('com a máquina fora do ar, o aparelho de quem saiu não abre mais nada, atravessa o reinício assim, e a máquina o esquece ao voltar', { skip }, async () => {
  const app = hostApp(), phone = app.store.pair(app.store.issuePairing(), 'Antigo'), kept: Data = { devices: { casa: [digest(phone)] } }
  let a = await world({ kept })
  const owner = a.directory!.owner()!.id, bia = await second(a)
  assert.equal((await send(a, 'GET', 'me', phone)).body.user.id, owner, 'o de antes das contas é do primeiro administrador')
  assert.deepEqual([kept.access.credentials[digest(phone)].user, kept.access.owners], [owner, []], 'fica escrito, e a 0.3.1 não o lê como criado com a senha')
  assert.equal((await send(a, 'PATCH', 'users/' + owner, bia.token, { state: 'disabled' })).status, 200)
  assert.equal((await send(a, 'PATCH', 'users/' + owner, bia.token, { state: 'active' })).status, 200)
  assert.equal((await send(a, 'GET', 'me', phone)).status, 401, 'reativar a pessoa não ressuscita o aparelho')
  await a.close()
  a = await world({ databaseUrl: a.url, kept })
  try {
    assert.equal((await send(a, 'GET', 'me', phone)).status, 401)
    await a.connect(app)
    await until(() => !app.store.authorized(phone))
  } finally { await a.close(); app.close() }
})

test('o aparelho aprovado age por quem o aprovou, e aparece onde essa pessoa está conectada', { skip }, async () => {
  const app = hostApp(), a = await world()
  try {
    await a.connect(app)
    const bia = await second(a)
    await until(() => app.store.setting('approvePairing') === '1')
    const phone = await pair(a, app, 'Tablet')
    assert.equal(phone.pending, true)
    assert.equal((await a.call('POST', '/pc/casa/v1/devices', { action: 'approve', device: digest(phone.token) }, bia.token)).status, 200)
    assert.equal((await send(a, 'GET', 'me', phone.token)).body.user.id, bia.id)
    assert.equal((await send(a, 'GET', 'users', phone.token)).status, 403, 'continua sem as rotas de conta')
    const mine = (await send(a, 'GET', 'me/logins', bia.token)).body.items.find((item: Data) => item.kind === 'device')
    assert.deepEqual([mine.name, mine.machine], ['Tablet', 'casa'])
    assert.equal((await send(a, 'DELETE', 'me/logins/' + mine.id, bia.token)).status, 200)
    assert.deepEqual([(await send(a, 'GET', 'me', phone.token)).status, app.store.authorized(phone.token)], [401, false])
  } finally { await a.close(); app.close() }
})

test('duas mudanças juntas na mesma pessoa valem as duas: renomear não desfaz desativar, rebaixar nem o convite aceito', { skip }, async () => {
  const a = await world()
  try {
    const ana = await admin(a), bia = await second(a)
    for (let i = 0; i < 6; i++) {
      const [off, down] = [await addUser(a.directory!, 'dev', { name: 'Off' + i }), await addUser(a.directory!, 'admin', { name: 'Down' + i })]
      const answers = await Promise.all([
        send(a, 'PATCH', 'users/' + off, ana, { state: 'disabled' }), send(a, 'PATCH', 'users/' + off, bia.token, { name: 'Novo nome' }),
        send(a, 'PATCH', 'users/' + down, ana, { role: 'sales' }), send(a, 'PATCH', 'users/' + down, bia.token, { name: 'Outro nome' }),
      ])
      assert.deepEqual(answers.map(item => item.status), [200, 200, 200, 200])
      const [x, y] = [a.directory!.user(off)!, a.directory!.user(down)!]
      assert.deepEqual([x.name, x.state, y.name, y.role], ['Novo nome', 'disabled', 'Outro nome', 'sales'])
    }
    const made = await send(a, 'POST', 'users', ana, { name: 'Rui', email: 'rui', role: 'dev', groups: [], grants: [] }), { id } = made.body.user
    let answer: Data | undefined
    const accepted = send(a, 'POST', 'invite', '', { token: tokenOf(made.body.inviteUrl), password: STRONG }).then(value => { answer = value })
    const edits: Promise<Data>[] = []
    while (!answer && edits.length < 400) { edits.push(send(a, 'PATCH', 'users/' + id, ana, { name: 'Rui Costa' })); await wait(3) }
    await accepted
    await Promise.all(edits)
    assert.deepEqual([answer!.status, a.directory!.user(id)!.state, (await send(a, 'POST', 'login', '', { email: 'rui', password: STRONG })).status], [200, 'active', 200])
  } finally { await a.close() }
})

test('quem lê um convite sem parar não devolve à memória uma conta que acabou de ser desativada', { skip }, async () => {
  const a = await world()
  try {
    const ana = await admin(a), made = await send(a, 'POST', 'users', ana, { name: 'Rui', email: 'rui', role: 'dev', groups: [], grants: [] }), token = tokenOf(made.body.inviteUrl)
    let on = true
    const readers = [0, 1].map(async i => { while (on) assert.equal((await send(a, 'POST', 'invite', '', { token }, { ip: '198.51.100.' + i })).status, 200) })
    // The reading of everything still exists, for what another process changes.
    const refreshing = (async () => { while (on) await a.directory!.refresh() })()
    for (let i = 0; i < 25; i++) {
      const id = await addUser(a.directory!, 'admin', { name: 'Eva' + i })
      await a.directory!.change(query => query("update access.users set state = 'disabled' where tenant_id = $1 and id = $2", [id]))
      for (let j = 0; j < 5; j++) { assert.equal(a.directory!.user(id)!.state, 'disabled', 'rodada ' + i); await wait(2) }
    }
    on = false
    await Promise.all([...readers, refreshing])
  } finally { await a.close() }
})

test('senhas erradas de fora não trancam o dono: na rede de sempre ele entra na hora, numa nova espera a vez, e os administradores são avisados', { skip }, async () => {
  const a = await world()
  try {
    await send(a, 'POST', 'logout', await a.login())
    const guess = (i: number) => send(a, 'POST', 'login', '', { password: 'errada' }, { ip: '198.51.100.' + i })
    for (let i = 0; i < 21; i++) assert.equal((await guess(i)).status, 401)
    // Two more guesses wait for their turn. The order of the answers tells who waited, however slow the machine is.
    let refused = 0
    const flood = [30, 31].map(i => guess(i).then(answer => { refused++; return answer })), enter = async (ip: string) => { const { status } = await send(a, 'POST', 'login', '', { password: PASSWORD }, { ip }); return { status, after: refused } }
    const known = await enter('203.0.113.7')
    assert.ok(known.status === 200 && known.after < 2, 'saiu da conta, e a rede continua conhecida')
    assert.deepEqual(await enter('192.0.2.50'), { status: 200, after: 2 })
    assert.deepEqual((await Promise.all(flood)).map(answer => answer.status), [401, 401])
    const told = a.told.filter(item => item.title === 'Tentativas de entrar')
    assert.deepEqual([told.length, told[0].body, a.gets(told[0])], [1, 'Muitas senhas erradas para Administrador, de vários endereços. Se não é você, ligue o segundo fator.', ['Administrador']])
  } finally { await a.close() }
})

test('a ativação só conta erros do próprio endereço: estranhos não impedem o dono de usar o código certo', { skip }, async () => {
  const databaseUrl = await database(), a = await world({ databaseUrl, password: null }), installer = createDirectory({ databaseUrl })
  await installer.open()
  try {
    const { code } = await issueActivation(installer)
    for (let i = 0; i < 30; i++) await send(a, 'POST', 'setup', '', { code: 'x' }, { ip: '198.51.100.' + i })
    assert.equal((await send(a, 'POST', 'setup', '', { organization: 'Loja', name: 'Ana', email: 'ana', password: STRONG, code })).status, 200)
    const tries = []
    for (let i = 0; i < 7; i++) tries.push((await send(a, 'POST', 'setup', '', { code: 'x' }, { ip: '192.0.2.1' })).status)
    assert.equal(tries.at(-1), 429, 'de um endereço só, espera')
  } finally { await installer.close(); await a.close() }
})

test('o link de recuperação encerra os aparelhos; trocar a senha os mantém, ou encerra se a pessoa pedir', { skip }, async () => {
  const app = hostApp(), a = await world()
  try {
    await a.connect(app)
    const ana = await admin(a), bia = await second(a), dev = await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{}] }), davi = await a.enter('davi')
    await a.elevate(davi)
    const create = async (token: string) => (await a.call('POST', '/pc/casa/v1/devices', { action: 'create', name: 'Fone', direct: true }, token)).body.token as string
    const works = async (token: string) => (await a.call('GET', '/pc/casa/v1/inventory', undefined, token)).status
    const recover = async (id: string) => { const link = await send(a, 'POST', 'users/' + id + '/invite', ana, {}); return (await send(a, 'POST', 'invite', '', { token: tokenOf(link.body.inviteUrl), password: STRONG })).body.token as string }
    const [his, hers] = [await create(davi), await create(bia.token)]
    assert.deepEqual([await works(his), await works(hers)], [200, 200])
    const [again, back] = [await recover(dev), await recover(bia.id)]
    assert.deepEqual([await works(his), await works(hers), await works(again)], [401, 401, 200])
    await until(() => !app.store.authorized(hers))

    const [stays, goes] = [await create(again), await create(back)]
    assert.equal((await send(a, 'POST', 'me/password', again, { current: STRONG, next: OTHER })).status, 200)
    assert.equal((await send(a, 'POST', 'me/password', back, { current: STRONG, next: OTHER, devices: true })).status, 200)
    assert.deepEqual([await works(stays), await works(goes), await works(again), await works(back)], [200, 401, 200, 200])
  } finally { await a.close(); app.close() }
})

test('o navegador de um login esquecido ou de antes da troca de senha não recebe mais aviso; o do login atual recebe', { skip }, async () => {
  const place = folder(), sent: string[] = [], request = (async (url: string) => { sent.push(url); return { status: 201 } }) as never, open = () => createPush(place.file('push.json'), request, 5)
  const subscribe = (name: string) => {
    const pair = createECDH('prime256v1')
    pair.generateKeys()
    return { action: 'subscribe', subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/' + name, keys: { p256dh: pair.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') } } }
  }
  const first = await world({ options: { push: open() } })
  for (const name of ['reinicio', 'em-uso']) await send(first, 'POST', 'push', await first.login(), subscribe(name))
  const kept: Data = JSON.parse(JSON.stringify(first.kept)), old = Object.values(kept.access.credentials) as Data[]
  await first.close()
  // Nobody used that login for eight days, and the relay started again.
  for (const key of ['createdAt', 'seenAt', 'expiresAt']) old[0][key] -= 8 * DAY
  kept.access.sessions = {}
  const push = open(), a = await world({ databaseUrl: first.url, kept, options: { push } })
  try {
    const rings = async () => {
      sent.length = 0
      push.notify({ title: { text: 'Pergunta' }, body: { text: 'em {{machine}}', params: { machine: 'Casa' } }, tag: 't' + Math.random(), hash: '#/', to: { machine: 'casa', session: { owner: a.directory!.owner()!.id, general: true } } })
      await wait(60)
      return sent.map(url => url.split('/').at(-1)).sort()
    }
    const mine = await a.login()
    assert.deepEqual(await rings(), ['em-uso'], 'o login foi esquecido, e o navegador dele com ele')
    await send(a, 'POST', 'push', mine, subscribe('atual'))
    push.handle({ method: 'POST', path: '/v1/push', token: '', body: subscribe('sem-login') })
    assert.deepEqual(await rings(), ['atual', 'em-uso', 'sem-login'])
    assert.equal((await send(a, 'POST', 'me/password', mine, { current: PASSWORD, next: STRONG })).status, 200)
    assert.deepEqual(await rings(), ['atual'])
  } finally { await a.close(); place.remove() }
})

test('sem identity.json e com o banco fora, o que já teve contas espera o banco: a senha antiga não volta a valer', { skip }, async () => {
  const place = folder(), file = place.file('identity.json'), kept: Data = {}, a = await world({ file, kept })
  await a.login()
  await a.close()
  place.remove()
  const away = createDirectory({ databaseUrl: 'postgres://ninguem@127.0.0.1:1/nada', file, password: webPassword })
  const b = await world({ accounts: false, kept, options: { directory: away } })
  assert.equal((await send(b, 'POST', 'login', '', { password: PASSWORD })).status, 503)
  await b.close()
  // Coming from 0.3.1 there never were accounts, and the owner still enters.
  const c = await world({ accounts: false, options: { directory: createDirectory({ databaseUrl: 'postgres://ninguem@127.0.0.1:1/nada', file, password: webPassword }) } })
  assert.equal((await send(c, 'POST', 'login', '', { password: PASSWORD })).status, 200)
  await c.close()
})

test('máquina removida com o banco fora e cadastrada de novo com o mesmo código não nasce com os acessos da antiga', { skip }, async () => {
  const place = folder(), a = await world({ registry: place.file('hosts.json') })
  try {
    const ana = await admin(a), make = (id = 'nova') => send(a, 'POST', 'machines', ana, { id, name: 'Nova', role: 'dev' })
    await make()
    const id = await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{ machine: 'nova' }] }), { writable } = a.directory!
    assert.equal((await make()).status, 409)
    assert.ok(a.directory!.reach(id, 'nova'), 'um código repetido não tira o acesso da que existe')
    a.directory!.writable = () => false
    assert.equal((await send(a, 'DELETE', 'machines/nova', ana)).status, 200)
    a.directory!.writable = writable
    assert.equal((await make()).status, 201)
    assert.equal(a.directory!.reach(id, 'nova'), undefined)
  } finally { await a.close(); place.remove() }
})
