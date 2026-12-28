import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { free } from '../../src/dev/ports.ts'
import { routeFor } from '../../src/dev/site.ts'
import { devWorld, until } from './world.ts'

export const ZONE = 'dev.exemplo.test', caddy = spawnSync('caddy', ['version'], { encoding: 'utf8' })
/** Tells what reached it, sends events with a pause between them and repeats what comes by WebSocket. */
const APP = `import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
const name = readFileSync('nome', 'utf8')
const server = createServer((request, reply) => {
  if (request.url === '/sse') { reply.writeHead(200, { 'content-type': 'text/event-stream' }); reply.write('data: 1\\n\\n'); return setTimeout(() => reply.end('data: 2\\n\\n'), 700) }
  let body = ''
  request.on('data', chunk => { body += chunk }).on('end', () => reply.end(JSON.stringify({ name, url: request.url, method: request.method, host: request.headers.host, origin: request.headers.origin, cookie: request.headers.cookie, inner: Object.keys(request.headers).filter(one => one.startsWith('x-otg')), body })))
})
server.on('upgrade', (request, socket) => {
  socket.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: ' + createHash('sha1').update(request.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\\r\\n\\r\\n')
  socket.on('data', data => socket.write(data)).on('error', () => {})
})
server.listen(Number(process.env.PORT), '127.0.0.1')
`
type Said = { status: number; headers: Record<string, string | string[] | undefined>; body: string; first: number; total: number }
export const call = (port: number, host: string, path = '/', { method = 'GET', body, headers = {} }: { method?: string; body?: string; headers?: Record<string, string> } = {}) => new Promise<Said>((done, fail) => {
  const began = performance.now()
  let first = 0, text = ''
  const asked = request({ host: '127.0.0.1', port, path, method, headers: { host, accept: 'text/html', ...headers }, agent: false }, reply => {
    reply.setEncoding('utf8').on('data', chunk => { first ||= performance.now() - began; text += chunk }).on('end', () => done({ status: reply.statusCode!, headers: reply.headers, body: text, first, total: performance.now() - began })) })
  asked.once('error', fail).end(body)
})
export async function gateFree(): Promise<number> { for (let port = 18_479; port >= 18_470; port--) if (await free(port)) return port; throw new Error('Sem porta para o porteiro.') }

/** The machine with an address: the door is open and a Caddy of this test, in ports of its own, comes to it. */
export async function published(t: TestContext, names = ['Loja', 'Blog']) {
  const world = devWorld(t, { names }), gate = await gateFree()
  for (const { path } of world.projects) writeFileSync(join(path, 'server.mjs'), APP)
  world.servers.setZone({ name: ZONE, gate, ready: true })
  await world.restart()
  await until(async () => (await world.list()).zone?.ready)
  let web = 18_490
  while (!await free(web)) web++
  const folder = join(world.root, 'caddy')
  mkdirSync(folder)
  writeFileSync(join(folder, 'Caddyfile'), `{
	admin off
	auto_https off
	storage file_system ${folder}/dados
}
http://*.${ZONE}:${web} {
	bind 127.0.0.1
${routeFor(gate)}
}
`)
  let log = ''
  const child = spawn('caddy', ['run', '--config', join(folder, 'Caddyfile')], { cwd: folder, env: { PATH: '/usr/bin:/bin', HOME: folder, XDG_DATA_HOME: folder, XDG_CONFIG_HOME: folder }, stdio: ['ignore', 'pipe', 'pipe'] })
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text: string) => { log += text })
  t.after(() => { child.kill('SIGKILL') })
  await until(() => { if (child.exitCode !== null) throw new Error(log); return call(web, 'x.' + ZONE).then(() => true, () => false) })
  const host = (name: string) => name + '.' + ZONE
  return { world, web, gate, host, get: (name: string, path?: string, options?: Parameters<typeof call>[3]) => call(web, host(name), path, options),
    /** What a browser does with the address the panel gives. */
    async enter(id: string, name: string, url?: string) {
      const { pathname, search } = new URL(url ?? (await world.act({ action: 'ticket', id })).url), said = await call(web, host(name), pathname + search)
      return { said, cookie: String(said.headers['set-cookie'] ?? '').split(';')[0]! }
    } }
}
