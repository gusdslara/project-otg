import assert from 'node:assert/strict'
import { createDecipheriv, createECDH, hkdfSync, randomBytes, randomUUID } from 'node:crypto'
import { after, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { trText } from '../../src/i18n.ts'
import { createPush } from '../../src/push.ts'
import { ruleTiming } from '../../src/power/cycle.ts'
import { addUser, folder } from '../access/world.ts'
import { fakeCloud } from '../cloud/fake.ts'
import { fastPower, relayIn } from '../cloud/support.ts'
import { errors, kanban, skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { MIN, ruleTime, smart, type Smart } from './world.ts'

await startPostgres()
const cloud = await fakeCloud(), clock = fastPower(), time = ruleTime(), home = relayIn()
cloud.use()
after(async () => { time.restore(); clock.restore(); home(); await cloud.close(); await stopCluster() })
async function scene(work: (f: Smart) => Promise<void>, options: Parameters<typeof smart>[2] = {}) {
  const f = await smart(cloud, time, options)
  try { await work(f) } finally { cloud.settings.held = false; cloud.settings.denied.clear(); await cloud.calm(); await f.close(); cloud.machines.length = 0; ruleTiming.bootMs = 60_000 }
}

/** A browser that subscribed, and what it reads. */
function browser() {
  const pair = createECDH('prime256v1'), auth = randomBytes(16)
  pair.generateKeys()
  const hkdf = (from: Buffer, key: Buffer, info: Buffer | string, size: number) => Buffer.from(hkdfSync('sha256', key, from, info, size))
  return { subscription: { endpoint: 'https://fcm.googleapis.com/x/' + randomBytes(4).toString('hex'), keys: { p256dh: pair.getPublicKey('base64url'), auth: auth.toString('base64url') } }, read(body: Buffer): Data {
    const salt = body.subarray(0, 16), server = body.subarray(21, 86), sealed = body.subarray(86), key = hkdf(auth, pair.computeSecret(server), Buffer.concat([Buffer.from('WebPush: info\0'), pair.getPublicKey(), server]), 32)
    const open = createDecipheriv('aes-128-gcm', hkdf(salt, key, 'Content-Encoding: aes128gcm\0', 16), hkdf(salt, key, 'Content-Encoding: nonce\0', 12))
    open.setAuthTag(sealed.subarray(-16))
    return JSON.parse(Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()]).subarray(0, -1).toString())
  } }
}

test('o aviso de parar chega a quem trabalha na máquina, com os botões, a máquina e até quando valem', { skip }, () => scene(async f => {
  const worker = await addUser(f.directory!, 'dev', { name: 'Davi', grants: [{ projects: [{ id: 'app', path: '/srv/app' }] }] })
  await addUser(f.directory!, 'dev', { name: 'Eva', grants: [{ machine: 'outro' }] })
  await addUser(f.directory!, 'dev', { name: 'Lia', grants: [{ projects: [{ id: 'app', path: '/srv/app' }], extras: ['machines.power'] }] })
  await f.stops()
  await f.phase('idle')
  time.state.passed += 76 * MIN
  const { until: ends, why } = await f.phase('warning'), notice = await until(() => f.told.find(({ tag, clear }) => tag === 'power-idle:casa' && !clear), 'avisar')
  // On the screen, the same of the notification: it is still on.
  assert.equal(why.text, notice.body.replace(/\d+/, '{{minutes}}'))
  assert.deepEqual([notice.title, notice.body, notice.machine, notice.until, notice.hash], ['vps-dev para em 10 min', 'Nada roda nela há 76 min.', 'casa', ends, '#/maquinas/casa'])
  assert.deepEqual(notice.actions.map(({ id }: Data) => id), ['delay', 'today', 'stop'])
  assert.deepEqual(f.gets(notice).sort(), ['Administrador', 'Lia'])
  // Who may not stop a machine has no button for it, and hears the same.
  const plain = f.told.find(({ tag, clear }) => String(tag).startsWith('power-idle:casa') && tag !== notice.tag && !clear)!
  assert.deepEqual([plain.title, plain.until, plain.actions.map(({ id }: Data) => id), f.gets(plain)], [notice.title, ends, ['delay', 'today'], ['Davi']], worker)
  // What the first button does, with the credential that the browser has. The notice goes away for everybody.
  const davi = await f.enter('davi')
  assert.equal((await f.hold({ action: 'hold', until: notice.until - 10 * MIN + 60 * MIN }, davi)).status, 200)
  await f.phase('busy')
  await until(() => [notice.tag, plain.tag].every(tag => f.told.some(item => item.tag === tag && item.clear)), 'tirar os dois avisos')
}))

test('os botões chegam no idioma de quem lê, e um aviso sem botões continua igual', async () => {
  const dir = folder(), sent: Buffer[] = [], phone = browser(), push = createPush(dir.file('push.json'), (async (_url: string, init: Data) => { sent.push(Buffer.from(init.body)); return new Response(null, { status: 201 }) }) as unknown as typeof fetch, 5)
  try {
    push.route(() => 'en')
    push.handle({ method: 'POST', path: '/v1/push', token: '', body: { action: 'subscribe', subscription: phone.subscription } })
    push.notify({ title: { text: 'Avisos' }, body: { text: 'oi' }, tag: 'a', hash: '#/', machine: 'casa', until: 5, actions: [{ id: 'today', title: { text: 'Avisos' } }] }, '1')
    push.notify({ title: { text: 'x' }, body: { text: 'y' }, tag: 'b', hash: '#/' }, '1')
    await until(() => sent.length === 2, 'entregar')
    const read = sent.map(body => phone.read(body)).sort((a, b) => a.tag < b.tag ? -1 : 1), word = trText('en', { text: 'Avisos' })
    assert.notEqual(word, 'Avisos')
    assert.deepEqual(read, [{ title: word, body: 'oi', actions: [{ id: 'today', title: word }], tag: 'a', hash: '#/', machine: 'casa', until: 5 }, { title: 'x', body: 'y', tag: 'b', hash: '#/' }])
  } finally { dir.remove() }
})

test('o quadro diz que cards esperam a máquina: pelo limite da IA, com a hora, ou por uma pessoa', { skip }, async () => {
  const w = await kanban(), at = Date.now() + 3 * 3_600_000
  try {
    const projects: Data[] = []
    for (const [title, report] of [['Limite', { hold: 'quota', retryAt: at }], ['Pergunta', { hold: 'question' }], ['Andando', undefined]] as const) {
      const project = await w.project({ autoStart: true }, '/repos/' + title.toLowerCase(), 'casa', 'dono/' + title.toLowerCase())
      projects.push(project)
      // The limit is of one model: the others go on, and only what needs that one waits with it.
      const card = await w.create(project.id, { title, ...(title === 'Limite' ? { coder: { agent: 'claude', model: 'claude-haiku-5', effort: null } } : {}) }), { body } = await w.host('claim', { held: [], capacity: 9 }), job = body.jobs?.find((item: Data) => item.card.id === card.id)
      assert.ok(job, title + ' ' + JSON.stringify(body))
      if (report) assert.equal((await w.host('report', { card: card.id, fence: job.fence, flag: 'needs_you', flagReason: 'espera', ...report }, 'casa', randomUUID())).status, 200)
    }
    const waiting = await w.service.waitingOf('casa')
    assert.deepEqual(waiting.map(({ title, waits }) => [title, waits]).sort(), [['Limite', 'limit'], ['Pergunta', 'person']])
    assert.deepEqual([waiting.find(({ waits }) => waits === 'limit')!.at, waiting.find(({ waits }) => waits === 'person')!.project, (await w.service.waitingOf('outro')).length], [at, '/repos/pergunta', 0])
    assert.deepEqual((await w.service.cardsOf('casa')).map(({ title }) => title), ['Andando'])
    for (const { id } of projects) await w.client('PATCH', '/projects/' + id, { enabled: false })
    assert.deepEqual(await w.service.waitingOf('casa'), [])
  } finally { await w.service.close() }
  assert.deepEqual(errors, [])
})
