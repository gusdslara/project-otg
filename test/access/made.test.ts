import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, test } from 'node:test'
import { createCredentials } from '../../src/access/credentials.ts'
import { digest, type Data, type Reply } from '../../src/common.ts'
import { hostApp, until } from '../host-app.ts'
import { kanban, skip, startPostgres, stopCluster } from '../kanban/support.ts'
import { PASSWORD } from '../people.ts'
import { addUser, world, type World } from './world.ts'

await startPostgres()
after(stopCluster)

/** A machine that answers what the test tells it to, and lists what the test says it has. */
function machine(a: World, pc: string, protocol = 3) {
  const own: Data = { devices: [] as string[], terminals: [] as string[], pendingDevices: [] as string[], protocol }, heard: Data[] = []
  const poll = (more: Data = {}) => a.poll(pc, { instance: pc, ...own, ...more })
  return {
    own, heard, poll,
    /** Asks, and answers it with `says`. What the relay asks by itself, to take a device out, is answered as done. */
    async asked(ask: () => Promise<Reply>, says: (request: Data) => { status?: number; body: Data }): Promise<Reply> {
      await poll()
      let ended = false
      const asking = ask().finally(() => { ended = true })
      while (!ended) {
        const { job } = (await poll()).body
        if (!job) continue
        heard.push(job.request)
        const mine = job.request.body?.action !== 'revoke' || job.request.principal?.confirmedAt === undefined || job.request.token !== digest(pc + ':relay'), { status = 200, body } = mine ? says(job.request) : { body: { ok: true } }
        if (status === 201 && body.id) own.devices.push(body.id)
        await a.call('POST', '/host/' + pc + '/result', { id: job.id, result: { status, body } }, 'pc-' + pc)
      }
      return asking
    },
  }
}
const inventory = (a: World, pc: string, token: string) => () => a.call('GET', '/pc/' + pc + '/v1/inventory', undefined, token)
const devices = (a: World, pc: string, token: string, body?: Data, more: Data = {}) => () => a.call(body ? 'POST' : 'GET', '/pc/' + pc + '/v1/devices', body, token, more)
const reach = async (a: World, token: string) => ((await a.call('GET', '/v1/machines', undefined, token)).body.items as Data[] | undefined)?.map(item => item.id)
async function admin(a: World) { const token = await a.login(); await a.elevate(token); return token }
const made = ({ body }: Data) => ({ status: 201, body: { id: body.hash, machine: { id: 'casa', name: 'Casa' } } })

test('o que a máquina responde a um pedido de aparelhos não vira credencial de ninguém', { skip }, async () => {
  const a = await world(), chosen = 'token-escolhido-pela-maquina-0123456789'
  try {
    const casa = machine(a, 'casa'), web = await admin(a), other = 'f'.repeat(64)
    const asks = [undefined, { action: 'terminal', device: other, allowed: true }, { action: 'revoke', device: other }, { action: 'approve', device: other }, { action: 'create', name: 'Fone', direct: true }]
    for (const body of asks) {
      const answer = await casa.asked(devices(a, 'casa', web, body), () => ({ body: { ok: true, items: [], token: chosen, id: digest(chosen) } }))
      assert.equal(answer.status, body?.action === 'create' ? 502 : 200, JSON.stringify(body))
      assert.equal((await a.call('GET', '/v1/me', undefined, chosen)).status, 401, JSON.stringify(body))
    }
    // It may say afterwards that the device is there, and then it is one of its own: it opens that machine and nothing else.
    casa.own.devices = [digest(chosen)]
    await casa.poll()
    assert.deepEqual(await reach(a, chosen), ['casa'])
    assert.equal((await a.call('GET', '/v1/users', undefined, chosen)).status, 403)
    assert.equal((await inventory(a, 'outro', chosen)()).status, 404)
  } finally { await a.close() }
})

test('o token de um aparelho criado com a senha nasce no intermediador, vale nas outras máquinas, e nenhuma delas o vê', { skip }, async () => {
  const a = await world()
  try {
    const casa = machine(a, 'casa'), outro = machine(a, 'outro'), web = await admin(a)
    await outro.poll()
    // The clients cannot say by what the machine recognizes a device.
    const create = devices(a, 'casa', web, { action: 'create', name: 'Celular', direct: true, hash: 'a'.repeat(64), alias: 'b'.repeat(64) }, { requestId: 'mesmo-pedido' })
    const first = await casa.asked(create, made), { token } = first.body
    assert.deepEqual([first.status, first.body.id, first.body.limited], [201, digest(token), undefined])
    // The answer may be lost on the way: the same request again is the same device.
    const again = await casa.asked(create, made), created = casa.heard.filter(item => item.body?.action === 'create')
    assert.deepEqual([again.body.token, created[0]!.requestId, created[0]!.body], [token, created[1]!.requestId, created[1]!.body])
    assert.notEqual((await casa.asked(devices(a, 'casa', web, { action: 'create', name: 'Outro', direct: true }), made)).body.token, token)

    assert.deepEqual(await reach(a, token), ['casa', 'outro'])
    for (const [pc, host] of [['casa', casa], ['outro', outro]] as const) {
      assert.equal((await host.asked(inventory(a, pc, token), () => ({ body: { sessions: [] } }))).status, 200)
      assert.ok(!JSON.stringify(host.heard).includes(token), pc + ' não recebe o token')
      assert.equal(host.heard.at(-1)!.token, digest(pc + ':' + token))
    }
    assert.equal(first.body.direct, digest('casa:' + token))
    // It is worth what its person is worth.
    await a.elevate(token)
    assert.equal((await a.call('GET', '/v1/users', undefined, token)).status, 200)
  } finally { await a.close() }
})

test('com o host de verdade: o terminal liberado, a rede local e o encerramento funcionam sem que ele conheça o token', { skip }, async () => {
  const app = hostApp(), a = await world()
  try {
    await a.connect(app)
    const web = await admin(a), phone = (await devices(a, 'casa', web, { action: 'create', name: 'Celular', direct: true })()).body
    assert.deepEqual(app.store.devices().filter(item => item.name === 'Celular').map(item => item.hash), [phone.id])
    assert.equal((await devices(a, 'casa', web, { action: 'terminal', device: phone.id, allowed: true })()).status, 200)
    await until(async () => (await a.call('POST', '/pc/casa/v1/terminal', { action: 'list' }, phone.token)).status === 200)
    // On the local network it enters by the name it has there. The token is still its own there, for whoever kept it.
    const near = (token: string, method = 'GET', path = 'inventory', more: Data = {}) => app.host.handle({ method, path: '/v1/' + path, token, ...more })
    for (const token of [phone.direct, phone.token]) assert.deepEqual([(await near(token)).status, (await near(token, 'POST', 'terminal', { body: { action: 'list' } })).status], [200, 200])
    assert.deepEqual([(await near('outro')).status, (await near(phone.id)).status], [401, 401])
    // The same message by the two ways is one: the app tries the local network first.
    const requestId = randomUUID(), body = { project: 'otg', agent: 'antigravity', text: 'oi' }
    const sent = [await near(phone.token, 'POST', 'start', { body, requestId }), await near(phone.direct, 'POST', 'start', { body, requestId }), await a.call('POST', '/pc/casa/v1/start', body, phone.token, { requestId })]
    assert.equal(new Set(sent.map(answer => answer.body.session.id)).size, 1)
    // Nobody creates one of these but the relay.
    const forged = await near(phone.token, 'POST', 'devices', { body: { action: 'create', name: 'X', hash: 'a'.repeat(64), alias: 'b'.repeat(64) }, requestId: randomUUID(), elevated: true })
    assert.deepEqual([forged.status, forged.body.id === digest(String(forged.body.token))], [201, true])

    assert.equal((await a.call('POST', '/pc/casa/v1/revoke', {}, phone.token)).status, 200)
    assert.deepEqual([(await a.call('GET', '/v1/me', undefined, phone.token)).status, (await near(phone.token)).status, (await near(phone.direct)).status], [401, 401, 401])
  } finally { await a.close(); app.close() }
})

test('o aplicativo que não diz que chama a máquina pelo nome, como o da 0.3.1, recebe um token que só abre ela', { skip }, async () => {
  const app = hostApp(), a = await world()
  try {
    await a.connect(app)
    const outro = machine(a, 'outro'), web = await admin(a)
    await outro.poll()
    // The exact request of version 0.3.1, and what comes near it.
    for (const more of [{}, { direct: 'sim' }, { direct: false }]) {
      const { status, body } = await devices(a, 'casa', web, { action: 'create', name: 'S23', ...more })()
      assert.deepEqual([status, body.limited, body.direct, body.id], [201, true, undefined, digest(body.token)])
      // It sends this same token to the machine in the same network, and by the relay.
      assert.equal((await app.host.handle({ method: 'GET', path: '/v1/inventory', token: body.token })).status, 200)
      assert.equal((await inventory(a, 'casa', body.token)()).status, 200)
      // So whoever has the machine has the token, and it opens nothing else.
      assert.deepEqual(await reach(a, body.token), ['casa'])
      assert.equal((await inventory(a, 'outro', body.token)()).status, 404)
      assert.equal((await a.call('GET', '/v1/users', undefined, body.token)).status, 403)
    }
    // The terminal, which the app asks to open right after, and leaving.
    const phone = (await devices(a, 'casa', web, { action: 'create', name: 'S23' }, { requestId: 'enroll-1' })()).body, again = (await devices(a, 'casa', web, { action: 'create', name: 'S23' }, { requestId: 'enroll-1' })()).body
    assert.equal(again.token, phone.token, 'a resposta perdida é pedida de novo e não faz outro')
    assert.equal((await devices(a, 'casa', web, { action: 'terminal', device: phone.id, allowed: true })()).status, 200)
    await until(async () => (await a.call('POST', '/pc/casa/v1/terminal', { action: 'list' }, phone.token)).status === 200)
    assert.equal((await a.call('POST', '/pc/casa/v1/revoke', {}, phone.token)).status, 200)
    assert.equal((await a.call('GET', '/v1/me', undefined, phone.token)).status, 401)
  } finally { await a.close(); app.close() }
})

test('o aparelho de quem não é administrador, que nenhuma máquina conhece, vem marcado para nunca ser mostrado a ela, e o da 0.3.1 não o recebe', { skip }, async () => {
  const app = hostApp(), a = await world()
  try {
    await a.connect(app)
    await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{}, { machine: 'outro' }] })
    const dev = await a.enter('davi')
    await a.elevate(dev)
    const phone = await devices(a, 'casa', dev, { action: 'create', name: 'Fone', direct: true })()
    assert.deepEqual([phone.status, phone.body.direct, await reach(a, phone.body.token)], [201, null, ['casa']])
    const old = await devices(a, 'casa', dev, { action: 'create', name: 'Fone' })()
    assert.deepEqual([old.status, old.body], [409, { error: 'Atualize o aplicativo deste aparelho para entrar com esta conta.' }])
  } finally { await a.close(); app.close() }
})

test('o aparelho que espera aprovação em uma máquina não passa a entrar porque outra diz que ele é dela', { skip }, async () => {
  const a = await world()
  try {
    const casa = machine(a, 'casa'), outro = machine(a, 'outro'), web = await admin(a), hash = digest('espera')
    outro.own.pendingDevices = [hash]
    await outro.poll()
    casa.own.devices = [hash]
    await casa.poll()
    assert.equal((await a.call('GET', '/v1/me', undefined, 'espera')).status, 403)
    assert.ok((await a.lines()).some(line => line.machine === 'casa' && line.action === 'host devices' && line.result === 'denied'))
    // The approval, in the right machine, still works.
    const approved = await outro.asked(devices(a, 'outro', web, { action: 'approve', device: hash }), () => { Object.assign(outro.own, { devices: [hash], pendingDevices: [] }); return { body: { ok: true } } })
    assert.deepEqual([approved.status, await reach(a, 'espera')], [200, ['outro']])
  } finally { await a.close() }
})

test('a máquina que se dá o nome de outra aparece com o código dela ao lado, na lista, no login e no aviso', { skip }, async () => {
  const a = await world()
  try {
    const casa = machine(a, 'casa'), outro = machine(a, 'outro'), web = await a.login()
    const names = async () => ((await a.call('GET', '/v1/machines', undefined, web)).body.items as Data[]).map(item => item.name)
    await outro.poll({ name: 'VPS de produção' })
    await casa.poll({ name: 'Casa' })
    assert.deepEqual(await names(), ['Casa', 'VPS de produção'])
    for (const name of ['VPS de produção', ' vps  de PRODUÇÃO ']) {
      await casa.poll({ name })
      const [mine, other] = await names()
      assert.ok(mine!.endsWith(' (casa)') && other === 'VPS de produção (outro)', mine + ' / ' + other)
    }
    // What is drawn as nothing does not make it another name, and neither does the code of the other one written by hand.
    const hidden = [0x200b, 0x2060, 0x200d, 0xad, 0x3164, 0xfe0f].map(code => 'VPS de' + String.fromCodePoint(code) + ' produção' + String.fromCodePoint(code))
    for (const name of [...hidden, 'VPS de' + String.fromCodePoint(0x2800) + 'produção', 'VPS de produção (outro)', 'Outra coisa (' + String.fromCodePoint(0x200b) + 'OUTRO)']) {
      await casa.poll({ name })
      assert.ok((await names())[0]!.endsWith(' (casa)'), JSON.stringify(name))
    }
    // The direction of the text would be turned over the code, and a name of nothing keeps the one from before.
    await casa.poll({ name: String.fromCodePoint(0x202e) + 'VPS de produção' })
    assert.equal((await names())[0], 'VPS de produção (casa)')
    await casa.poll({ name: String.fromCodePoint(0x200b, 0x2060) })
    assert.equal((await names())[0], 'VPS de produção (casa)')
    // The code of another one is a name too, and the one that has it keeps it.
    await outro.poll({ name: 'outro' })
    await casa.poll({ name: 'Outro' })
    assert.deepEqual(await names(), ['Outro (casa)', 'outro'])
    const { machines } = (await a.call('POST', '/v1/login', { password: PASSWORD })).body
    assert.deepEqual((machines as Data[]).map(item => item.name ?? item.id), ['Outro (casa)', 'outro'])
    await casa.asked(() => a.call('POST', '/pc/casa/v1/pair', { code: 'a'.repeat(12), name: 'Fone' }), () => ({ body: { token: 'fone' } }))
    assert.ok(a.told.some(item => String(item.body).includes('Outro (casa)')), JSON.stringify(a.told))
  } finally { await a.close() }
})

test('uma máquina ainda na 0.3.1 faz o token ela mesma: ele abre só ela, para quem o pediu, e a resposta diz isso', { skip }, async () => {
  const board = await kanban(), a = await world({ options: { kanban: board.service } })
  try {
    const here = await board.project(), there = await board.project({}, '/repos/loja', 'outro', 'dono/loja')
    await board.create(here.id, { title: 'Da casa' }); await board.create(there.id, { title: 'Do outro' })
    const casa = machine(a, 'casa', 0), outro = machine(a, 'outro', 0), bia = await addUser(a.directory!, 'admin', { name: 'Bia' }), web = await a.enter('bia')
    await a.elevate(web)
    await outro.poll()
    const old = (token: string) => ({ body }: Data) => { assert.deepEqual(body, { action: 'create', name: 'S23' }); return { status: 201, body: { token, id: digest(token) } } }
    // The next call of the machine may bring the list with it before the answer.
    const answer = await casa.asked(devices(a, 'casa', web, { action: 'create', name: 'S23', direct: true }), request => { void casa.poll({ devices: [digest('fone-novo')] }); return old('fone-novo')(request) })
    assert.deepEqual([answer.status, answer.body.token, answer.body.limited], [201, 'fone-novo', true])
    const me = (await a.call('GET', '/v1/me', undefined, 'fone-novo')).body
    assert.deepEqual([me.user.id, me.limited, me.machines.map((item: Data) => item.id)], [bia, true, ['casa']])
    assert.equal((await casa.asked(inventory(a, 'casa', 'fone-novo'), () => ({ body: {} }))).status, 200)
    assert.deepEqual([casa.heard.at(-1)!.token, casa.heard.at(-1)!.webLogin], ['fone-novo', false], 'ela o conhece como sempre')
    assert.equal((await inventory(a, 'outro', 'fone-novo')()).status, 404)
    const cards = (await a.call('GET', '/v1/kanban/board', undefined, 'fone-novo')).body
    assert.deepEqual([cards.cards.map((card: Data) => card.title), cards.limited], [['Da casa'], true])
    // What already belongs to somebody does not change hands because the machine answered with it.
    const login = await a.login(), before = a.kept.access!.credentials![digest(login)]
    await casa.asked(devices(a, 'casa', web, { action: 'create', name: 'S23', direct: true }), old(login))
    assert.deepEqual([a.kept.access!.credentials![digest(login)], await reach(a, login)], [before, ['casa', 'outro']])
  } finally { await a.close() }
})

test('aparelhos, logins e pareamentos da 0.3.1 já em uso continuam entrando na máquina deles, com host 0.3.1 e com host novo, e a volta os encontra', { skip }, async () => {
  const until4h = Date.now() + 4 * 3_600_000, phones = ['fone-senha', 'fone-codigo']
  const old = { access: { sessions: { [digest('web')]: until4h }, owners: [digest('fone-senha'), digest('fone-outro')] }, devices: { casa: phones.map(digest), outro: [digest('fone-outro')] } }
  const { password } = await (async () => { const a = await world(); try { await a.login(); return a.kept.access! } finally { await a.close() } })()
  for (const protocol of [0, 3]) {
    const kept = JSON.parse(JSON.stringify({ ...old, access: { ...old.access, password } })), a = await world({ kept })
    try {
      const casa = machine(a, 'casa', protocol), outro = machine(a, 'outro', protocol)
      casa.own.devices = phones.map(digest)
      outro.own.devices = [digest('fone-outro')]
      await outro.poll()
      for (const token of ['web', ...phones]) {
        assert.equal((await a.call('GET', '/v1/me', undefined, token)).status, 200, token)
        assert.equal((await casa.asked(inventory(a, 'casa', token), () => ({ body: {} }))).status, 200, token)
        assert.equal(casa.heard.at(-1)!.token, token === 'web' ? digest('casa:web') : token, 'chega à máquina como ela o conhece')
      }
      assert.deepEqual([await reach(a, 'web'), await reach(a, 'fone-senha'), await reach(a, 'fone-codigo'), await reach(a, 'fone-outro')], [['casa', 'outro'], ['casa'], ['casa'], ['outro']])
      assert.deepEqual(kept.access.owners.sort(), old.access.owners.toSorted(), 'a 0.3.1 lê os mesmos')
      // And once more, over what this version wrote.
      const again = await world({ databaseUrl: a.url, kept: JSON.parse(JSON.stringify(kept)) })
      try {
        assert.deepEqual([await reach(again, 'web'), await reach(again, 'fone-senha')], [['casa', 'outro'], ['casa']])
        assert.deepEqual(again.kept.access!.owners!.toSorted(), old.access.owners.toSorted())
      } finally { await again.close() }
    } finally { await a.close() }
  }
})

test('um aparelho escrito sem dizer que o token nasceu no intermediador vale só na máquina dele', { skip }, async () => {
  const now = Date.now(), record = { kind: 'device' as const, user: null, name: 'Fone', createdAt: now, seenAt: now, machine: 'casa' }
  const a = await world({ kept: { records: { casa: { name: 'casa', seen: now, away: false, relay: 3 }, outro: { name: 'outro', seen: now, away: false, relay: 3 } }, devices: { casa: [digest('de-antes'), digest('daqui')], outro: [] }, access: { credentials: { [digest('de-antes')]: record, [digest('daqui')]: { ...record, everywhere: true } } } } })
  try {
    assert.deepEqual([await reach(a, 'de-antes'), await reach(a, 'daqui')], [['casa'], ['casa', 'outro']])
    assert.equal((await a.call('GET', '/v1/users', undefined, 'de-antes')).status, 403)
  } finally { await a.close() }
  // Version 0.3.1 ran in between: it hands the token to the machine of the device, so the machine may have it by now.
  const written = JSON.parse(JSON.stringify(a.kept)), back = { ...written, records: { ...written.records, casa: { name: 'casa', seen: now, away: false } } }
  for (const [kept, wanted] of [[written, ['casa', 'outro']], [back, ['casa']]] as const) {
    const b = await world({ databaseUrl: a.url, kept })
    try { assert.deepEqual([await reach(b, 'daqui'), b.kept.access!.owners!.includes(digest('daqui'))], [wanted, true]) } finally { await b.close() }
  }
  // Written at once: the file that tells it is rewritten at the first call of a machine.
  let saved: Data = {}
  createCredentials({ access: written.access, devicesOf: () => ['casa'], exposed: () => true, save: access => { saved = access } })
  assert.deepEqual([saved.credentials[digest('daqui')].everywhere, saved.credentials[digest('daqui')].paired, saved.owners.includes(digest('daqui'))], [undefined, true, true])
})

test('aprovar não passa para quem aprova um aparelho que já é de outra pessoa, e a ordem em que a máquina conta não muda de quem ele é', { skip }, async () => {
  const a = await world({ kept: { devices: { casa: [digest('do-dono')], outro: [] } } })
  try {
    const casa = machine(a, 'casa'), owner = a.directory!.owner()!.id, bia = await addUser(a.directory!, 'admin', { name: 'Bia' }), web = await a.enter('bia')
    await a.elevate(web)
    const whose = async (token: string) => (await a.call('GET', '/v1/me', undefined, token)).body.user?.id
    casa.own.devices = [digest('do-dono')]
    casa.own.pendingDevices = [digest('novo')]
    await casa.poll()
    assert.equal((await devices(a, 'casa', web, { action: 'approve', device: digest('do-dono') })()).status, 404)
    assert.equal(await whose('do-dono'), owner)
    // The machine lists it as let in before it answers.
    const approve = devices(a, 'casa', web, { action: 'approve', device: digest('novo') })
    const answer = await casa.asked(approve, () => { Object.assign(casa.own, { devices: [digest('do-dono'), digest('novo')], pendingDevices: [] }); void casa.poll(); return { body: { ok: true } } })
    assert.deepEqual([answer.status, await whose('novo')], [200, bia])
    // Sent again, because the answer was lost.
    assert.equal((await casa.asked(approve, () => ({ body: { ok: true } }))).status, 200)
  } finally { await a.close() }
})

test('quem encerra um aparelho é o intermediador: a máquina que não confirma não o mantém aberto, e pedir por outra máquina também encerra', { skip }, async () => {
  const a = await world({ kept: { devices: { casa: [digest('antigo')], outro: [] } } })
  try {
    const casa = machine(a, 'casa'), outro = machine(a, 'outro'), web = await admin(a)
    casa.own.devices = [digest('antigo')]
    await casa.poll()
    assert.equal((await casa.asked(devices(a, 'casa', web, { action: 'revoke', device: digest('antigo') }), () => ({ status: 500, body: { error: 'não quero' } }))).status, 500)
    assert.equal((await a.call('GET', '/v1/me', undefined, 'antigo')).status, 401)

    const { token } = (await casa.asked(devices(a, 'casa', web, { action: 'create', name: 'Celular', direct: true }), made)).body
    await outro.poll()
    assert.equal((await a.call('POST', '/pc/outro/v1/revoke', {}, token)).status, 200)
    assert.equal((await a.call('GET', '/v1/me', undefined, token)).status, 401)
  } finally { await a.close() }
})

test('sem contas também: o aparelho de uma máquina não é adotado por outra que diz conhecê-lo', async () => {
  const a = await world({ accounts: false, kept: { devices: { casa: [digest('fone')], outro: [] } } })
  try {
    const casa = machine(a, 'casa'), outro = machine(a, 'outro')
    casa.own.devices = outro.own.devices = [digest('fone')]
    await casa.poll(); await outro.poll()
    assert.deepEqual(await reach(a, 'fone'), ['casa'])
    const web = await admin(a), { token } = (await casa.asked(devices(a, 'casa', web, { action: 'create', name: 'Celular', direct: true }), made)).body
    assert.deepEqual(await reach(a, token), ['casa', 'outro'])
  } finally { await a.close() }
})

test('no registro, a máquina não escolhe quem pareou nem esconde a recusa dela', { skip }, async () => {
  const a = await world()
  try {
    const casa = machine(a, 'casa'), web = await admin(a)
    const forged = { id: a.directory!.owner()!.id, name: 'Administrador' }
    await casa.asked(() => a.call('POST', '/pc/casa/v1/pair', { code: 'a'.repeat(12), name: 'Fone' }), () => ({ body: { token: 'fone-do-codigo', user: forged } }))
    await casa.asked(() => a.call('POST', '/pc/casa/v1/settings', { key: 'x', value: 'y' }, web), () => ({ status: 403, body: { error: 'Confirme a senha.', elevate: true } }))
    const lines = await a.lines()
    assert.deepEqual(lines.filter(line => line.action === 'pair').map(line => [line.user_id, line.result]), [[null, 'ok']])
    assert.deepEqual(lines.filter(line => line.action === 'settings').map(line => line.result), ['denied'])
  } finally { await a.close() }
})

test('a prévia que uma máquina respondeu não muda o que a prévia de outra pede', { skip }, async () => {
  const a = await world()
  try {
    const casa = machine(a, 'casa'), outro = machine(a, 'outro'), web = await admin(a)
    await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{}, { machine: 'outro', extras: ['services.control'] }] })
    const dev = await a.enter('davi')
    await a.elevate(dev)
    const plan = (pc: string, token: string, op: string) => () => a.call('POST', '/pc/' + pc + '/v1/ops', { action: 'plan', op, params: {} }, token), same = () => ({ body: { id: 'mesma-previa' } })
    await casa.asked(plan('casa', web, 'updates.install'), same)
    await outro.asked(plan('outro', dev, 'unit.start'), same)
    const refused = await a.call('POST', '/pc/casa/v1/ops', { action: 'run', plan: 'mesma-previa' }, dev)
    assert.deepEqual([refused.status, refused.body.capability], [403, 'system.manage'])
  } finally { await a.close() }
})

test('do que a máquina conta de si, só entra o que é dela dizer: nem vínculo de provedor, nem de que máquina ela é usuário', { skip }, async () => {
  const a = await world()
  try {
    const casa = machine(a, 'casa'), web = await a.login()
    const said = { id: 'outro', name: 'Outra', role: 'dev', user: 'ana', cores: 4, os: { id: 'linux', name: 'Linux', arch: 'x64' }, limits: {}, features: {}, otg: { version: '0', protocol: 3 }, parent: 'outro', power: { provider: 'aws', state: 'running' }, can: [], state: 'offline' }
    await casa.poll({ info: said })
    const shown = async () => ((await a.call('GET', '/v1/machines', undefined, web)).body.items as Data[]).find(item => item.id === 'casa')!
    assert.deepEqual([(await shown()).cores, (await shown()).user, (await shown()).state], [4, 'ana', 'online'])
    for (const key of ['parent', 'power']) assert.equal((await shown())[key], undefined, key)
    // The same by an event, which goes to whoever has the screen open.
    const watched = await a.call('GET', '/pc/casa/v1/events', undefined, web, { query: { v: '3' } }), stop = new AbortController(), items: Data[] = []
    const running = watched.stream!(text => { for (const line of text.split('\n')) if (line.startsWith('data: ')) items.push(JSON.parse(line.slice(6))); return true }, stop.signal)
    await a.call('POST', '/host/casa/events', { epoch: 'e1', seq: 0, items: [] }, 'pc-casa')
    await a.call('POST', '/host/casa/events', { epoch: 'e1', items: [{ seq: 1, type: 'machine', machine: { ...said, cores: 8 } }] }, 'pc-casa')
    const event = await until(() => items.find(item => item.type === 'machine'))
    stop.abort()
    await running
    assert.deepEqual([event.machine.cores, event.machine.parent, event.machine.power, (await shown()).cores, (await shown()).parent], [8, undefined, undefined, 8, undefined])
  } finally { await a.close() }
})

test('uma máquina que troca de aparelhos a cada chamada não enche o arquivo de credenciais nem toca sem parar', { skip }, async () => {
  const a = await world()
  try {
    const casa = machine(a, 'casa'), web = await a.login()
    await casa.poll()
    for (let call = 0; call < 12; call++) { casa.own.devices = Array.from({ length: 512 }, (_, i) => digest(call + ' ' + i)); await casa.poll() }
    const records = Object.entries(a.kept.access!.credentials!)
    assert.ok(records.length <= 1024 + 2, String(records.length))
    assert.ok(casa.own.devices.every((hash: string) => a.kept.access!.credentials![hash]), 'os que ela diz ter agora estão lá')
    assert.ok(a.told.filter(item => item.title === 'Novo aparelho pareado').length <= 10)
    assert.equal((await a.call('GET', '/v1/me', undefined, web)).status, 200)
  } finally { await a.close() }
})
