import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { after, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { until } from '../host-app.ts'
import { REPO } from '../install/world.ts'
import { startPostgres, stopCluster } from '../kanban/support.ts'
import { asked, call, day, desk, login, pair, type Round } from './app-0.3.1.ts'
import { missing, PASSWORD, world, type Version } from './world.ts'

await startPostgres()
after(stopCluster)

type Everything = { desk: Round; app: Round }

/** The console and the app of version 0.3.1, over the relay and the host of the versions asked. */
async function record(relay: Version, host: Version): Promise<Everything> {
  const w = await world({ agents: true })
  try {
    await w.start(relay)
    const local = await w.host(host)
    const site = await desk(w.address, PASSWORD), { round, phone } = await login(w.address, PASSWORD)
    // A watch paired with the code enters by the panel and also straight to the machine, in the same network.
    const { answer, watch } = await pair(w.address, 'notebook', w.code(host))
    round.pair = answer
    round.paired = await call(watch.machine + '/v1/inventory', watch.token)
    round['paired in the network'] = await call(local + '/v1/inventory', watch.token)
    round['paired in the board'] = await call(watch.board + '/board', watch.token)
    return { desk: site, app: { ...round, ...await day(phone) } }
  } finally { await w.close() }
}

/** What version 0.3.1 answers to itself. Recorded again in every run, so nobody has to believe a file. */
let first: Promise<Everything> | undefined
const original = () => first ??= record('0.3.1', '0.3.1')

const kind = (value: unknown) => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value

/** Everything of the old answer that is not in the new one, or changed its type. What is more in the new one is ignored by the app, as by any reader of JSON. */
function lost(before: any, now: any, path = ''): string[] {
  if (kind(before) !== kind(now)) return [path + ': ' + kind(before) + ' virou ' + kind(now)]
  if (kind(before) === 'object') return Object.keys(before).flatMap(key => key in now ? lost(before[key], now[key], path + '.' + key) : [path + '.' + key + ' sumiu'])
  if (kind(before) === 'array' && before.length) return now.length ? lost(before[0], now[0], path + '[]') : [path + ' ficou vazio']
  return []
}

/** except: the calls whose answer changed on purpose, each one checked by the test that says so. */
async function same(relay: Version, host: Version, except: string[] = []): Promise<Everything> {
  const before = await original(), now = await record(relay, host), wrong: string[] = []
  for (const part of ['desk', 'app'] as const) for (const [name, answer] of Object.entries(before[part])) {
    if (except.includes(name)) continue
    const other = now[part][name]!
    if (other.status !== answer.status) wrong.push(name + ': ' + answer.status + ' virou ' + other.status + ' ' + JSON.stringify(other.body).slice(0, 200))
    else wrong.push(...lost(answer.body, other.body, name + ' '))
  }
  assert.deepEqual(wrong, [])
  return now
}

test('as chamadas repetidas aqui são todas as que o app 0.3.1 faz', { skip: missing(), timeout: 240_000 }, async () => {
  await original()
  const source = execFileSync('sh', ['-c', 'git -C "$1" archive v0.3.1 android/src/main android/src/phone android/src/wear | tar -xO --wildcards "*.kt"', 'sh', REPO], { encoding: 'utf8', maxBuffer: 1 << 26 })
  // "/v1/uploads/$id/content?size=" is the beginning of an address, with what the app fills in the place of each $.
  const paths = [...source.matchAll(/"(?:\$remote|\$base|\$\{account\.remote\}\/pc\/\$id)?(\/v1\/[^"(]*)"/g)].map(item => item[1]!)
  const board = [...source.matchAll(/kanban\("([^"]+)"/g), ...source.matchAll(/"(\/cards\/\$\{[^"]+)"/g)].map(item => '/v1/kanban' + item[1])
  const wanted = [...new Set([...paths, ...board])].filter(path => path !== '/v1/kanban')
  assert.ok(wanted.length > 25, wanted.join(' '))
  const pattern = (path: string) => new RegExp('^' + path.split(/\$\{[^}]+\}|\$\w+/).map(piece => piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/?&]+'))
  assert.deepEqual(wanted.filter(path => ![...asked].some(item => pattern(path).test(item))), [])
  // And the buttons of a card, which go in the body.
  const actions = [...source.matchAll(/^ {4}[A-Z_]+\("([a-z_]+)", "[^"]+"(?:, true)?\),$/gm)].map(item => item[1]!)
  assert.ok(actions.length >= 12, actions.join(' '))
  const { app } = await original()
  assert.deepEqual(actions.filter(action => !(('action ' + action) in app) && !(('move ' + action) in app)), [])
})

const refusesPause = (app: Round) => { for (const name of ['pause all', 'resume all']) assert.deepEqual([app[name]!.status, app[name]!.body.error], [403, 'A pausa geral vale para todas as máquinas. Use o console na web ou um aparelho liberado com a senha do site.']) }

test('máquina ainda na 0.3.1 com o painel desta versão: o console e o app de antes recebem tudo o que recebiam', { skip: missing(), timeout: 360_000 }, async () => {
  const { app } = await same('nova', '0.3.1', ['pause all', 'resume all'])
  // The one difference: a machine of version 0.3.1 cannot say that the phone was made with the password, so the phone only reaches that machine, and the pause of the whole board reaches all of them.
  refusesPause(app)
})

test('o que só esta versão tem, pedido a uma máquina ainda na 0.3.1, é respondido com "atualize", e nada chega a ela', { skip: missing(), timeout: 120_000 }, async () => {
  const w = await world({ agents: true })
  try {
    await w.start('nova')
    await w.host('0.3.1')
    const token = String((await w.call('POST', '/v1/login', '', { password: PASSWORD })).body.token)
    await until(async () => (await w.call('GET', '/pc/notebook/v1/inventory', token)).status === 200)
    const [machine] = (await w.call('GET', '/v1/machines', token)).body.items as Data[]
    assert.deepEqual([machine!.id, machine!.state, machine!.power.old], ['notebook', 'online', true])
    const tools = await w.call('GET', '/pc/notebook/v1/tools', token)
    assert.deepEqual([tools.status, tools.body], [501, { error: 'Esta máquina roda um OTG que ainda não tem isto. Atualize o OTG dela.', outdated: true }])
  } finally { await w.close() }
})

test('máquina nesta versão com o painel ainda na 0.3.1: o console e o app de antes recebem tudo o que recebiam', { skip: missing(), timeout: 360_000 }, async () => {
  await same('0.3.1', 'nova')
})

test('painel e máquina nesta versão com o app ainda na 0.3.1: nada do que ele lê sumiu', { skip: missing(), timeout: 360_000 }, async () => {
  const { app } = await same('nova', 'nova', ['pause all', 'resume all'])
  // The same difference: this app hands its token to the machine, so it is worth in that machine only.
  refusesPause(app)
})

test('o app 0.3.1 entra com a senha, chama a máquina na rede local com o mesmo token, e o que a máquina recebe não abre outra', { skip: missing(), timeout: 120_000 }, async () => {
  const w = await world()
  try {
    await w.start('nova')
    const local = await w.host('nova')
    const web = String((await w.call('POST', '/v1/login', '', { password: PASSWORD })).body.token)
    assert.equal((await w.call('POST', '/v1/elevate', web, { password: PASSWORD })).status, 200)
    assert.ok((await w.call('POST', '/v1/machines', web, { id: 'vps-dev', name: 'vps-dev', role: 'dev' })).status < 300)
    await until(async () => (await w.call('GET', '/pc/notebook/v1/inventory', web)).status === 200)
    const reach = async (token: string) => ((await w.call('GET', '/v1/machines', token)).body.items as Data[]).map(item => item.id).sort()
    assert.deepEqual(await reach(web), ['notebook', 'vps-dev'])
    const { round, phone } = await login(w.address, PASSWORD)
    assert.deepEqual([round.enroll!.status, round.terminal!.status], [201, 200])
    // Api.request: first the machine itself, with the credential as it is; then the relay.
    assert.equal((await call(local + '/v1/inventory', phone.token)).status, 200)
    assert.equal((await call(phone.machine + '/v1/inventory', phone.token)).status, 200)
    assert.equal((await call(phone.board + '/board', phone.token)).status, 200)
    assert.deepEqual(await reach(phone.token), ['notebook'])
    assert.equal((await call(w.address + '/pc/vps-dev/v1/inventory', phone.token)).status, 404)
    assert.equal((await call(w.address + '/v1/users', phone.token)).status, 403)
  } finally { await w.close() }
})
