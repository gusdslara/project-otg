import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { PROTOCOL } from '../../shared/contract.ts'
import { serve, type Data, type Reply } from '../../src/common.ts'
import { dumps } from '../../src/storage/index.ts'
import { addUser } from '../access/world.ts'
import { cloudWorld, written } from '../cloud/support.ts'
import { skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { fakeGoogle } from './google-fake.ts'

await startPostgres()
after(stopCluster)

const APP = { id: 'app.apps.googleusercontent.com', secret: 'segredo-do-app' }
/** A panel, a Google, and a machine that answers what it is asked about the Drive. */
async function begin() {
  const google = await fakeGoogle(), folder = mkdtempSync(join(tmpdir(), 'otg-painel-')), before = dumps.folder
  dumps.folder = folder
  const a = await cloudWorld({ options: { stateDir: folder } }), asked: Data[] = [], keys: string[] = []
  const host = { state: 'off', apps: [{ name: 'meu-drive', tail: 'app.apps.goo' }] as Data[], busy: false }
  let on = true
  const loop = (async () => {
    while (on) {
      const { job } = (await a.poll('casa', { name: 'Casa', protocol: PROTOCOL })).body
      if (!job) continue
      const { method, body = {} } = job.request
      if (method === 'POST') asked.push(body)
      let result: Reply = { status: 200, body: { state: host.state, apps: host.apps } }
      if (body.action === 'use') { if (host.busy) result = { status: 409, body: { error: 'Esta máquina já está preparando o Drive.' } }; else { keys.push(body.key); host.state = 'ready'; result = { status: 202, body: { state: 'preparing', apps: host.apps } } } }
      if (body.action === 'app') result = { status: 200, body: APP }
      if (body.action === 'forget') { host.state = 'off'; result.body.state = 'off' }
      await a.call('POST', '/host/casa/result', { id: job.id, result }, 'pc-casa')
    }
  })()
  await until(async () => (await a.call('GET', '/v1/machines', undefined, a.owner)).body.items.some((item: Data) => item.id === 'casa' && item.state === 'online'), 'a máquina')
  const connect = async (body: Data = APP) => {
    const { status, body: { url, error } } = await a.send('POST', 'storage/begin', body)
    assert.equal(status, 200, error)
    const query = new URL(url).searchParams
    google.state.challenge = query.get('code_challenge')!
    return (code = 'codigo-bom') => a.send('POST', 'storage/finish', { answer: 'http://127.0.0.1:53682/?state=' + query.get('state') + '&code=' + code + '&scope=x' })
  }
  const token = (key: string) => a.call('POST', '/drive/token', { grant_type: 'refresh_token', refresh_token: key })
  return { a, google, folder, host, asked, keys, connect, token, async close() { on = false; await loop; await a.close(); await google.close(); dumps.folder = before; rmSync(folder, { recursive: true, force: true }) } }
}

test('conectar uma vez vale para todas as máquinas, e nenhuma delas recebe o acesso do Google', { skip }, async () => {
  const w = await begin()
  try {
    assert.equal((await w.a.send('GET', 'storage')).body.drive, undefined)
    const finish = await w.connect()
    assert.equal((await finish('codigo-errado')).status, 422)
    const { status, body } = await finish()
    assert.equal(status, 200, body.error)
    assert.deepEqual([body.drive.account, body.drive.state, body.drive.used, body.drive.total], ['ana@exemplo.com', 'ok', 1200, 5000])
    assert.deepEqual([...w.google.items.values()].map(item => item.name), ['Project OTG', 'Backups', 'Máquinas', 'Documentos', 'Lançamentos'])
    assert.equal(w.keys.length, 1)
    assert.match(w.keys[0]!, /^[\w-]{43}$/)
    const given = await w.token(w.keys[0]!)
    assert.deepEqual([given.status, given.body.access_token, given.body.token_type], [200, 'acesso-' + w.google.state.accesses, 'Bearer'])
    assert.ok(given.body.expires_in > 3000)
    // The access that lasts is nowhere: not in an answer, not with the machine, and closed in the database.
    const everywhere = JSON.stringify([body, w.asked, given.body]) + await written(w.a.url)
    for (const secret of ['atualiza-1', APP.secret]) assert.ok(!everywhere.includes(secret), secret)
    assert.ok(!(await written(w.a.url)).includes(w.keys[0]!))
  } finally { await w.close() }
})

test('chave errada não abre nada; desconectar vale na hora, também para a chave que a máquina ainda tem', { skip }, async () => {
  const w = await begin()
  try {
    await (await w.connect())()
    for (const key of ['', 'outra', 'pc-casa']) assert.deepEqual([(await w.token(key)).status, (await w.token(key)).body], [400, { error: 'invalid_grant' }])
    assert.equal((await w.a.send('DELETE', 'storage')).status, 200)
    assert.equal((await w.token(w.keys[0]!)).status, 400)
    assert.equal(w.google.state.revoked, true)
    assert.ok(w.asked.some(body => body.action === 'forget'))
    const { body } = await w.a.send('GET', 'storage')
    // The app stays, so connecting again only asks to sign in.
    assert.deepEqual([body.drive, body.app.tail], [undefined, APP.id.slice(0, 12)])
    w.google.state.revoked = false
    assert.equal((await (await w.connect({}))()).status, 200)
  } finally { await w.close() }
})

test('máquina ocupada não perde a chave que já funciona', { skip }, async () => {
  const w = await begin()
  try {
    await (await w.connect())()
    w.host.busy = true
    await w.a.send('POST', 'storage/machines', { machine: 'casa' })
    assert.equal((await w.token(w.keys[0]!)).status, 200)
    w.host.busy = false
    await w.a.send('POST', 'storage/machines', { machine: 'casa' })
    assert.deepEqual([(await w.token(w.keys[0]!)).status, (await w.token(w.keys[1]!)).status], [400, 200])
  } finally { await w.close() }
})

test('o app do Google que já está no rclone de uma máquina serve, sem digitar nada', { skip }, async () => {
  const w = await begin()
  try {
    await w.a.send('GET', 'storage')
    assert.deepEqual((await w.a.send('GET', 'storage')).body.machines.find((item: Data) => item.id === 'casa').apps, w.host.apps)
    assert.equal((await (await w.connect({ from: 'casa', name: 'meu-drive' }))()).status, 200)
  } finally { await w.close() }
})

test('acesso que o Google recusou avisa uma vez, e a tela diz para conectar de novo', { skip }, async () => {
  const w = await begin()
  // Each access is over as soon as it comes.
  w.google.state.lasts = 10
  try {
    await (await w.connect())()
    w.google.state.revoked = true
    for (let i = 0; i < 2; i++) assert.equal((await w.token(w.keys[0]!)).status, 409)
    assert.equal((await w.a.send('GET', 'storage')).body.drive.state, 'refused')
    assert.deepEqual(w.a.told.filter(notice => notice.title === 'O Google Drive desconectou').length, 1)
    w.google.state.revoked = false
    assert.equal((await w.token(w.keys[0]!)).status, 200)
    assert.equal((await w.a.send('GET', 'storage')).body.drive.state, 'ok')
  } finally { await w.close() }
})

test('só quem cuida das máquinas mexe no Drive', { skip }, async () => {
  const w = await begin()
  try {
    await addUser(w.a.directory!, 'dev', { name: 'Davi', grants: [{}] })
    const dev = await w.a.enter('davi')
    await w.a.elevate(dev)
    for (const [method, path] of [['GET', 'storage'], ['GET', 'storage/files'], ['POST', 'storage/begin'], ['POST', 'storage/finish'], ['PATCH', 'storage'], ['POST', 'storage/machines'], ['DELETE', 'storage']] as const) assert.equal((await w.a.send(method, path, {}, dev)).status, 403, method + ' ' + path)
  } finally { await w.close() }
})

test('os lançamentos só têm endereço público com a chave ligada, e nada fora daquela pasta sai', { skip }, async () => {
  const w = await begin(), server = serve({ bind: '127.0.0.1', port: 0, web: false }, w.a.relay, w.a.relay.bodyLimit)
  try {
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    await (await w.connect())()
    const at = (name: string) => [...w.google.items.values()].find(item => item.name === name)!.id
    const games = w.google.add('memorycard', at('Lançamentos'))
    w.google.add('jogo 1.apk', games, '0123456789'); w.google.add('otg.sqlite', at('Backups'), 'segredo'); w.google.add('jogo.iso', 'root', 'iso')
    const file = base + '/baixar/memorycard/jogo%201.apk'
    assert.equal((await fetch(file)).status, 404)
    assert.equal((await w.a.send('PATCH', 'storage', { enabled: true })).body.public, true)
    const whole = await fetch(file)
    assert.deepEqual([whole.status, await whole.text(), whole.headers.get('content-disposition')], [200, '0123456789', "attachment; filename*=UTF-8''jogo%201.apk"])
    const part = await fetch(file, { headers: { Range: 'bytes=4-' } })
    assert.deepEqual([part.status, await part.text(), part.headers.get('content-range')], [206, '456789', 'bytes 4-9/10'])
    for (const path of ['jogo.iso', 'otg.sqlite', '..%2FBackups%2Fotg.sqlite', '%2e%2e/Backups/otg.sqlite', 'memorycard', '']) assert.equal((await fetch(base + '/baixar/' + path)).status, 404, path)
    const { body } = await w.a.call('GET', '/v1/storage/files', undefined, w.a.owner, { query: { path: 'Project OTG/Lançamentos/memorycard' }, origin: 'https://otg.exemplo.com' })
    assert.deepEqual([body.address, body.items.map((item: Data) => [item.name, item.bytes, item.folder])], ['https://otg.exemplo.com/baixar/memorycard/', [['jogo 1.apk', 10, false]]])
    // rclone speaks in forms, and only this address reads one.
    const form = await fetch(base + '/drive/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: w.keys[0]! }) })
    assert.deepEqual([form.status, (await form.json()).token_type], [200, 'Bearer'])
    assert.equal((await fetch(base + '/v1/login', { method: 'POST', body: new URLSearchParams({ password: 'x' }) })).status, 400)
  } finally { server.closeAllConnections(); await new Promise(done => server.close(done)); await w.close() }
})

test('a cópia diária do painel vai para o Drive', { skip }, async () => {
  const w = await begin()
  try {
    const file = join(w.folder, 'otg-2026-12-30.dump')
    writeFileSync(file, 'cópia do banco'); utimesSync(file, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000))
    await (await w.connect())()
    const sent = await until(() => [...w.google.items.values()].find(item => item.name === 'otg-2026-12-30.dump' && item.content?.length), 'a cópia')
    assert.equal(sent.content!.toString(), 'cópia do banco')
    assert.equal(w.google.items.get(sent.parent)!.name, 'Painel')
    await until(async () => (await w.a.send('GET', 'storage')).body.backup?.at, 'a data')
  } finally { await w.close() }
})
