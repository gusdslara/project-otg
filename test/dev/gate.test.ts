import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { connect } from 'node:net'
import test from 'node:test'
import { gateTiming } from '../../src/dev/gate.ts'
import { free } from '../../src/dev/ports.ts'
import { person } from '../people.ts'
import { ZONE, caddy, call, gateFree, published } from './gate-world.ts'
import { devWorld, until } from './world.ts'

test('com um Caddy de verdade: cada nome vai ao seu servidor, e ninguém entra sem ser da equipe', { skip: caddy.status !== 0 && 'O Caddy não está instalado aqui.' }, async t => {
  const { world, web, host, get, enter } = await published(t), shop = await world.make(), blog = await world.make({ project: 'blog' })
  // Written while it is off, the address does not answer for the port.
  await world.act({ action: 'share', id: shop.id, access: 'public' })
  assert.equal((await get('loja')).status, 503)
  await world.act({ action: 'share', id: shop.id, access: 'team' })
  for (const { id } of [shop, blog]) { await world.up(id); await world.reach(id, 'running') }
  assert.equal((await world.one(shop.id)).url, 'https://' + host('loja'))

  const shut = await get('loja', '/pedidos?a=1')
  assert.deepEqual([shut.status, shut.headers.location], [302, 'https://painel.exemplo.com/#/projetos?lado=projeto%3Acasa%2Floja&abrir=' + shop.id])
  // A program that asks for data gets an answer, and not a page of the panel.
  assert.equal((await get('loja', '/api', { headers: { accept: 'application/json' } })).status, 401)
  assert.deepEqual([(await get('outro')).status, (await get('loja', '/', { method: 'POST' })).status], [404, 401])
  // Whoever comes may be a client who never opened the panel.
  for (const [asked, language, title] of [['pt-PT,pt;q=0.9', 'pt-BR', 'Endereço não encontrado'], ['fr-CA,en;q=0.5', 'fr', 'Adresse introuvable'], ['de', 'en', 'Address not found']]) assert.match((await get('outro', '/', { headers: { 'accept-language': asked! } })).body, new RegExp('lang="' + language + '".*<h1>' + title + '</h1>'))

  const { said, cookie } = await enter(shop.id, 'loja')
  assert.deepEqual([said.status, said.headers.location], [302, '/'])
  assert.match(String(said.headers['set-cookie']), /^__Host-otg-dev=[^;]+; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=3(599|600)$/)
  const inside = JSON.parse((await get('loja', '/pedidos?a=1', { headers: { cookie: 'tema=escuro; ' + cookie } })).body)
  assert.deepEqual([inside.name, inside.url, inside.host, inside.cookie, inside.inner], ['Loja', '/pedidos?a=1', host('loja'), 'tema=escuro', []])
  // The entry is of one server only, and the ticket of one time.
  assert.equal((await get('blog', '/', { headers: { cookie } })).status, 302)
  const { url } = await world.act({ action: 'ticket', id: blog.id })
  assert.equal((await enter(blog.id, 'loja', url)).cookie, '')
  assert.notEqual((await enter(blog.id, 'blog', url)).cookie, '')
  assert.deepEqual([(await enter(blog.id, 'blog', url)).cookie, (await enter(blog.id, 'blog', url)).said.status], ['', 401])

  const secret = await free(24_900) && 24_900
  for (const headers of [{ 'X-Otg-Upstream': String(secret) }, { 'x-otg-upstream': String(blog.port) }, { 'X-Forwarded-Host': host('blog') }, { 'X-Otg-Host': 'localhost' }] as Record<string, string>[]) {
    const { body } = await get('loja', '/', { headers: { cookie, ...headers } })
    assert.deepEqual([JSON.parse(body).name, JSON.parse(body).host], ['Loja', host('loja')], JSON.stringify(headers))
  }
  const sent = JSON.parse((await get('loja', '/x', { method: 'POST', body: 'corpo', headers: { cookie, origin: 'https://' + host('loja') } })).body)
  assert.deepEqual([sent.method, sent.body, sent.origin], ['POST', 'corpo', 'https://' + host('loja')])
  const events = await get('loja', '/sse', { headers: { cookie } })
  assert.equal(events.body, 'data: 1\n\ndata: 2\n\n')
  assert.ok(events.total - events.first > 400, 'os eventos chegam quando saem')

  const socket = connect(web, '127.0.0.1')
  t.after(() => socket.destroy())
  let heard = ''
  socket.setEncoding('utf8').on('data', text => { heard += text })
  socket.write('GET /hmr HTTP/1.1\r\nHost: ' + host('loja') + '\r\nCookie: ' + cookie + '\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n')
  await until(() => heard.includes('\r\n\r\n'))
  assert.match(heard, /^HTTP\/1.1 101/)
  assert.ok(heard.includes(createHash('sha1').update('dGhlIHNhbXBsZSBub25jZQ==258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')))
  socket.write('oi-otg')
  await until(() => heard.endsWith('oi-otg'))

  assert.ok(Date.now() - (await world.one(shop.id)).usedAt! < 60_000)
  await world.act({ action: 'configure', id: shop.id, project: 'loja', name: 'web', local: true })
  const local = JSON.parse((await get('loja', '/', { headers: { cookie, origin: 'https://' + host('loja') } })).body)
  assert.deepEqual([local.host, local.origin, (await world.one(shop.id)).local], ['localhost:' + shop.port, 'http://localhost:' + shop.port, true])
  await world.act({ action: 'down', id: shop.id })
  assert.equal((await get('loja', '/', { headers: { cookie } })).status, 503)
})

test('quem perde o acesso perde a entrada na hora; sem o aviso, em uma hora; o link vence no prazo', { skip: caddy.status !== 0 && 'O Caddy não está instalado aqui.' }, async t => {
  const { world, get, enter } = await published(t, ['Loja']), { id } = await world.make()
  await world.up(id); await world.reach(id, 'running')
  const status = async (cookie: string) => (await get('loja', '/', { headers: { cookie } })).status
  const first = await enter(id, 'loja'), waiting = await world.act({ action: 'ticket', id })
  assert.equal(await status(first.cookie), 200)
  // The OTG restarts and the entry goes on.
  await world.restart(); await world.reach(id, 'running'); await until(async () => (await world.list()).zone?.ready)
  assert.equal(await status(first.cookie), 200)
  await world.act({ action: 'forget', user: 'outra' })
  assert.equal(await status(first.cookie), 200)
  await world.act({ action: 'forget', user: 'admin-1' })
  assert.deepEqual([await status(first.cookie), (await enter(id, 'loja', waiting.url)).cookie], [302, ''])
  const hour = gateTiming.hourMs
  t.after(() => { gateTiming.hourMs = hour })
  gateTiming.hourMs = 400
  await new Promise(done => setTimeout(done, 5))
  const short = await enter(id, 'loja')
  await until(async () => await status(short.cookie) === 302)
  gateTiming.hourMs = hour

  assert.equal((await world.ask('POST', { action: 'share', id, access: 'link', hours: 25 })).status, 400)
  const link = await world.act({ action: 'share', id, access: 'link' }), day = 24 * 3_600_000
  assert.ok(Math.abs(link.expiresAt - Date.now() - day) < 60_000)
  const [one, two] = [await enter(id, 'loja', link.url), await enter(id, 'loja', link.url)]
  assert.deepEqual([await status(one.cookie), await status(two.cookie)], [200, 200])
  assert.equal((await world.one(id)).access, 'link')
  // A cookie changed by hand is not from here.
  assert.equal(await status(one.cookie.replace(/=./, '=x')), 302)
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + day + 1000 })
  assert.deepEqual([await status(one.cookie), (await enter(id, 'loja', link.url)).said.status, (await world.one(id)).access], [302, 401, 'team'])
  t.mock.timers.reset()
  await world.act({ action: 'share', id, access: 'team' })
  assert.equal(await status(one.cookie), 302)
  await world.act({ action: 'share', id, access: 'public' })
  // Without the link, the server opened again to let go of who had it.
  await until(async () => await status('') === 200)
  assert.equal((await world.ask('POST', { action: 'share', id, access: 'public' }, person('qa'))).status, 403)
})

test('o porteiro só responde por porta registrada e ligada, e segura os certificados novos', async t => {
  const world = devWorld(t), gate = await gateFree(), web = await world.make(), api = await world.make({ name: 'api', prefix: '/api' })
  world.servers.setZone({ name: ZONE, gate, ready: true })
  await world.restart()
  await until(async () => (await world.list()).zone?.ready)
  for (const { id } of [web, api]) { await world.act({ action: 'share', id, access: 'public' }); await world.up(id); await world.reach(id, 'running') }
  const verify = async (host: string, uri = '/', more = {}) => (await call(gate, 'x', '/verify', { headers: { 'x-forwarded-host': host, 'x-forwarded-uri': uri, 'x-forwarded-method': 'GET', ...more } })).headers['x-otg-upstream']
  assert.deepEqual([await verify('loja.' + ZONE), await verify('loja.' + ZONE, '/api'), await verify('loja.' + ZONE, '/api/x?y=1'), await verify('loja.' + ZONE, '/apito'), await verify('loja-api.' + ZONE), await verify('LOJA.' + ZONE + ':443')], [web.port, api.port, api.port, web.port, api.port, web.port].map(String))
  for (const host of ['', ZONE, '.' + ZONE, 'x.loja.' + ZONE, 'loja.exemplo.com', '127.0.0.1:' + web.port, 'localhost', 'loja.' + ZONE + '.exemplo.com', '8787.' + ZONE, '5432.' + ZONE]) assert.equal(await verify(host), undefined, host)
  assert.equal(await verify('outro.' + ZONE, '/', { 'x-otg-upstream': '8787' }), undefined)
  await world.act({ action: 'down', id: web.id })
  assert.equal(await verify('loja.' + ZONE), undefined)
  // Nginx only understands a 401, so what a browser would get goes in headers.
  await world.act({ action: 'share', id: api.id, access: 'team' })
  const nginx = (uri: string) => call(gate, 'x', '/verify?modo=nginx', { headers: { 'x-forwarded-host': 'loja-api.' + ZONE, 'x-forwarded-uri': uri, 'x-forwarded-method': 'GET' } })
  const [shut, entered] = [await nginx('/'), await nginx(new URL((await world.act({ action: 'ticket', id: api.id })).url).search.replace('?', '/a?b=1&'))]
  assert.deepEqual([shut.status, String(shut.headers['x-otg-location']).startsWith('https://painel.exemplo.com/#/projetos'), entered.status, entered.headers['x-otg-location'], String(entered.headers['set-cookie']).startsWith('__Host-otg-dev=')], [401, true, 401, '/a?b=1', true])

  const ask = async (domain: string) => (await call(gate, 'x', '/ask?domain=' + domain)).status
  assert.deepEqual([await ask('loja.' + ZONE), await ask('outro.' + ZONE), await ask(ZONE), await ask('exemplo.com')], [200, 403, 403, 403])
  for (let index = 0; index < 20; index++) world.store.db.prepare("INSERT INTO dev_servers(id, project, name, slug, cwd, command, port, policy) VALUES (?, 'loja', ?, ?, '/', '[\"x\"]', ?, 'manual')").run('zzzzz' + index, 'n' + index, 'n' + index, 30_000 + index)
  const answers = []
  for (let index = 0; index < 20; index++) answers.push(await ask('n' + index + '.' + ZONE))
  assert.deepEqual([answers.filter(status => status === 200).length, answers.at(-1), await ask('loja.' + ZONE)], [19, 429, 200])
})

test('uma conexão já aberta também acaba para quem perde o acesso, e quando o acesso fica menor; projeto retirado não responde', { skip: caddy.status !== 0 && 'O Caddy não está instalado aqui.' }, async t => {
  const { world, web, host, get, enter } = await published(t, ['Loja', 'Blog']), { id } = await world.make(), other = await world.make({ project: 'blog' })
  for (const one of [id, other.id]) { await world.up(one); await world.reach(one, 'running') }
  /** A WebSocket that stays open, as the one of the reload. ended: it was closed from the other side. */
  const hold = async (name: string, cookie = '') => {
    const socket = connect(web, '127.0.0.1'), one = { heard: '', ended: false, async echoes() { one.heard = ''; socket.write('eco'); await until(() => one.heard === 'eco'); return true } }
    t.after(() => socket.destroy())
    socket.setEncoding('utf8').on('data', text => { one.heard += text }).on('error', () => {}).on('close', () => { one.ended = true })
    socket.write('GET /hmr HTTP/1.1\r\nHost: ' + host(name) + '\r\nCookie: ' + cookie + '\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n')
    await until(() => one.heard.includes('\r\n\r\n'))
    assert.match(one.heard, /^HTTP\/1.1 101/)
    return one
  }
  const shop = await hold('loja', (await enter(id, 'loja')).cookie), blog = await hold('blog', (await enter(other.id, 'blog')).cookie)
  // Of somebody who was never here, nothing changes.
  await world.act({ action: 'forget', user: 'outra' })
  assert.ok(await shop.echoes() && await blog.echoes())
  // The answer comes after it ended, also for an OTG that began again in between and only has what was written.
  await world.restart()
  for (const one of [id, other.id]) await world.reach(one, 'running')
  assert.ok(await shop.echoes())
  await world.act({ action: 'forget', user: 'admin-1' })
  await until(() => shop.ended && blog.ended)
  await world.reach(id, 'running')

  await world.act({ action: 'share', id, access: 'public' })
  const guest = await hold('loja')
  await world.act({ action: 'share', id, access: 'link' })
  await until(() => guest.ended)
  const link = await until(async () => (await world.one(id)).state === 'running' && await world.act({ action: 'share', id, access: 'link' })), linked = await hold('loja', (await enter(id, 'loja', link.url)).cookie)
  // More people never cuts who is there.
  await world.act({ action: 'share', id, access: 'public' })
  assert.ok(await linked.echoes())
  assert.equal((await get('loja')).status, 200)
  const project = world.projects.shift()!
  assert.equal((await get('loja')).status, 404)
  world.projects.unshift(project)
  assert.equal((await get('loja')).status, 200)
})
