import assert from 'node:assert/strict'
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { digest, type Data } from '../src/common.ts'
import { trText } from '../src/i18n.ts'
import { createPush, type Push } from '../src/push.ts'
import { createRelay } from '../src/relay.ts'
import { until } from './host-app.ts'

function browser(host = 'fcm.googleapis.com') {
  const pair = createECDH('prime256v1')
  pair.generateKeys()
  const auth = randomBytes(16)
  const subscription = { endpoint: `https://${host}/x/${randomBytes(4).toString('hex')}`, keys: { p256dh: pair.getPublicKey('base64url'), auth: auth.toString('base64url') } }
  const read = (body: Buffer) => {
    const salt = body.subarray(0, 16), server = body.subarray(21, 86), sealed = body.subarray(86)
    const hkdf = (from: Buffer, key: Buffer, info: Buffer | string, size: number) => Buffer.from(hkdfSync('sha256', key, from, info, size))
    const key = hkdf(auth, pair.computeSecret(server), Buffer.concat([Buffer.from('WebPush: info\0'), pair.getPublicKey(), server]), 32)
    const open = createDecipheriv('aes-128-gcm', hkdf(salt, key, 'Content-Encoding: aes128gcm\0', 16), hkdf(salt, key, 'Content-Encoding: nonce\0', 12))
    open.setAuthTag(sealed.subarray(-16))
    const plain = Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()])
    assert.equal(plain.at(-1), 2)
    return JSON.parse(plain.subarray(0, -1).toString())
  }
  return { subscription, read }
}

test('aviso chega cifrado só ao navegador inscrito, assinado, e some se resolvido antes', async () => {
  const path = mkdtempSync(join(tmpdir(), 'otg-push-'))
  try {
    const file = join(path, 'push.json')
    const sent: { url: string; init: Data }[] = []
    let status = 201
    const request = (async (url: string, init: Data) => { sent.push({ url, init }); return new Response(null, { status }) }) as unknown as typeof fetch
    const relay = createRelay({ casa: digest('k') }, undefined, undefined, undefined, undefined, { push: createPush(file, request, 40) })
    await assert.rejects(async () => relay({ method: 'GET', path: '/v1/push', token: '' }), /senha do console/)
    const push = createPush(file, request, 40)
    assert.equal(statSync(file).mode & 0o777, 0o600)
    const phone = browser()
    const call = (body: Data) => push.handle({ method: 'POST', path: '/v1/push', token: '', body })
    for (const endpoint of ['https://127.0.0.1/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.test/x', 'https://evil.test/fcm.googleapis.com']) {
      assert.throws(() => call({ action: 'subscribe', subscription: { ...phone.subscription, endpoint } }), /inválida/)
    }
    assert.equal(call({ action: 'subscribe', subscription: phone.subscription }).status, 201)

    // Same file, as after a restart: the key and the subscription are still there.
    const again = createPush(file, request, 40)
    const online = createRelay({ casa: digest('k') }, undefined, undefined, undefined, undefined, { push: again })
    const events = (items: Data[]) => online({ method: 'POST', path: '/host/casa/events', token: 'k', body: { epoch: 'e', items } })
    const line = (id: string, situation: string, more: Data = {}) => ({ id, situation, situationAt: Date.now(), situationText: 'rm -rf segredo', title: 'texto da conversa', titleBy: 'auto', ...more })
    await events([
      { seq: 1, type: 'session', session: line('s1', 'permission') },
      { seq: 2, type: 'session', session: line('s2', 'question') },
      { seq: 3, type: 'session', session: line('s2', 'working') },
    ])
    await wait(120)
    assert.equal(sent.length, 1)
    const notice = phone.read(Buffer.from(sent[0].init.body))
    assert.deepEqual(notice, { title: 'Pede permissão', body: 'em casa', tag: 'session:casa:s1', hash: '#/s/s1?pc=casa' })
    const [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(sent[0].init.headers.Authorization)!
    const point = Buffer.from(key, 'base64url')
    const publicKey = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') } })
    const at = token.lastIndexOf('.')
    assert.ok(verify('sha256', Buffer.from(token.slice(0, at)), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(token.slice(at + 1), 'base64url')))
    assert.equal(JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).aud, 'https://fcm.googleapis.com')

    status = 410
    await events([{ seq: 4, type: 'session', session: line('s3', 'question') }])
    await wait(120)
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).items.length, 0)
  } finally { rmSync(path, { recursive: true, force: true }) }
})

/** A relay with one machine and one browser, and the notices as the browser reads them. */
function station(file: string, options: Data = {}, timing = { poll: 40, job: 400, online: 60, grace: 20, away: 120 }) {
  const phone = browser(), sent: Data[] = []
  const request = (async (_url: string, init: Data) => { sent.push(phone.read(Buffer.from(init.body))); return new Response(null, { status: 201 }) }) as unknown as typeof fetch
  const open = (more: Data = {}) => {
    const push = createPush(file, request, 15)
    push.handle({ method: 'POST', path: '/v1/push', token: '', body: { action: 'subscribe', subscription: phone.subscription } })
    const relay = createRelay({ casa: digest('k') }, timing, undefined, undefined, undefined, { push, ...options, ...more })
    const post = (action: string, body: Data) => relay({ method: 'POST', path: '/host/casa/' + action, token: 'k', body })
    return { relay, poll: (body: Data = {}) => post('poll', { devices: [digest('celular')], instance: 'a', received: [], ...body }),
      say: (epoch: string, seq: number, ...sessions: Data[]) => post('events', { epoch, items: sessions.map((session, index) => ({ seq: seq + index, type: 'session', session })) }) }
  }
  return { sent, open }
}
/** The notices that are due rang: one more never comes after this, however slow this machine is. */
const settled = async (file: string) => {
  await until(() => !Object.values<Data>(JSON.parse(readFileSync(file, 'utf8')).rings).some(ring => ring.notice))
  await wait(30)
}

test('chave que começa com zero sobrevive ao reinício, com os navegadores e o que já tocou', () => {
  const path = mkdtempSync(join(tmpdir(), 'otg-push-'))
  try {
    const file = join(path, 'push.json'), phone = browser(), pair = createECDH('prime256v1')
    // One key in 256 is like this. Node gives it back with 31 bytes, and the file used to be taken as damaged.
    do pair.generateKeys(); while (pair.getPrivateKey().length === 32)
    for (const key of [pair.getPrivateKey('base64url'), Buffer.concat([Buffer.alloc(1), pair.getPrivateKey()]).toString('base64url')]) {
      writeFileSync(file, JSON.stringify({ key, items: [{ endpoint: phone.subscription.endpoint, ...phone.subscription.keys }], rings: { x: { key: 'k', at: 1 } } }))
      const push = createPush(file)
      assert.equal(push.handle({ method: 'GET', path: '/v1/push', token: '' }).body.publicKey, pair.getPublicKey('base64url'))
      assert.equal(push.last('x'), 'k')
      assert.ok(!existsSync(file + '.ruim'))
    }
  } finally { rmSync(path, { recursive: true, force: true }) }
})

test('avisa uma vez por estado, mesmo com lote reenviado, PC reiniciado ou intermediador reiniciado', async () => {
  const path = mkdtempSync(join(tmpdir(), 'otg-push-'))
  try {
    const s = station(join(path, 'push.json')), now = Date.now()
    const line = (situation: string, at = now, more: Data = {}) => ({ id: 's1', situation, situationAt: at, title: 'Corrige o login', titleBy: 'ai', ...more })
    let r = s.open()
    await r.say('a', 1, line('working'), line('question', now + 1))
    await r.say('a', 1, line('working'), line('question', now + 1))
    await settled(join(path, 'push.json'))
    assert.deepEqual(s.sent, [{ title: 'Tem pergunta', body: 'Corrige o login em casa', tag: 'session:casa:s1', hash: '#/s/s1?pc=casa' }])
    await r.say('b', 1, line('question', now + 1))
    r = s.open()
    await r.say('b', 1, line('question', now + 1))
    await settled(join(path, 'push.json'))
    assert.equal(s.sent.length, 1, 'nem reenvio nem reinício toca de novo')
    await r.say('b', 2, line('working', now + 2), line('done', now + 3))
    await r.say('b', 4, line('working', now + 4), line('interrupted', now + 5, { stoppedBy: 'user' }), line('interrupted', now + 6, { stoppedBy: 'restart' }))
    await settled(join(path, 'push.json'))
    assert.deepEqual(s.sent.slice(1).map(item => item.title).length, 1, 'o que mudou antes de tocar conta só o último')
    await r.say('b', 7, line('done', now - 3 * 3_600_000, { id: 'velha' }))
    await settled(join(path, 'push.json'))
    assert.equal(s.sent.length, 2, 'conclusão antiga não é novidade')
  } finally { rmSync(path, { recursive: true, force: true }) }
})

test('a notificação diz o projeto antes da conversa e da máquina, também quando a conversa ainda não tem nome', async () => {
  const path = mkdtempSync(join(tmpdir(), 'otg-push-'))
  try {
    const s = station(join(path, 'push.json')), now = Date.now(), r = s.open()
    void r.poll({ protocol: 3, projects: [{ id: 'loja', path: '/home/ana/dev/loja-modelo' }] })
    await r.say('a', 1, { id: 's1', project: 'loja', situation: 'question', situationAt: now, title: 'Corrige o login', titleBy: 'ai' }, { id: 's2', project: 'loja', situation: 'question', situationAt: now, title: 'segredo', titleBy: 'auto' })
    await settled(join(path, 'push.json'))
    assert.deepEqual(s.sent.map(item => item.body).sort(), ['loja-modelo, em casa', 'loja-modelo: Corrige o login, em casa'])
  } finally { rmSync(path, { recursive: true, force: true }) }
})

test('conversa de card toca só pelo pedido; o resto quem conta é o card', async () => {
  const path = mkdtempSync(join(tmpdir(), 'otg-push-'))
  try {
    const now = Date.now(), card = { id: 'c', number: 3, title: 'Tela de login', titleBy: 'user' }
    const s = station(join(path, 'push.json'), { kanban: {} }), r = s.open()
    await r.say('a', 1, { id: 'x', situation: 'done', situationAt: now, cardRef: card })
    await r.say('a', 2, { id: 'y', situation: 'permission', situationAt: now, cardRef: card })
    await settled(join(path, 'push.json'))
    assert.deepEqual(s.sent.map(item => [item.title, item.body]), [['Pede permissão', 'Tela de login em casa']])
    const without = s.open({ kanban: () => { throw new Error('banco fora') } })
    await without.say('b', 1, { id: 'z', situation: 'done', situationAt: now, cardRef: card })
    await settled(join(path, 'push.json'))
    assert.equal(s.sent.length, 2, 'sem o quadro, a conversa avisa por ele')
    // The provisional title of a card is made of the first words of the conversation.
    await without.say('b', 2, { id: 'w', situation: 'question', situationAt: now, title: 'minha senha é 1234', titleBy: 'auto', cardRef: { id: 'd', number: 4, title: 'Minha senha é 1234', titleBy: 'auto' } })
    await without.say('b', 3, { id: 'v', situation: 'question', situationAt: now, title: 'minha senha é 1234', titleBy: 'auto', cardRef: { id: 'd', number: 4, title: 'Minha senha é 1234' } })
    await settled(join(path, 'push.json'))
    assert.deepEqual(s.sent.slice(2).map(item => item.body), ['Card #4 em casa', 'Card #4 em casa'])
  } finally { rmSync(path, { recursive: true, force: true }) }
})

test('PC fora do ar responde na hora com desde quando, avisa uma vez e retira o aviso na volta', async () => {
  const path = mkdtempSync(join(tmpdir(), 'otg-push-'))
  try {
    const s = station(join(path, 'push.json'))
    let records: Data = {}
    let r = s.open({ onRecords: (value: Data) => { records = value } })
    const read = () => r.relay({ method: 'GET', path: '/pc/casa/v1/inventory', token: 'celular' })
    await r.poll({ name: 'PC de Casa' })
    const since = Date.now()
    await wait(100)
    const started = Date.now(), answer = await Promise.resolve(read()).catch(error => ({ status: error.status, body: error.data }))
    assert.ok(Date.now() - started < 60, 'sem esperar o prazo do pedido')
    assert.equal(answer.status, 503)
    assert.deepEqual([answer.body.offline, Math.abs(answer.body.since - since) < 80], [true, true])
    await wait(400)
    assert.deepEqual(s.sent.map(item => item.title), ['PC de Casa saiu do ar'])
    // A restart of the relay while the machine is still off.
    r = s.open({ records, onRecords: (value: Data) => { records = value } })
    await wait(300)
    assert.equal(s.sent.length, 1, 'o reinício não repete')
    await r.poll({ name: 'PC de Casa' })
    await settled(join(path, 'push.json'))
    assert.deepEqual([s.sent.length, s.sent[1]?.tag, s.sent[1]?.clear, s.sent[1]?.silent], [2, 'host:casa', true, true])
  } finally { rmSync(path, { recursive: true, force: true }) }
})

test('pouco espaço em disco toca uma vez, também depois de um reinício, e o aviso sai quando o espaço volta; os outros avisos da máquina não tocam', async () => {
  const path = mkdtempSync(join(tmpdir(), 'otg-push-')), file = join(path, 'push.json')
  try {
    const s = station(file), rang = (): Data[] => s.sent.filter(item => item.tag !== 'host:casa')
    const low = (value: string) => ({ id: 'space:/', level: 'danger', value, what: { text: 'Pouco espaço no disco {{mount}}: {{value}} livres.', params: { mount: '/', value } } }), other = { id: 'ram', level: 'danger', what: { text: 'RAM em {{value}}.', params: { value: '95%' } } }
    const tell = (r: ReturnType<typeof s.open>, seq: number, ...alerts: Data[]) => r.relay({ method: 'POST', path: '/host/casa/events', token: 'k', body: { epoch: 'a', items: [{ seq, type: 'machine.alerts', alerts }] } })
    let r = s.open()
    await r.poll({ name: 'PC de Casa' })
    await tell(r, 1, other)
    await settled(file)
    assert.equal(rang().length, 0)
    await tell(r, 2, other, low('9,8 GB'))
    await settled(file)
    assert.deepEqual(rang(), [{ title: 'PC de Casa está quase sem espaço', body: 'Pouco espaço no disco /: 9,8 GB livres.', tag: 'space:casa', hash: '#/?lado=avisos:casa' }])
    await tell(r, 3, low('7,1 GB'))
    r = s.open()
    await r.poll({ name: 'PC de Casa' })
    await tell(r, 4, low('5,0 GB'))
    await settled(file)
    assert.equal(rang().length, 1, 'cair mais, ou reiniciar, não toca de novo')
    await tell(r, 5, other)
    await settled(file)
    assert.deepEqual([rang().length, rang()[1]?.tag, rang()[1]?.clear, rang()[1]?.silent], [2, 'space:casa', true, true])
    await tell(r, 6, low('9,0 GB'))
    await settled(file)
    assert.equal(rang().length, 3, 'encher outra vez é novidade')
  } finally { rmSync(path, { recursive: true, force: true }) }
})

test('sem ajuste nenhum, o PC só é dado como fora do ar depois de cinco minutos, e uma vez', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: 1_700_000_000_000 })
  const told: string[] = []
  const push = { notify({ title }: Data) { told.push(trText('pt-BR', title)) } } as unknown as Push
  const relay = createRelay({ casa: digest('k') }, undefined, undefined, undefined, undefined, { push })
  const poll = relay({ method: 'POST', path: '/host/casa/poll', token: 'k', body: { devices: [], instance: 'a', received: [], name: 'Casa' } })
  const minutes = (count: number) => { for (let i = 0; i < count * 2; i++) t.mock.timers.tick(30_000) }
  minutes(4)
  assert.deepEqual(told, [], 'uma queda curta não incomoda')
  minutes(2)
  assert.deepEqual(told, ['Casa saiu do ar'])
  minutes(30)
  assert.equal(told.length, 1, 'enquanto continua fora, não repete')
  await poll
})

test('cada pessoa recebe só o que é dela, no idioma dela, e quem saiu não recebe mais neste navegador', async () => {
  const path = mkdtempSync(join(tmpdir(), 'otg-push-'))
  try {
    const file = join(path, 'push.json'), phones = { ana: browser(), bia: browser(), antigo: browser() }, sent: Data[] = []
    writeFileSync(file, JSON.stringify({ key: createECDH('prime256v1').generateKeys() && randomBytes(32).toString('base64url').replace(/^./, 'A'), items: [{ endpoint: phones.antigo.subscription.endpoint, ...phones.antigo.subscription.keys }], rings: {} }))
    const request = (async (url: string, init: Data) => {
      const [name, phone] = Object.entries(phones).find(([, item]) => item.subscription.endpoint === url)!
      sent.push({ name, ...phone.read(Buffer.from(init.body)) })
      return new Response(null, { status: 201 })
    }) as unknown as typeof fetch
    const push = createPush(file, request, 10)
    push.route((user, to) => 'admins' in to ? user === 'ana' ? 'en' : user === null ? 'pt-BR' : undefined : user === 'bia' ? 'es' : undefined)
    const subscribe = (name: 'ana' | 'bia', as = name) => push.handle({ method: 'POST', path: '/v1/push', token: '', body: { action: 'subscribe', subscription: phones[name].subscription } }, { user: as, credential: 'login-' + as })
    subscribe('ana'); subscribe('bia')
    const ring = async (tag: string, more: Data = {}) => { sent.length = 0; push.notify({ title: { text: 'Senha inválida.' }, body: { text: 'x' }, tag, hash: '#/', ...more }, tag); await settled(file); return sent.map(item => [item.name, item.title]).sort() }
    assert.deepEqual(await ring('a'), [['ana', 'Wrong password.'], ['antigo', 'Senha inválida.']])
    assert.deepEqual(await ring('b', { to: { machine: 'casa', can: 'machines.view' } }), [['bia', 'Contraseña inválida.']].map(([name]) => [name, sent[0].title]))
    assert.notEqual(sent[0].title, 'Senha inválida.')
    assert.ok(!('to' in sent[0]), 'para quem é não vai ao navegador')
    // Bia enters in the browser of Ana: it is hers from now on, and of nobody after she leaves.
    subscribe('ana', 'bia')
    assert.deepEqual(await ring('c'), [['antigo', 'Senha inválida.']])
    push.forget('login-bia')
    assert.deepEqual(await ring('d', { to: { machine: 'casa', can: 'machines.view' } }), [])
  } finally { rmSync(path, { recursive: true, force: true }) }
})

test('conversa geral que virou card continua avisando: o card dela não acompanha a conversa', async () => {
  const told: string[] = [], seen = new Map<string, string>()
  const push = { last: (tag: string) => seen.get(tag), seen: (tag: string, key: string) => { seen.set(tag, key) }, cancel() {}, notify(notice: Data, key: string) { seen.set(notice.tag, key); told.push(notice.tag + ' ' + notice.title.text) } } as unknown as Push
  const relay = createRelay({ casa: digest('k') }, undefined, undefined, undefined, undefined, { push, kanban: {} as never })
  const line = (id: string, kind: string, situation: string) => ({ type: 'session', session: { id, kind, situation, situationAt: Date.now(), cardRef: { id: 'c1', number: 9, title: 'Card' } } })
  await relay({ method: 'POST', path: '/host/casa/events', token: 'k', body: { epoch: 'e', items: [line('g', 'general', 'done'), line('f', 'general', 'error'), line('p', 'project', 'done')].map((item, index) => ({ ...item, seq: index + 1 })) } })
  assert.deepEqual(told, ['session:casa:g Concluída', 'session:casa:f Falhou'])
})

test('arquivo de avisos estragado é guardado de lado e o serviço segue', () => {
  const path = mkdtempSync(join(tmpdir(), 'otg-push-'))
  try {
    const file = join(path, 'push.json')
    writeFileSync(file, '{quebrado')
    assert.ok(createPush(file).handle({ method: 'GET', path: '/v1/push', token: '' }).body.publicKey)
    assert.equal(readFileSync(file + '.ruim', 'utf8'), '{quebrado')
    const relay = createRelay({ casa: digest('k'), 'nome ruim': digest('x'), trabalho: 'não é hash' })
    assert.ok(relay)
  } finally { rmSync(path, { recursive: true, force: true }) }
})
