import assert from 'node:assert/strict'
import { after, describe, test } from 'node:test'
import type { Data, Reply } from '../../src/common.ts'
import { matchRoute } from '../../src/routes.ts'
import { shareTiming } from '../../src/share/index.ts'
import { SHARE_ROUTES } from '../../shared/share.ts'
import { addUser } from '../access/world.ts'
import { fakeCloud } from '../cloud/fake.ts'
import { fastPower, fleet, relayIn, written, type Fleet } from '../cloud/support.ts'
import { skip, startPostgres, stopCluster, until } from '../kanban/support.ts'

await startPostgres()
const cloud = await fakeCloud(), clock = fastPower(), home = relayIn(), timing = { ...shareTiming }
cloud.use()
after(async () => { Object.assign(shareTiming, timing); clock.restore(); home(); await cloud.close(); await stopCluster() })
async function scene(work: (f: Fleet) => Promise<void>) {
  shareTiming.listMs = 0
  const f = await fleet(cloud, { link: false, relay: false })
  try { await work(f) } finally { Object.assign(shareTiming, timing); await cloud.calm(); await f.close(); cloud.machines.length = 0 }
}

const PICTURE = { source: 'upload', id: 'up-1', name: 'prova.png', mime: 'image/png', size: 4 }, REPORT = { source: 'file', path: 'docs/relatorio.pdf', name: 'relatorio.pdf', mime: 'application/pdf', size: 9 }
/** The machine, as far as the link needs it: conversation s-1 is of the project "app" and generated two things; s-2 is of somebody else. */
function machine(f: Fleet) {
  const plain = f.context.ask, state = { asked: [] as Data[], items: [PICTURE, REPORT] as Data[] }
  f.context.ask = async (id, who, call, extras): Promise<Reply> => {
    if (id !== 'casa' || !/^\/v1\/(sessions|files|uploads)/.test(call.path)) return plain(id, who, call, extras)
    // What goes to the real machine also goes through the line: with it off, nobody answers.
    const alive = await plain(id, who, { method: 'GET', path: '/v1/machine/work' }, extras)
    if (alive.status !== 200) return alive
    state.asked.push({ ...call.query, ...call.body, file: call.body?.path, route: call.path, who: who.id, can: who.can })
    if (!who.can.includes('sessions.view')) return { status: 403, body: { error: 'Seu acesso não permite isto.' } }
    const reaches = who.projects === '*' || who.projects.includes('app')
    if (call.path === '/v1/sessions/s-1' && call.query?.artifacts === '1') return reaches ? { status: 200, body: { known: true, items: state.items } } : { status: 404, body: { error: 'Sessão não encontrada.' } }
    if (call.path.startsWith('/v1/sessions/')) return { status: 404, body: { error: 'Sessão não encontrada.' } }
    if (call.path === '/v1/files' && call.body?.action === 'fetch' && call.body.target?.session === 's-1') return { status: 200, body: { data: Buffer.from('arquivo ' + call.body.path).toString('base64'), parts: 1, mime: 'application/pdf' } }
    if (call.path === '/v1/uploads/up-1/content') return { status: 200, body: { data: Buffer.from(call.query?.size === 'thumb' ? 'mini' : 'foto').toString('base64'), parts: 1, mime: 'image/png' } }
    return { status: 404, body: { error: 'Arquivo não encontrado.' } }
  }
  return state
}
/** Whoever only has the link: no token at all. */
const open = (f: Fleet, token: string) => f.call('GET', '/v1/shared/' + token, undefined, '')
const file = (f: Fleet, token: string, body: Data) => f.call('POST', '/v1/shared/' + token + '/file', body, '')
const text = (answer: Reply) => Buffer.from(String(answer.body.data), 'base64').toString()

test('o endereço do link abre com qualquer começo que o sorteio der', () => {
  for (const start of ['-', '_', 'a', '7']) for (const [method, end] of [['GET', ''], ['POST', '/file']]) {
    const token = start + 'x'.repeat(42)
    assert.equal(matchRoute(SHARE_ROUTES, method, 'shared/' + token + end)?.params.token, token)
  }
  for (const wrong of ['..', '%2e', 'a.b', '']) assert.equal(matchRoute(SHARE_ROUTES, 'GET', 'shared/' + wrong), undefined, wrong)
})

describe('link público dos arquivos gerados', { skip }, () => {
  test('é privado até alguém ligar o link; ligado, quem tem o endereço vê a lista e baixa só o que está nela, sem conta', () => scene(async f => {
    const host = machine(f)
    assert.deepEqual((await f.must('GET', 'machines/casa/shares/s-1')).link, null)
    assert.equal((await open(f, 'a'.repeat(43))).status, 404)
    const made = await f.send('POST', 'machines/casa/shares/s-1')
    const { token, by } = made.body.link
    assert.deepEqual([made.status, /^[A-Za-z0-9_-]{43}$/.test(token), typeof by], [201, true, 'string'])
    // The same link for whoever asks again, and for the screen that opens later.
    assert.deepEqual([(await f.send('POST', 'machines/casa/shares/s-1')).status, (await f.must('POST', 'machines/casa/shares/s-1')).link.token, (await f.must('GET', 'machines/casa/shares/s-1')).link.token], [200, token, token])
    assert.ok(!(await written(f.url)).includes(token), 'o endereço não fica legível no banco')
    const seen = await open(f, token)
    assert.deepEqual([seen.status, seen.body.by, seen.body.items], [200, by, [PICTURE, REPORT]])
    assert.deepEqual([text(await file(f, token, { path: 'docs/relatorio.pdf' })), text(await file(f, token, { id: 'up-1' })), text(await file(f, token, { id: 'up-1', thumb: true }))], ['arquivo docs/relatorio.pdf', 'foto', 'mini'])
    // The machine is asked in the name of who shared, and only to read.
    assert.deepEqual(host.asked.at(-1)!.can.toSorted(), ['files.read', 'sessions.view'])
    // Another file of the same folder, an attachment of another conversation, a path that climbs: none is in the list.
    for (const body of [{ path: '.env' }, { path: '../outro/segredo.txt' }, { id: 'up-2' }, {}, { path: 'docs/relatorio.pdf', part: -1 }]) assert.ok([400, 404].includes((await file(f, token, body)).status), JSON.stringify(body))
    assert.ok(!host.asked.some(item => ['.env', '../outro/segredo.txt'].includes(String(item.file))))
    // Removed from the conversation, it stops opening.
    host.items = [PICTURE]
    assert.equal((await file(f, token, { path: 'docs/relatorio.pdf' })).status, 404)
  }))

  test('desligado, o endereço morre na hora, e um novo link é outro endereço', () => scene(async f => {
    machine(f)
    const { token } = (await f.must('POST', 'machines/casa/shares/s-1')).link
    assert.equal((await open(f, token)).status, 200)
    assert.deepEqual((await f.must('DELETE', 'machines/casa/shares/s-1')).link, null)
    assert.deepEqual([(await open(f, token)).status, (await file(f, token, { id: 'up-1' })).status, (await f.must('GET', 'machines/casa/shares/s-1')).link], [404, 404, null])
    const again = (await f.must('POST', 'machines/casa/shares/s-1')).link.token
    assert.notEqual(again, token)
    assert.deepEqual([(await open(f, token)).status, (await open(f, again)).status], [404, 200])
  }))

  test('só compartilha quem vê a conversa e pode escrever; o link acaba com o acesso de quem compartilhou', () => scene(async f => {
    machine(f)
    const davi = await addUser(f.directory!, 'dev', { name: 'Davi', grants: [{ projects: [{ id: 'app', path: '/srv/app' }] }] }), tokenDavi = await f.enter('davi')
    await addUser(f.directory!, 'dev', { name: 'Eva', grants: [{ projects: [{ id: 'site', path: '/srv/site' }] }] })
    await addUser(f.directory!, 'support', { name: 'Vera', grants: [{}] })
    const eva = await f.enter('eva'), vera = await f.enter('vera')
    // Eva reaches the machine and not this conversation: she neither makes the link nor reads the one somebody made.
    assert.equal((await f.send('POST', 'machines/casa/shares/s-1', {}, eva)).status, 404)
    assert.equal((await f.send('POST', 'machines/casa/shares/s-1', {}, vera)).status, 403)
    const { token, by } = (await f.must('POST', 'machines/casa/shares/s-1', {}, tokenDavi)).link
    assert.equal(by, 'Davi')
    assert.deepEqual([(await f.send('GET', 'machines/casa/shares/s-1', undefined, eva)).status, (await f.send('DELETE', 'machines/casa/shares/s-1', undefined, eva)).status], [404, 404])
    assert.equal((await open(f, token)).status, 200)
    // The login of who shared ends, and the link goes on: it is of the person, not of that login.
    await f.send('POST', 'logout', {}, tokenDavi)
    assert.equal((await open(f, token)).status, 200)
    // Without the grant, nothing of the conversation leaves through the link any more.
    await f.directory!.change(query => query('delete from access.grants where tenant_id = $1 and user_id = $2', [davi]))
    assert.deepEqual([(await open(f, token)).status, (await file(f, token, { id: 'up-1' })).status], [404, 404])
  }))

  test('com a máquina desligada o link diz que ela está fora, e volta quando ela volta; quem chuta endereços espera', () => scene(async f => {
    machine(f)
    const { token } = (await f.must('POST', 'machines/casa/shares/s-1')).link
    f.casa.cut()
    await until(async () => (await f.see('casa'))!.state === 'offline', 'sair do ar', 20_000)
    const away = await open(f, token)
    assert.deepEqual([away.status, away.body.offline], [503, true])
    await f.casa.on()
    await until(async () => (await open(f, token)).status === 200, 'voltar', 20_000)
    shareTiming.misses = 3
    for (let guess = 0; guess < 3; guess++) assert.equal((await open(f, String(guess).repeat(43))).status, 404)
    assert.equal((await open(f, '9'.repeat(43))).status, 429)
  }))
})
