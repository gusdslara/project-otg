import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import { digest, serve, type Data } from '../../src/common.ts'
import { skip, startPostgres, stopCluster } from '../kanban/support.ts'
import { PASSWORD } from '../people.ts'
import { addUser, world, type World } from './world.ts'

await startPostgres()
after(stopCluster)

const SITE = 'https://painel.exemplo.com'
/** The panel behind its proxy, and a browser that keeps what it is told to. */
async function panel(w: World) {
  const server = serve({ bind: '127.0.0.1', port: 0, web: false }, w.relay, w.relay.bodyLimit)
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  return {
    async post(path: string, body: Data = {}, { token, cookie, headers = { origin: SITE, 'sec-fetch-site': 'same-origin' }, proto = 'https' }: { token?: string; cookie?: string; headers?: Record<string, string>; proto?: string } = {}) {
      const { request } = await import('node:http'), text = JSON.stringify(body)
      const sent = request(base + path, { method: 'POST', headers: { host: 'painel.exemplo.com', 'x-forwarded-proto': proto, 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), ...headers, ...(token ? { authorization: 'Bearer ' + token } : {}), ...(cookie ? { cookie: 'outro=1; ' + cookie } : {}) } })
      sent.end(text)
      const [answer] = await once(sent, 'response')
      let reply = ''
      for await (const chunk of answer) reply += chunk
      const set = (answer.headers['set-cookie'] as string[] | undefined)?.[0]
      return { status: answer.statusCode as number, body: JSON.parse(reply) as Data, set, cookie: set?.split(';')[0] }
    },
    async close() { server.closeAllConnections(); await new Promise(done => server.close(done)) },
  }
}

test('R110: atualizar a página retoma o login, por um cookie que nenhum script lê', { skip }, async () => {
  const w = await world(), site = await panel(w)
  try {
    const entered = await site.post('/v1/login', { password: PASSWORD })
    assert.equal(entered.status, 200)
    assert.match(entered.set!, /^__Host-otg=[\w-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict$/)
    const again = await site.post('/v1/session', {}, { cookie: entered.cookie })
    assert.deepEqual(again.body, entered.body)
    assert.equal((await w.call('GET', '/v1/me', undefined, again.body.token)).status, 200)
    // The cookie only resumes. Anywhere else it is worth nothing, so another site has nothing to make the browser do.
    assert.equal((await site.post('/v1/elevate', { password: PASSWORD }, { cookie: entered.cookie })).status, 401)
    assert.deepEqual((await site.post('/v1/session')).body, {})
  } finally { await site.close(); await w.close() }
})

test('R110: outro site, um aplicativo ou uma conexão sem HTTPS não ganham nem usam o cookie', { skip }, async () => {
  const w = await world(), site = await panel(w)
  try {
    const { cookie } = await site.post('/v1/login', { password: PASSWORD })
    for (const headers of [{}, { origin: 'https://outro.exemplo.com' }, { origin: SITE, 'sec-fetch-site': 'cross-site' }, { origin: SITE, 'sec-fetch-site': 'same-site' }, { 'sec-fetch-site': 'none' }] as Record<string, string>[]) {
      assert.equal((await site.post('/v1/login', { password: PASSWORD }, { headers })).set, undefined, JSON.stringify(headers))
      const tried = await site.post('/v1/session', {}, { headers, cookie })
      assert.deepEqual([tried.body, tried.set], [{}, undefined], JSON.stringify(headers))
    }
    // An old browser only says the origin.
    assert.ok((await site.post('/v1/session', {}, { headers: { origin: SITE }, cookie })).body.token)
    assert.equal((await site.post('/v1/login', { password: PASSWORD }, { proto: 'http', headers: { origin: 'http://painel.exemplo.com' } })).set, undefined)
  } finally { await site.close(); await w.close() }
})

test('R110: sair encerra o login e apaga o cookie; o que venceu ou foi encerrado de outro lugar não volta', { skip }, async () => {
  const w = await world(), site = await panel(w)
  try {
    const first = await site.post('/v1/login', { password: PASSWORD }), second = await site.post('/v1/login', { password: PASSWORD })
    // Another login was made in this browser since, by another tab: leaving the first does not end it.
    assert.equal((await site.post('/v1/logout', {}, { token: first.body.token, cookie: second.cookie })).set, undefined)
    assert.match((await site.post('/v1/logout', {}, { token: second.body.token, cookie: second.cookie })).set!, /^__Host-otg=; .*Max-Age=0$/)
    const gone = await site.post('/v1/session', {}, { cookie: second.cookie })
    assert.deepEqual(gone.body, { expired: true })
    assert.match(gone.set!, /Max-Age=0$/)

    // Who left without a connection ends it when the page opens again.
    const third = await site.post('/v1/login', { password: PASSWORD })
    const ended = await site.post('/v1/session', { end: true }, { cookie: third.cookie })
    assert.deepEqual(ended.body, {})
    assert.match(ended.set!, /Max-Age=0$/)
    assert.equal((await w.call('GET', '/v1/me', undefined, third.body.token)).status, 401)

    const fourth = await site.post('/v1/login', { password: PASSWORD }), hash = digest(fourth.body.token), record = w.kept.access!.credentials![hash]!
    const late = await world({ databaseUrl: w.url, kept: { ...w.kept, access: { ...w.kept.access, credentials: { [hash]: { ...record, seenAt: Date.now() - 3 * 3_600_000 } } } } }), after = await panel(late)
    try { assert.deepEqual((await after.post('/v1/session', {}, { cookie: fourth.cookie })).body, { expired: true }) } finally { await after.close(); await late.close() }
  } finally { await site.close(); await w.close() }
})

test('R110: o aplicativo troca a senha por uma credencial que não vence e vale também para a máquina desligada', { skip }, async () => {
  const w = await world()
  try {
    const token = await w.login()
    assert.equal((await w.call('POST', '/v1/device', { name: 'Celular' }, token)).status, 403)
    await w.elevate(token)
    const made = await w.call('POST', '/v1/device', { name: 'Celular' }, token)
    assert.equal(made.status, 201)
    assert.equal(made.body.id, digest(made.body.token))
    const record = w.kept.access!.credentials![made.body.id]!
    assert.deepEqual([record.kind, record.expiresAt, record.machine], ['device', undefined, undefined])
    // The password was typed for the login, not for this one: what asks for it asks again.
    assert.equal((await w.call('POST', '/v1/device', { name: 'Outro' }, made.body.token)).status, 403)
    await w.call('POST', '/v1/logout', {}, token)
    // A month without being used, and started again.
    const old = { ...record, createdAt: Date.now() - 30 * 86_400_000, seenAt: Date.now() - 30 * 86_400_000 }
    const later = await world({ databaseUrl: w.url, kept: { ...w.kept, access: { ...w.kept.access, credentials: { [made.body.id]: old } } } })
    try {
      const me = await later.call('GET', '/v1/me', undefined, made.body.token)
      assert.deepEqual([me.status, me.body.machines.map((item: Data) => item.id)], [200, ['casa', 'outro']])
      assert.equal((await later.call('GET', '/pc/casa/v1/inventory', undefined, made.body.token)).status, 503)
      await later.poll('casa')
      // It is in the list of the person, and ends there.
      const mine = await later.login(), logins = (await later.call('GET', '/v1/me/logins', undefined, mine)).body.items as Data[]
      const listed = logins.find(item => item.kind === 'device')!
      assert.equal(listed.name, 'Celular')
      assert.equal((await later.call('DELETE', '/v1/me/logins/' + listed.id, undefined, mine)).status, 200)
      assert.equal((await later.call('GET', '/v1/me', undefined, made.body.token)).status, 401)
    } finally { await later.close() }
  } finally { await w.close() }
})

test('R110: a credencial do aplicativo é só do que a pessoa alcança, e o aparelho pareado por código não ganha uma', { skip }, async () => {
  const w = await world()
  try {
    await addUser(w.directory!, 'dev', { name: 'Caio', grants: [{ machine: 'outro' }] })
    const token = await w.enter('caio')
    await w.elevate(token)
    const made = await w.call('POST', '/v1/device', { name: 'Celular do Caio' }, token)
    await w.poll('outro', { protocol: 3 })
    const me = await w.call('GET', '/v1/me', undefined, made.body.token)
    assert.deepEqual(me.body.machines.map((item: Data) => item.id), ['outro'])
    await w.poll('casa', { devices: [digest('por-codigo')] })
    assert.equal((await w.call('POST', '/v1/device', { name: 'X' }, 'por-codigo')).status, 403)
  } finally { await w.close() }
})

test('no painel que só esta máquina abre, o Safari recebe um cookie que ele aceita em http://localhost; fora dali, nunca', { skip }, async () => {
  const w = await world(), site = await panel(w), safari = 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15', here = { host: 'localhost:8787', origin: 'http://localhost:8787', 'sec-fetch-site': 'same-origin' }
  const login = (headers: Record<string, string>) => site.post('/v1/login', { password: PASSWORD }, { proto: 'http', headers })
  try {
    const entered = await login({ ...here, 'user-agent': safari })
    assert.match(entered.set!, /^otg-local=[\w-]{43}; Path=\/; HttpOnly; SameSite=Strict$/)
    assert.ok((await site.post('/v1/session', {}, { proto: 'http', headers: { ...here, 'user-agent': safari }, cookie: entered.cookie })).body.token)
    // The others take the secure one from localhost, and an address of the network gets none of this.
    assert.doesNotMatch((await login({ ...here, 'user-agent': safari.replace('Version/26.0', 'Chrome/150.0') })).set ?? '', /^otg-local/)
    assert.equal((await login({ host: 'painel.exemplo.com', origin: 'http://painel.exemplo.com', 'sec-fetch-site': 'same-origin', 'user-agent': safari })).set, undefined)
  } finally { await site.close(); await w.close() }
})
