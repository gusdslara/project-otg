import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { digest, errorReply, reply, secret, serve, type Data, type Request } from '../src/common.ts'
import { unitPlaces } from '../src/dev/units.ts'
import { createHost } from '../src/host.ts'
import { tunnelTiming } from '../src/runtime.ts'
import { connectRelay, createRelay } from '../src/relay.ts'
import { PASSWORD, webPassword } from './people.ts'
import { Store } from '../src/store.ts'

const get = (path: string, token = ''): Request => ({ path, token, method: 'GET' })
const post = (path: string, body: Data, token = '', requestId = randomUUID()): Request =>
  ({ path, token, body, method: 'POST', requestId })

function workspace(extraConfig: Data = {}) {
  const path = mkdtempSync(join(tmpdir(), 'otg-runtime-test-'))
  const projectDir = join(path, 'app')
  mkdirSync(projectDir, { recursive: true })
  const store = new Store(join(path, 'test.sqlite'))
  const config: Data = {
    id: 'casa',
    name: 'Casa',
    projects: [{ id: 'app', name: 'App Teste', cwd: projectDir }],
    ...extraConfig,
  }
  const host = createHost(config, store)
  return {
    path,
    projectDir,
    store,
    config,
    host,
    close: () => {
      host.close()
      store.close()
      rmSync(path, { recursive: true, force: true })
    },
  }
}

async function until<T>(poll: () => Promise<T | undefined> | T | undefined, attempts = 150): Promise<T> {
  for (let i = 0; i < attempts; i++) {
    const result = await poll()
    if (result !== undefined) return result
    await wait(30)
  }
  throw new Error('Tempo de espera do teste excedido.')
}

test('GET /v1/runtime exige autenticação e retorna estrutura completa', async () => {
  const app = workspace({
    tunnel: { target: 'ubuntu@vps.exemplo.com', defaultRemotePort: 18080, publicBaseUrl: 'https://dev.exemplo.com' },
  })
  try {
    assert.equal((await app.host.handle(get('/v1/runtime'))).status, 401)
    const token = app.store.pair(app.store.issuePairing(), 'Navegador')
    const res = await app.host.handle(get('/v1/runtime', token))
    assert.equal(res.status, 200)
    assert.ok(Array.isArray(res.body.servers))
    assert.ok(Array.isArray(res.body.containers))
    assert.ok(Array.isArray(res.body.tunnels))
    assert.ok(Array.isArray(res.body.managed))
    assert.equal(typeof res.body.devProxy?.available, 'boolean')
    assert.equal(res.body.tunnelConfigured, true)
    assert.equal(typeof res.body.now, 'number')
  } finally {
    app.close()
  }
})

test('createRelay encaminha GET /v1/runtime e POST /v1/runtime para o host', async () => {
  const hostKey = secret()
  const relay = createRelay({ casa: digest(hostKey) }, { poll: 50, job: 500, online: 1000 }, webPassword)
  const call = async (req: Request) => {
    try { return await relay(req) } catch (error) { return errorReply(error) }
  }
  const app = workspace()
  try {
    const token = app.store.pair(app.store.issuePairing(), 'Celular')
    const hashes = app.store.deviceHashes()

    // Forward GET /v1/runtime
    const pollGet = call(post('/host/casa/poll', { devices: hashes }, hostKey))
    const clientGet = call(get('/pc/casa/v1/runtime', token))
    const jobGet = await pollGet
    assert.equal(jobGet.body.job.request.path, '/v1/runtime')
    assert.equal(jobGet.body.job.request.method, 'GET')
    const hostGetReply = await app.host.handle(jobGet.body.job.request)
    await call(post('/host/casa/result', { id: jobGet.body.job.id, result: hostGetReply }, hostKey))
    const finalGet = await clientGet
    assert.equal(finalGet.status, 200)
    assert.ok(Array.isArray(finalGet.body.servers))

    // A container asks for a password of a few minutes ago at most.
    const refused = await call(post('/pc/casa/v1/runtime', { action: 'container', id: '../etc', op: 'start' }, token))
    assert.deepEqual([refused.status, refused.body.elevate, refused.body.fresh], [403, true, true])
    assert.equal((await call(post('/v1/elevate', { password: PASSWORD }, token))).status, 200)

    // Forward POST /v1/runtime (validation error propagated cleanly)
    const pollPost = call(post('/host/casa/poll', { devices: hashes }, hostKey))
    const clientPost = call(post('/pc/casa/v1/runtime', { action: 'container', id: '../etc', op: 'start' }, token))
    const jobPost = await pollPost
    assert.equal(jobPost.body.job.request.path, '/v1/runtime')
    assert.equal(jobPost.body.job.request.method, 'POST')
    const hostPostReply = await app.host.handle(jobPost.body.job.request)
    await call(post('/host/casa/result', { id: jobPost.body.job.id, result: hostPostReply }, hostKey))
    const finalPost = await clientPost
    assert.equal(finalPost.status, 400)
  } finally {
    app.close()
  }
})

test('HTTP loopback via createRelay + connectRelay atende GET e POST /v1/runtime', { skip: process.env.OTG_TEST_LOOPBACK !== '1' }, async () => {
  const app = workspace()
  const hostKey = secret()
  const server = serve({ bind: '127.0.0.1', port: 0, web: false }, createRelay({ casa: digest(hostKey) }, { poll: 40, job: 1500, online: 2000 }, webPassword))
  const abort = new AbortController()
  let connector: Promise<void> | undefined
  try {
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    const token = app.store.pair(app.store.issuePairing(), 'Web')
    connector = connectRelay(base, 'casa', hostKey, app.host.handle, () => app.store.deviceHashes(), abort.signal)

    let res = await fetch(`${base}/pc/casa/v1/runtime`, { headers: { Authorization: 'Bearer ' + token } })
    for (let i = 0; res.status === 503 && i < 15; i++) {
      await wait(30)
      res = await fetch(`${base}/pc/casa/v1/runtime`, { headers: { Authorization: 'Bearer ' + token } })
    }
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.ok(Array.isArray(body.servers))

    await fetch(`${base}/v1/elevate`, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) })
    const postRes = await fetch(`${base}/pc/casa/v1/runtime`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'tunnel-open', localPort: 99999, target: 'ubuntu@vps' }),
    })
    assert.equal(postRes.status, 400)
  } finally {
    abort.abort()
    await connector
    if (server.listening) {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
    app.close()
  }
})

test('validações de segurança rejeitam entradas maliciosas e PIDs fora dos projetos', async () => {
  const app = workspace()
  const outsideChild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    cwd: tmpdir(),
    stdio: 'ignore',
  })
  try {
    const token = app.store.pair(app.store.issuePairing(), 'Admin')

    // SSH target with flags or invalid syntax
    for (const target of ['-oProxyCommand=id', '--help', '-v', 'user@host;rm -rf /', 'user@host foo', '']) {
      const res = await app.host.handle(post('/v1/runtime', { action: 'tunnel-open', localPort: 5173, target }, token))
      assert.equal(res.status, 400, `Esperava 400 para target="${target}"`)
    }

    // Invalid localPort
    for (const localPort of [0, -1, 65536, 1.5, 'abc', null]) {
      const res = await app.host.handle(post('/v1/runtime', { action: 'tunnel-open', localPort, target: 'ubuntu@vps' }, token))
      assert.equal(res.status, 400, `Esperava 400 para localPort=${String(localPort)}`)
    }

    // Invalid remotePort
    for (const remotePort of [80, 1023, 65536, -10]) {
      const res = await app.host.handle(post('/v1/runtime', { action: 'tunnel-open', localPort: 5173, remotePort, target: 'ubuntu@vps' }, token))
      assert.equal(res.status, 400, `Esperava 400 para remotePort=${remotePort}`)
    }

    // Invalid container ID / op
    for (const badId of ['../etc', '; rm -rf /', '-bad', 'abc def', '']) {
      const res = await app.host.handle(post('/v1/runtime', { action: 'container', id: badId, op: 'start' }, token))
      assert.equal(res.status, 400, `Esperava 400 para container id="${badId}"`)
      const logsRes = await app.host.handle(post('/v1/runtime', { action: 'logs', kind: 'container', id: badId }, token))
      assert.equal(logsRes.status, 400, `Esperava 400 para logs container id="${badId}"`)
    }
    assert.equal((await app.host.handle(post('/v1/runtime', { action: 'container', id: 'meu-app', op: 'rm' }, token))).status, 400)

    // stop-process protection against PID 1 and PID outside projects
    assert.equal((await app.host.handle(post('/v1/runtime', { action: 'stop-process', pid: 1 }, token))).status, 400)
    assert.equal((await app.host.handle(post('/v1/runtime', { action: 'stop-process', pid: 0 }, token))).status, 400)
    assert.ok(outsideChild.pid && outsideChild.pid > 1)
    const outsideStop = await app.host.handle(post('/v1/runtime', { action: 'stop-process', pid: outsideChild.pid }, token))
    assert.equal(outsideStop.status, 403)
    // Verify the external process is still alive
    assert.doesNotThrow(() => process.kill(outsideChild.pid!, 0))
  } finally {
    try { outsideChild.kill('SIGTERM') } catch {}
    app.close()
  }
})

test('start-dev + logs + detecção de porta + stop-process em projeto com package.json', async () => {
  const app = workspace()
  const prevPath = process.env.PATH, places = { ...unitPlaces }
  try {
    unitPlaces.system = join(app.path, 'nao-ha')
    // No systemd in sight, so the server is a process of its own and nothing is written in the one of this machine.
    const binDir = join(app.path, 'bin'), nodeBin = dirname(process.execPath)
    mkdirSync(binDir)
    for (const name of ['systemctl', 'systemd-run', 'devctl']) writeFileSync(join(binDir, name), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
    process.env.PATH = [binDir, nodeBin, '/usr/bin', '/bin'].join(delimiter)

    writeFileSync(join(app.projectDir, 'server.mjs'), `
import { createServer } from 'node:http';
const srv = createServer((_, reply) => reply.end('oi'));
srv.listen(process.env.PORT, '127.0.0.1', () => {
  const addr = srv.address();
  console.log('DEV_READY:' + addr.port);
});
process.on('SIGTERM', () => { srv.closeAllConnections(); srv.close(() => process.exit(0)); });
`)
    writeFileSync(join(app.projectDir, 'package.json'), JSON.stringify({
      name: 'app-teste',
      scripts: { dev: 'node server.mjs' },
    }))

    const token = app.store.pair(app.store.issuePairing(), 'Desktop')
    const started = await app.host.handle(post('/v1/runtime', { action: 'start-dev', project: 'app' }, token))
    assert.equal(started.status, 200)
    assert.equal(started.body.project, 'app')
    assert.equal(started.body.running, true)
    const procId = started.body.id as string

    const readyLine = await until(async () => {
      const res = await app.host.handle(post('/v1/runtime', { action: 'logs', kind: 'managed', id: procId }, token))
      const match = /DEV_READY:(\d+)/.exec(String(res.body.logs || ''))
      return match ? Number(match[1]) : undefined
    })
    assert.ok(readyLine > 0)

    const inspected = await app.host.handle(get('/v1/runtime', token))
    assert.equal(inspected.status, 200)
    const detected = inspected.body.servers.find((s: Data) => s.port === readyLine)
    assert.ok(detected, `Esperava detectar a porta ${readyLine} em servers`)
    assert.equal(detected.projectId, 'app')
    assert.equal(detected.managed, true)

    const stopped = await app.host.handle(post('/v1/runtime', { action: 'stop-process', id: procId }, token))
    assert.equal(stopped.status, 200)

    await until(async () => {
      const state = await app.host.handle(get('/v1/runtime', token))
      const entry = state.body.managed.find((m: Data) => m.id === procId)
      return entry && entry.running === false ? entry : undefined
    })
  } finally {
    Object.assign(unitPlaces, places)
    process.env.PATH = prevPath
    app.close()
  }
})

test('só containers de projetos cadastrados e servidores do painel podem ser controlados', async () => {
  const app = workspace()
  const prevPath = process.env.PATH
  const binDir = join(app.path, 'bin-docker')
  mkdirSync(binDir, { recursive: true })
  const agent = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: app.projectDir })
  try {
    writeFileSync(join(binDir, 'docker'), `#!/bin/sh
if [ "$1" = inspect ]; then
  for last; do :; done
  if [ "$last" = meu ]; then echo "${app.projectDir}"; else echo "/srv/outro"; fi
  exit 0
fi
if [ "$1" = ps ]; then
  echo '{"ID":"a1","Names":"meu","Labels":"x=1,com.docker.compose.project.working_dir=${app.projectDir},y=2"}'
  echo '{"ID":"b2","Names":"outro","Labels":""}'
  exit 0
fi
echo "$@" >> "${join(app.path, 'docker.log')}"
`, { mode: 0o700 })
    process.env.PATH = [binDir, prevPath ?? ''].join(delimiter)
    const token = app.store.pair(app.store.issuePairing(), 'Celular')
    const act = async (body: Data) => (await app.host.handle(post('/v1/runtime', body, token))).status
    assert.equal(await act({ action: 'container', id: 'meu', op: 'restart' }), 200)
    assert.equal(await act({ action: 'container', id: 'outro', op: 'restart' }), 403)
    assert.equal(await act({ action: 'logs', kind: 'container', id: 'outro' }), 403)
    const listed = (await app.host.handle(get('/v1/runtime', token))).body.containers
    assert.deepEqual(listed.map((item: Data) => item.controllable), [true, false])
    // It runs inside the project but is not a server: an agent or an editor, for example.
    assert.equal(await act({ action: 'stop-process', pid: agent.pid }), 403)
    assert.equal(agent.exitCode, null)
  } finally {
    process.env.PATH = prevPath
    agent.kill()
    app.close()
  }
})

test('túnel SSH e modo dev-proxy com mocks seguros em PATH', async () => {
  const app = workspace({
    tunnel: { target: 'ubuntu@dev.exemplo.com', defaultRemotePort: 18080, publicBaseUrl: 'https://preview.exemplo.com' },
  })
  const prevPath = process.env.PATH
  const binDir = join(app.path, 'bin')
  mkdirSync(binDir, { recursive: true })
  try {
    // 1) Mock ssh failing immediately -> 502. Starting a program can take a while in a busy machine.
    tunnelTiming.settleMs = 30_000
    const sshPath = join(binDir, 'ssh')
    writeFileSync(sshPath, `#!/bin/sh
# The reason reaches the pipe after ssh is gone, which happens on a busy machine.
(sleep 0.05; echo "Permission denied (publickey)." >&2) &
exit 255
`, { mode: 0o700 })
    process.env.PATH = [binDir, prevPath ?? ''].filter(Boolean).join(delimiter)

    const token = app.store.pair(app.store.issuePairing(), 'Celular')
    const failed = await app.host.handle(post('/v1/runtime', { action: 'tunnel-open', localPort: 5173 }, token))
    assert.equal(failed.status, 502)
    assert.match(failed.body.error, /Permission denied/)
    tunnelTiming.settleMs = 800

    // 2) Mock ssh staying connected -> active tunnel + tunnel-close
    writeFileSync(sshPath, `#!/bin/sh
trap 'exit 0' TERM INT
while true; do sleep 1; done
`, { mode: 0o700 })

    const opened = await app.host.handle(post('/v1/runtime', { action: 'tunnel-open', localPort: 5173 }, token))
    assert.equal(opened.status, 200)
    assert.equal(opened.body.status, 'active')
    assert.equal(opened.body.localPort, 5173)
    assert.equal(opened.body.remotePort, 18080)
    assert.equal(opened.body.url, 'https://preview.exemplo.com')

    const state = await app.host.handle(get('/v1/runtime', token))
    assert.equal(state.body.tunnels.length, 1)

    const closed = await app.host.handle(post('/v1/runtime', { action: 'tunnel-close', id: opened.body.id }, token))
    assert.equal(closed.status, 200)
    const afterClose = await app.host.handle(get('/v1/runtime', token))
    assert.equal(afterClose.body.tunnels.length, 0)

    // 3) Mock dev-proxy
    writeFileSync(join(binDir, 'dev-proxy'), `#!/bin/sh
echo "Exposed at https://dev.exemplo.com/p/5173/"
`, { mode: 0o700 })
    const proxied = await app.host.handle(post('/v1/runtime', { action: 'tunnel-open', mode: 'dev-proxy', localPort: 5173 }, token))
    assert.equal(proxied.status, 200)
    assert.equal(proxied.body.mode, 'dev-proxy')
    assert.equal(proxied.body.url, 'https://dev.exemplo.com/p/5173/')
  } finally {
    process.env.PATH = prevPath
    app.close()
  }
})

test('túnel só abre para o destino do host.json, e o mesmo pedido repetido não age duas vezes', async () => {
  const app = workspace({ tunnel: { target: 'ubuntu@vps.exemplo.com' } }), without = workspace()
  const path = process.env.PATH, bin = join(app.path, 'bin'), calls = join(app.path, 'chamadas')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'ssh'), `#!/bin/sh\necho "$@" >> ${calls}\nexec sleep 30\n`, { mode: 0o755 })
  process.env.PATH = bin + ':' + path
  try {
    const token = app.store.pair(app.store.issuePairing(), 'Admin')
    const open = (body: Data, requestId: string = randomUUID()) => app.host.handle({ ...post('/v1/runtime', { action: 'tunnel-open', localPort: 5173, ...body }, token), requestId })
    const other = await open({ target: 'alguem@outro.exemplo.com' })
    assert.equal(other.status, 403)
    assert.ok(!existsSync(calls), 'nenhum ssh saiu para o outro endereço')
    const none = await without.host.handle(post('/v1/runtime', { action: 'tunnel-open', localPort: 5173, target: 'ubuntu@vps' }, without.store.pair(without.store.issuePairing(), 'Admin')))
    assert.equal(none.status, 409)
    assert.match(none.body.error, /tunnel\.target/)
    const requestId = randomUUID()
    const [first, second] = await Promise.all([open({ target: 'ubuntu@vps.exemplo.com' }, requestId), open({ target: 'ubuntu@vps.exemplo.com' }, requestId)])
    const third = await open({ target: 'ubuntu@vps.exemplo.com' }, requestId)
    assert.deepEqual([first.status, second.body.id, third.body.id], [200, first.body.id, first.body.id])
    assert.equal(readFileSync(calls, 'utf8').trim().split('\n').length, 1)
  } finally { process.env.PATH = path; app.close(); without.close() }
})

test('lista de servidores não mostra credencial da linha de comando', async () => {
  const app = workspace()
  const child = spawn(process.execPath, ['-e', "require('node:http').createServer().listen(0, '127.0.0.1', () => console.log('pronto'))", 'x', '--api-key', 'valor-muito-secreto', 'SENHA=outra-coisa-secreta'], { cwd: app.path, stdio: ['ignore', 'pipe', 'ignore'] })
  try {
    await once(child.stdout!, 'data')
    const { body } = await app.host.handle({ ...post('/v1/runtime', {}, app.store.pair(app.store.issuePairing(), 'Admin')), method: 'GET' })
    const found = body.servers.find((item: Data) => item.pid === child.pid)
    assert.ok(found.command.includes('--api-key [segredo]'))
    assert.ok(!/secret[ao]/.test(found.command))
  } finally { child.kill(); app.close() }
})
