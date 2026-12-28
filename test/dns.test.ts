import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { digest, errorReply, HttpError, secret, serve, type Data, type Request } from '../src/common.ts'
import { createDns, type DnsOptions } from '../src/dns.ts'
import { createHost } from '../src/host.ts'
import { connectRelay, createRelay } from '../src/relay.ts'
import { PASSWORD, webPassword } from './people.ts'
import { Store } from '../src/store.ts'

const get = (path: string, token = ''): Request => ({ path, token, method: 'GET' })
const post = (path: string, body: Data, token = '', requestId = randomUUID()): Request =>
  ({ path, token, body, method: 'POST', requestId })

async function readJsonBody(req: IncomingMessage): Promise<Data> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  if (!chunks.length) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Data
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

async function startMockDnsServers() {
  const captured = {
    hostingerRequests: [] as Array<{ method: string; url: string; auth: string; body: Data }>,
    cloudflareRequests: [] as Array<{ method: string; url: string; auth: string; body: Data }>,
    webhookRequests: [] as Array<{ method: string; url: string; auth: string; body: Data }>,
    cloudflareRecords: [
      { id: 'cf-rec-1', name: 'existing.meudominio.com', type: 'A', content: '198.51.100.1', ttl: 300, proxied: false },
    ],
  }

  /** What the next writings at Hostinger get instead of being done. */
  const refuse: { status: number; retryAfter?: number }[] = []
  const server = createServer(async (req, res) => {
    const url = req.url ?? '/'
    const method = req.method ?? 'GET'
    const auth = req.headers.authorization ?? ''
    const body = method === 'GET' ? {} : await readJsonBody(req)

    // Hostinger mock routes
    if (url.startsWith('/hostinger/')) {
      captured.hostingerRequests.push({ method, url, auth, body })
      if (auth !== 'Bearer host-tok-123') return sendJson(res, 401, { message: 'Unauthorized' })

      if (method === 'GET' && url === '/hostinger/api/domains/v1/portfolio') {
        return sendJson(res, 200, [
          { domain: 'meudominio.com', status: 'active', expires_at: '2027-01-01T00:00:00Z' },
        ])
      }
      if (method === 'GET' && url === '/hostinger/api/dns/v1/zones/meudominio.com') {
        return sendJson(res, 200, [
          { name: '@', type: 'A', ttl: 300, records: [{ content: '203.0.113.10' }] },
          { name: 'correio', type: 'MX', ttl: 300, records: [{ content: '10 mx.meudominio.com' }] },
          { name: 'parado', type: 'A', ttl: 300, records: [{ content: '203.0.113.42', is_disabled: true }] },
        ])
      }
      if (['POST', 'PATCH'].includes(method) && url === '/hostinger/api/dns/v1/zones/meudominio.com/records') {
        const no = refuse.shift()
        if (no) { if (no.retryAfter) res.setHeader('Retry-After', no.retryAfter); return sendJson(res, no.status, { message: 'Recusado' }) }
        return sendJson(res, 200, { message: 'Record saved' })
      }
      return sendJson(res, 404, { message: 'Not found' })
    }

    // Cloudflare mock routes
    if (url.startsWith('/cloudflare/')) {
      captured.cloudflareRequests.push({ method, url, auth, body })
      if (auth !== 'Bearer cf-tok-456') return sendJson(res, 401, { success: false, errors: [{ message: 'Invalid token' }] })

      const parsed = new URL(url, 'http://127.0.0.1')
      if (method === 'GET' && parsed.pathname === '/cloudflare/zones') {
        return sendJson(res, 200, {
          success: true,
          // The first one is another domain: taking it would write in the zone of somebody else.
          result: [{ id: 'zone-outra', name: 'outro.com', status: 'active' }, { id: 'zone-123', name: 'meudominio.com', status: 'active' }],
        })
      }
      if (method === 'GET' && parsed.pathname === '/cloudflare/zones/zone-123/dns_records') {
        const nameFilter = parsed.searchParams.get('name')
        const typeFilter = parsed.searchParams.get('type')
        const filtered = captured.cloudflareRecords.filter(r =>
          (!nameFilter || r.name === nameFilter) && (!typeFilter || r.type === typeFilter))
        return sendJson(res, 200, { success: true, result: filtered })
      }
      if (method === 'POST' && parsed.pathname === '/cloudflare/zones/zone-123/dns_records') {
        const created = {
          id: 'cf-rec-' + (captured.cloudflareRecords.length + 1),
          name: body.name,
          type: body.type,
          content: body.content,
          ttl: body.ttl,
          proxied: Boolean(body.proxied),
        }
        captured.cloudflareRecords.push(created)
        return sendJson(res, 200, { success: true, result: created })
      }
      if (method === 'PUT' && parsed.pathname.startsWith('/cloudflare/zones/zone-123/dns_records/')) {
        const recId = parsed.pathname.split('/').pop()!
        const rec = captured.cloudflareRecords.find(r => r.id === recId)
        if (!rec) return sendJson(res, 404, { success: false, errors: [{ message: 'Not found' }] })
        rec.content = body.content
        rec.ttl = body.ttl
        rec.proxied = Boolean(body.proxied)
        return sendJson(res, 200, { success: true, result: rec })
      }
      return sendJson(res, 404, { success: false, errors: [{ message: 'Not found' }] })
    }

    // Webhook mock route
    if (url.startsWith('/webhook/')) {
      captured.webhookRequests.push({ method, url, auth, body })
      if (auth !== 'Bearer hook-sec-789') return sendJson(res, 403, { error: 'Forbidden' })
      return sendJson(res, 200, { ok: true })
    }

    return sendJson(res, 404, { error: 'Unknown route' })
  })

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = (server.address() as AddressInfo).port
  const base = `http://127.0.0.1:${port}`
  return {
    base,
    hostingerBase: `${base}/hostinger`,
    cloudflareBase: `${base}/cloudflare`,
    webhookBase: `${base}/webhook`,
    captured, refuse,
    close: async () => {
      if (server.listening) {
        server.closeAllConnections()
        await new Promise<void>(resolve => server.close(() => resolve()))
      }
    },
  }
}

function createTempStore(options?: DnsOptions) {
  const dir = mkdtempSync(join(tmpdir(), 'otg-dns-test-'))
  const store = new Store(join(dir, 'test.sqlite'))
  const dns = createDns(store, options)
  return {
    dir,
    store,
    dns,
    close: () => {
      dns.close()
      store.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

test('configure salva tokens no Store e status() nunca vaza credenciais em texto plano', async () => {
  const env = createTempStore()
  try {
    const initial = await env.dns.status()
    assert.deepEqual(initial.configured, [])
    assert.equal(initial.defaultTargetIp, '')

    // The key of an older version stays until somebody erases it; no route writes one any more.
    env.store.configure('dns:hostingerToken', 'host-secret-value')
    await assert.rejects(env.dns.action({ action: 'configure', hostingerToken: 'outra-chave', defaultTargetIp: '203.0.113.1' }), { status: 409, message: /não fica mais nas máquinas/ })
    assert.deepEqual([env.store.setting('dns:hostingerToken'), env.store.setting('dns:defaultTargetIp')], ['host-secret-value', undefined])
    const updated = await env.dns.action({
      action: 'configure',
      cloudflareToken: 'cf-secret-value',
      webhookUrl: 'http://127.0.0.1:9999/hook?host={fqdn}&ip={value}',
      webhookSecret: 'wh-secret-value',
      defaultTargetIp: '203.0.113.55',
    })

    assert.deepEqual(updated.configured, ['hostingerToken', 'cloudflareToken', 'webhookUrl', 'webhookSecret'])
    assert.equal(updated.defaultTargetIp, '203.0.113.55')
    const serialized = JSON.stringify(updated)
    assert.equal(serialized.includes('host-secret-value'), false)
    assert.equal(serialized.includes('cf-secret-value'), false)
    assert.equal(serialized.includes('wh-secret-value'), false)
    assert.equal(serialized.includes('127.0.0.1:9999'), false)

    assert.equal(env.store.setting('dns:hostingerToken'), 'host-secret-value')
    assert.equal(env.store.setting('dns:cloudflareToken'), 'cf-secret-value')
    assert.equal(env.store.setting('dns:webhookSecret'), 'wh-secret-value')
    assert.equal(env.store.setting('dns:defaultTargetIp'), '203.0.113.55')

    // The secret goes to who already received it, and to nobody else.
    await env.dns.action({ action: 'configure', webhookUrl: 'http://127.0.0.1:9999/outro?nome={fqdn}' })
    assert.equal(env.store.setting('dns:webhookSecret'), 'wh-secret-value')
    await env.dns.action({ action: 'configure', webhookUrl: 'http://127.0.0.1:9998/hook' })
    assert.ok(!env.store.setting('dns:webhookSecret'))
    await env.dns.action({ action: 'configure', webhookUrl: 'http://127.0.0.1:9999/hook', webhookSecret: 'wh-secret-value' })
    assert.equal(env.store.setting('dns:webhookSecret'), 'wh-secret-value')

    // Partial update preserves existing tokens and clears explicitly empty fields
    const afterClear = await env.dns.action({ action: 'configure', cloudflareToken: '' })
    assert.deepEqual(afterClear.configured, ['hostingerToken', 'webhookUrl', 'webhookSecret'])
    assert.deepEqual((await env.dns.action({ action: 'configure', hostingerToken: '' })).configured, ['webhookUrl', 'webhookSecret'])
  } finally {
    env.close()
  }
})

test('Hostinger API: list-domains, list-records e upsert-record (um registro por vez)', async () => {
  const mock = await startMockDnsServers()
  const env = createTempStore({ hostingerBase: mock.hostingerBase })
  try {
    env.store.configure('dns:hostingerToken', 'chave-vencida')
    // Not a 401: the console would take it as its own login that ended.
    await assert.rejects(env.dns.action({ action: 'list-domains', provider: 'hostinger' }), (error: { status?: number }) => error.status === 409)
    env.store.configure('dns:hostingerToken', 'host-tok-123')

    const domains = await env.dns.action({ action: 'list-domains', provider: 'hostinger' })
    assert.equal(domains.domains.length, 1)
    assert.equal(domains.domains[0].domain, 'meudominio.com')

    const records = await env.dns.action({ action: 'list-records', provider: 'hostinger', domain: 'meudominio.com' })
    assert.equal(records.records[0].type, 'A')
    assert.deepEqual(records.records[0].values, ['203.0.113.10'])
    assert.deepEqual((await env.dns.action({ action: 'list-records', provider: 'hostinger', domain: 'meudominio.com', name: 'livre' })).records, [])

    const upserted = await env.dns.action({
      action: 'upsert-record',
      provider: 'hostinger',
      domain: 'MEUDOMINIO.COM',
      name: 'APP',
      type: 'A',
      value: '203.0.113.42',
      ttl: 600,
    })
    assert.equal(upserted.ok, true)
    assert.equal(upserted.fqdn, 'app.meudominio.com')

    const saved = mock.captured.hostingerRequests.find(r => r.method === 'POST')
    assert.ok(saved, 'Esperava a criação de um registro na Hostinger')
    assert.equal(saved.url, '/hostinger/api/dns/v1/zones/meudominio.com/records')
    assert.equal(saved.auth, 'Bearer host-tok-123')
    assert.deepEqual(saved.body, { name: 'app', type: 'A', content: '203.0.113.42', ttl: 600 })

    // What is there may be the site of somebody: here nobody knows who made it, so it is told and never changed.
    const root = { action: 'upsert-record', provider: 'hostinger', domain: 'meudominio.com', name: '@', type: 'A', ttl: 300 }
    const writes = () => mock.captured.hostingerRequests.filter(r => r.method !== 'GET').length
    const before = writes()
    for (const ttl of [300, 900]) assert.equal((await env.dns.action({ ...root, value: '203.0.113.10', ttl })).unchanged, true)
    for (const more of [{}, { onlyIfFree: true }]) await assert.rejects(env.dns.action({ ...root, value: '203.0.113.99', ...more }), { status: 409, message: /já aponta para 203\.0\.113\.10/ })
    await assert.rejects(env.dns.action({ ...root, type: 'CNAME', value: 'outro.com' }), /já tem um registro A/)
    assert.equal(writes(), before)
  } finally {
    env.close()
    await mock.close()
  }
})

test('Endereço de projeto criado pelo PC: só com token e IP salvos, só se estiver livre', async () => {
  const mock = await startMockDnsServers()
  const env = createTempStore({ hostingerBase: mock.hostingerBase })
  const writes = () => mock.captured.hostingerRequests.filter(r => r.method !== 'GET')
  try {
    const ask = { action: 'provision', domain: 'meudominio.com', name: 'novo', ttl: 60 }
    await assert.rejects(env.dns.action(ask), /conecte a conta em Ajustes, Provedor/)
    env.store.configure('dns:hostingerToken', 'host-tok-123')
    await assert.rejects(env.dns.action(ask), /IP padrão da VPS na aba Rede da máquina/)
    await env.dns.action({ action: 'configure', defaultTargetIp: '203.0.113.42' })
    assert.deepEqual(await env.dns.action(ask), { fqdn: 'novo.meudominio.com', ttl: 60, created: true })
    assert.deepEqual(writes().map(r => [r.method, r.body]), [['POST', { name: 'novo', type: 'A', content: '203.0.113.42', ttl: 60 }]])
    await assert.rejects(env.dns.action({ ...ask, name: '@' }), /já está em uso/)
    // Only the mail lives there, and one that is off is not ready: neither is free.
    for (const [name, said] of [['correio', /já está em uso \(MX/], ['parado', /desativado no painel da Hostinger/]] as const) await assert.rejects(env.dns.action({ ...ask, name }), { status: 409, message: said })
    await assert.rejects(env.dns.action({ action: 'upsert-record', provider: 'hostinger', domain: 'meudominio.com', name: 'parado', type: 'A', value: '203.0.113.42' }), /desativado/)
    assert.equal(writes().length, 1)
    // Insisting is what gets an address blocked: one writing, and how long to wait goes to who asked.
    mock.refuse.push({ status: 429, retryAfter: 41 })
    await assert.rejects(env.dns.action({ ...ask, name: 'outro' }), (error: HttpError) => error.status === 429 && error.data.retryAfter === 41)
    assert.equal(writes().length, 2)
    mock.refuse.push({ status: 422 })
    assert.deepEqual(await env.dns.action({ ...ask, name: 'outro' }), { fqdn: 'outro.meudominio.com', ttl: 300, created: true })
    mock.refuse.push({ status: 409 })
    await assert.rejects(env.dns.action({ ...ask, name: 'mais-um' }), { status: 409 })
    assert.equal(writes().length, 5)
  } finally {
    env.close()
    await mock.close()
  }
})

test('Cloudflare API e Webhook DNS: list-domains, criação sem sobrescrever e webhook com placeholders', async () => {
  const mock = await startMockDnsServers()
  const env = createTempStore({ cloudflareBase: mock.cloudflareBase })
  try {
    await env.dns.action({
      action: 'configure',
      cloudflareToken: 'cf-tok-456',
      webhookUrl: `${mock.webhookBase}/update?domain={domain}&name={name}&fqdn={fqdn}&type={type}&value={value}&ttl={ttl}`,
      webhookSecret: 'hook-sec-789',
    })

    const zones = await env.dns.action({ action: 'list-domains', provider: 'cloudflare' })
    assert.deepEqual(zones.domains.map((item: Data) => [item.id, item.domain]), [['zone-outra', 'outro.com'], ['zone-123', 'meudominio.com']])
    await assert.rejects(env.dns.action({ action: 'upsert-record', provider: 'cloudflare', domain: 'outro.com', name: 'a', type: 'A', value: '198.51.100.77' }), { status: 404 })

    // New record -> POST
    const created = await env.dns.action({
      action: 'upsert-record',
      provider: 'cloudflare',
      domain: 'meudominio.com',
      name: 'api',
      type: 'A',
      value: '198.51.100.77',
      ttl: 300,
      proxied: true,
    })
    assert.equal(created.ok, true)
    assert.equal(created.updated, false)
    assert.equal(created.fqdn, 'api.meudominio.com')
    assert.ok(mock.captured.cloudflareRequests.some(r => r.method === 'POST' && r.body.name === 'api.meudominio.com' && r.body.proxied === true))

    // What is already there is of somebody: the same value is ready, another one is not put in its place.
    const there = { action: 'upsert-record', provider: 'cloudflare', domain: 'meudominio.com', name: 'existing' }
    assert.equal((await env.dns.action({ ...there, type: 'A', value: '198.51.100.1' })).unchanged, true)
    await assert.rejects(env.dns.action({ ...there, type: 'A', value: '198.51.100.99' }), { status: 409, message: /já tem um registro A \(198\.51\.100\.1\)/ })
    await assert.rejects(env.dns.action({ ...there, type: 'CNAME', value: 'outro.com' }), { status: 409 })

    // What the screen asks about: only the records of that name, and a name somebody took is not changed without asking.
    const here = await env.dns.action({ action: 'list-records', provider: 'cloudflare', domain: 'meudominio.com', name: 'existing' })
    assert.deepEqual(here.records.map((item: Data) => [item.name, item.values]), [['existing.meudominio.com', ['198.51.100.1']]])
    assert.ok(mock.captured.cloudflareRequests.some(r => r.url.includes('per_page=100&name=existing.meudominio.com')))
    const changes = mock.captured.cloudflareRequests.filter(r => r.method !== 'GET').length
    await assert.rejects(env.dns.action({ action: 'upsert-record', provider: 'cloudflare', domain: 'meudominio.com', name: 'existing', type: 'A', value: '198.51.100.5', onlyIfFree: true }), /já tem um registro A/)
    assert.equal(mock.captured.cloudflareRequests.filter(r => r.method !== 'GET').length, changes)

    // Webhook
    const hookRes = await env.dns.action({
      action: 'upsert-record',
      provider: 'webhook',
      domain: 'meudominio.com',
      name: 'cdn',
      type: 'CNAME',
      value: 'edge.provedor.com',
      ttl: 600,
    })
    assert.equal(hookRes.ok, true)
    assert.equal(mock.captured.webhookRequests.length, 1)
    const wh = mock.captured.webhookRequests[0]
    assert.equal(wh.method, 'POST')
    assert.equal(wh.auth, 'Bearer hook-sec-789')
    assert.match(wh.url, /fqdn=cdn\.meudominio\.com/)
    assert.match(wh.url, /type=CNAME/)
    assert.deepEqual(wh.body, {
      domain: 'meudominio.com',
      name: 'cdn',
      fqdn: 'cdn.meudominio.com',
      type: 'CNAME',
      value: 'edge.provedor.com',
      ttl: 600,
    })
  } finally {
    env.close()
    await mock.close()
  }
})

test('modo manual retorna instruções estruturadas e verify valida propagação com resolver mockado', async () => {
  const resolver = {
    resolve4: async (host: string) => (host === 'app.meudominio.com' ? ['203.0.113.10'] : ['198.51.100.1']),
    resolve6: async () => ['2001:db8::1'],
    resolveCname: async (host: string) => {
      if (host === 'www.meudominio.com') return ['app.meudominio.com.']
      throw new Error('queryCname ENODATA')
    },
  }
  const env = createTempStore({ resolver })
  try {
    const manual = await env.dns.action({
      action: 'upsert-record',
      provider: 'manual',
      domain: 'meudominio.com',
      name: 'app',
      type: 'A',
      value: '203.0.113.10',
      ttl: 300,
    })
    assert.equal(manual.manual, true)
    assert.equal(manual.fqdn, 'app.meudominio.com')
    assert.deepEqual(manual.record, { type: 'A', name: 'app', value: '203.0.113.10', ttl: 300 })
    assert.match(manual.instructions, /203\.0\.113\.10/)

    const matchA = await env.dns.action({
      action: 'verify',
      domain: 'meudominio.com',
      name: 'app',
      type: 'A',
      value: '203.0.113.10',
    })
    assert.equal(matchA.matched, true)
    assert.deepEqual(matchA.actual, ['203.0.113.10'])

    const mismatchA = await env.dns.action({
      action: 'verify',
      domain: 'meudominio.com',
      name: 'other',
      type: 'A',
      value: '203.0.113.10',
    })
    assert.equal(mismatchA.matched, false)
    assert.deepEqual(mismatchA.actual, ['198.51.100.1'])

    const matchCname = await env.dns.action({
      action: 'verify',
      domain: 'meudominio.com',
      name: 'www',
      type: 'CNAME',
      value: 'app.meudominio.com',
    })
    assert.equal(matchCname.matched, true)

    const missingCname = await env.dns.action({
      action: 'verify',
      domain: 'meudominio.com',
      name: 'missing',
      type: 'CNAME',
      value: 'app.meudominio.com',
    })
    assert.equal(missingCname.matched, false)
    assert.match(missingCname.error, /ENODATA/)
  } finally {
    env.close()
  }
})

test('validações de segurança rejeitam domínio, IP, TTL, webhookUrl e slug inválidos', async () => {
  const env = createTempStore()
  try {
    const cases: Array<[Data, string]> = [
      [{ action: 'upsert-record', provider: 'manual', domain: 'localhost', name: 'app', type: 'A', value: '1.2.3.4' }, 'domínio sem TLD'],
      [{ action: 'upsert-record', provider: 'manual', domain: '-bad.com', name: 'app', type: 'A', value: '1.2.3.4' }, 'domínio com hífen inicial'],
      [{ action: 'upsert-record', provider: 'manual', domain: 'meudominio.com', name: '../bad', type: 'A', value: '1.2.3.4' }, 'subdomínio inválido'],
      [{ action: 'upsert-record', provider: 'manual', domain: 'meudominio.com', name: 'app', type: 'A', value: '999.999.1.1' }, 'IPv4 inválido em A'],
      [{ action: 'upsert-record', provider: 'manual', domain: 'meudominio.com', name: 'app', type: 'A', value: 'app.outro.com' }, 'hostname em A'],
      [{ action: 'upsert-record', provider: 'manual', domain: 'meudominio.com', name: 'app', type: 'AAAA', value: '1.2.3.4' }, 'IPv4 em AAAA'],
      [{ action: 'upsert-record', provider: 'manual', domain: 'meudominio.com', name: 'app', type: 'CNAME', value: '1.2.3.4' }, 'IP em CNAME'],
      [{ action: 'upsert-record', provider: 'manual', domain: 'meudominio.com', name: 'app', type: 'A', value: '1.2.3.4', ttl: 10 }, 'TTL abaixo do mínimo'],
      [{ action: 'configure', webhookUrl: 'http://webhook.externo.com/hook' }, 'webhook HTTP não loopback'],
      [{ action: 'configure', defaultTargetIp: 'nao-e-ip' }, 'defaultTargetIp inválido'],
      [{ action: 'local-expose', slug: 'Bad_Slug!', port: 5173 }, 'slug inválido'],
      [{ action: 'local-expose', slug: 'meu-app', port: 70000 }, 'porta fora da faixa'],
    ]

    for (const [payload, label] of cases) {
      await assert.rejects(() => env.dns.action(payload), (err: any) => err?.status === 400, `Esperava 400 para ${label}`)
    }
  } finally {
    env.close()
  }
})

test('local-expose e local-unexpose funcionam com mock de dev-proxy e fallback mDNS', async () => {
  const env = createTempStore()
  const binDir = join(env.dir, 'bin')
  mkdirSync(binDir, { recursive: true })
  const prevPath = process.env.PATH
  const logFile = join(env.dir, 'dev-proxy.log')

  const devProxyBin = join(binDir, 'dev-proxy')
  writeFileSync(devProxyBin, `#!/bin/sh
echo "$@" >> "${logFile}"
if [ "$1" = "status" ]; then
  echo '{"domain":"dev.exemplo.com","services":[{"slug":"meu-app","port":5173,"manual":true,"alive":true}]}'
  exit 0
fi
if [ "$1" = "expose" ]; then
  exit 0
fi
if [ "$1" = "unexpose" ]; then
  exit 0
fi
exit 0
`)
  chmodSync(devProxyBin, 0o755)

  try {
    process.env.PATH = [binDir, dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter)
    const exposed = await env.dns.action({ action: 'local-expose', slug: 'meu-app', port: 5173, mode: 'dev-proxy' })
    assert.equal(exposed.ok, true)
    assert.equal(exposed.mode, 'dev-proxy')
    assert.equal(exposed.url, 'https://meu-app.dev.exemplo.com')

    const status = await env.dns.status()
    assert.equal(status.devProxyAvailable, true)
    assert.equal(status.localRoutes.length, 1)
    assert.equal(status.localRoutes[0].slug, 'meu-app')

    const unexposed = await env.dns.action({ action: 'local-unexpose', slug: 'meu-app', mode: 'dev-proxy' })
    assert.equal(unexposed.ok, true)

    // Fallback mDNS mode (no dev-proxy in PATH)
    process.env.PATH = [dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter)
    const mdnsExposed = await env.dns.action({ action: 'local-expose', slug: 'wearphone', port: 8080, mode: 'mdns' })
    assert.equal(mdnsExposed.ok, true)
    assert.equal(mdnsExposed.mode, 'mdns')
    assert.equal(mdnsExposed.hostname, 'wearphone.local')
    assert.equal(mdnsExposed.url, 'http://wearphone.local:8080')
    assert.equal(mdnsExposed.caddySnippet, 'wearphone.local { reverse_proxy 127.0.0.1:8080 }')

    const statusAfterMdns = await env.dns.status()
    assert.equal(statusAfterMdns.mdnsRoutes.length, 1)
    await env.dns.action({ action: 'local-unexpose', slug: 'wearphone', mode: 'mdns' })
    assert.equal((await env.dns.status()).mdnsRoutes.length, 0)
  } finally {
    process.env.PATH = prevPath
    env.close()
  }
})

test('createRelay encaminha GET /v1/dns e POST /v1/dns para o host', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'otg-dns-relay-'))
  const projectDir = join(dir, 'app')
  mkdirSync(projectDir, { recursive: true })
  const store = new Store(join(dir, 'test.sqlite'))
  const host = createHost({ id: 'casa', name: 'Casa', projects: [{ id: 'app', name: 'App', cwd: projectDir }] }, store)
  const hostKey = secret()
  const relay = createRelay({ casa: digest(hostKey) }, { poll: 50, job: 500, online: 1000 }, webPassword)
  const call = async (req: Request) => {
    try { return await relay(req) } catch (error) { return errorReply(error) }
  }

  try {
    assert.equal((await host.handle(get('/v1/dns'))).status, 401)
    const token = store.pair(store.issuePairing(), 'Celular')
    const hashes = store.deviceHashes()

    // Forward GET /v1/dns
    const pollGet = call(post('/host/casa/poll', { devices: hashes }, hostKey))
    const clientGet = call(get('/pc/casa/v1/dns', token))
    const jobGet = await pollGet
    assert.equal(jobGet.body.job.request.path, '/v1/dns')
    const hostGetReply = await host.handle(jobGet.body.job.request)
    await call(post('/host/casa/result', { id: jobGet.body.job.id, result: hostGetReply }, hostKey))
    const finalGet = await clientGet
    assert.equal(finalGet.status, 200)
    assert.ok(Array.isArray(finalGet.body.configured))
    assert.ok(Array.isArray(finalGet.body.localRoutes))
    assert.ok(Array.isArray(finalGet.body.mdnsRoutes))

    // Changing DNS asks for the password, which a paired device confirms too.
    const upsert = { action: 'upsert-record', provider: 'manual', domain: 'exemplo.com.br', name: 'app', type: 'A', value: '203.0.113.10' }
    assert.equal((await call(post('/pc/casa/v1/dns', upsert, token))).body.elevate, true)
    assert.equal((await call(post('/v1/elevate', { password: PASSWORD }, token))).status, 200)

    // Forward POST /v1/dns (manual upsert)
    const pollPost = call(post('/host/casa/poll', { devices: hashes }, hostKey))
    const clientPost = call(post('/pc/casa/v1/dns', upsert, token))
    const jobPost = await pollPost
    assert.equal(jobPost.body.job.request.path, '/v1/dns')
    const hostPostReply = await host.handle(jobPost.body.job.request)
    await call(post('/host/casa/result', { id: jobPost.body.job.id, result: hostPostReply }, hostKey))
    const finalPost = await clientPost
    assert.equal(finalPost.status, 200)
    assert.equal(finalPost.body.manual, true)
    assert.equal(finalPost.body.fqdn, 'app.exemplo.com.br')
  } finally {
    host.close()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('HTTP loopback via createRelay + connectRelay atende GET e POST /v1/dns', { skip: process.env.OTG_TEST_LOOPBACK !== '1' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'otg-dns-loopback-'))
  const projectDir = join(dir, 'app')
  mkdirSync(projectDir, { recursive: true })
  const store = new Store(join(dir, 'test.sqlite'))
  const host = createHost({ id: 'casa', name: 'Casa', projects: [{ id: 'app', name: 'App', cwd: projectDir }] }, store)
  const hostKey = secret()
  const server = serve({ bind: '127.0.0.1', port: 0, web: false }, createRelay({ casa: digest(hostKey) }, { poll: 40, job: 1500, online: 2000 }, webPassword))
  const abort = new AbortController()
  let connector: Promise<void> | undefined

  try {
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    const token = store.pair(store.issuePairing(), 'Web')
    connector = connectRelay(base, 'casa', hostKey, host.handle, () => store.deviceHashes(), abort.signal)

    let res = await fetch(`${base}/pc/casa/v1/dns`, { headers: { Authorization: 'Bearer ' + token } })
    for (let i = 0; res.status === 503 && i < 15; i++) {
      await wait(30)
      res = await fetch(`${base}/pc/casa/v1/dns`, { headers: { Authorization: 'Bearer ' + token } })
    }
    assert.equal(res.status, 200)
    const statusBody = await res.json() as Data
    assert.ok(Array.isArray(statusBody.configured))

    await fetch(`${base}/v1/elevate`, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) })
    const postRes = await fetch(`${base}/pc/casa/v1/dns`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'configure', defaultTargetIp: '203.0.113.88' }),
    })
    assert.equal(postRes.status, 200)
    const postBody = await postRes.json() as Data
    assert.equal(postBody.defaultTargetIp, '203.0.113.88')
  } finally {
    abort.abort()
    await connector
    if (server.listening) {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
    host.close()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
