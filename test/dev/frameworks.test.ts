import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { request } from 'node:http'
import { dirname, join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { which } from '../../src/system/exec.ts'
import { caddy, call, published } from './gate-world.ts'
import { until } from './world.ts'

/** The Vite of this repository. Next is not one of its packages: whoever wants the proof installs next, react and react-dom in a folder of their own and says where. */
const VITE = fileURLToPath(new URL('../../webapp/node_modules', import.meta.url)), NEXT = process.env.OTG_PROVA_NEXT
const BUN = which('bun')
const lacks = (folder: string | undefined, name: string) => caddy.status !== 0 ? 'O Caddy não está instalado aqui.' : !BUN ? 'O bun não está instalado aqui.' : !folder || !existsSync(join(folder, name)) ? 'O ' + name + ' não está instalado aqui.' : false

/** Opens the reload channel as the browser does, and keeps what comes by it. */
const channel = (port: number, host: string, path: string, headers: Record<string, string>) => new Promise<{ status: number; heard: () => string; end: () => void }>((done, fail) => {
  const asked = request({ host: '127.0.0.1', port, path, agent: false, headers: { host, connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'b3RnLXByb3ZhLWRlLWRldg==', ...headers } })
  asked.once('error', fail).once('response', reply => { reply.resume(); done({ status: reply.statusCode!, heard: () => '', end() {} }) })
  asked.once('upgrade', (reply, socket, head) => {
    let text = head.toString('latin1')
    socket.on('data', data => { text += data.toString('latin1') }).on('error', () => {})
    done({ status: reply.statusCode!, heard: () => text, end: () => socket.destroy() })
  })
  asked.end()
})

/** A project as a person has it, with the packages already installed, turned on by the command that the OTG finds in it. */
async function project(t: TestContext, modules: string, files: Record<string, string>, link = false) {
  const { world, web, host, get, enter } = await published(t, ['Loja'])
  for (const [name, path] of [['bun', BUN!], ['node', process.execPath]] as const) symlinkSync(path, join(world.bin, name))
  rmSync(join(world.folder(), 'server.mjs'))
  for (const [name, text] of Object.entries(files)) { mkdirSync(dirname(join(world.folder(), name)), { recursive: true }); world.leave(name, text) }
  // Hard links: Next does not follow a folder that points out of the project.
  if (link) execFileSync('cp', ['-al', modules, join(world.folder(), 'node_modules')])
  else symlinkSync(modules, join(world.folder(), 'node_modules'))
  // What it had found in the empty folder goes with the OTG that looked.
  await world.restart()
  const found = await until(async () => { const { found, zone } = await world.list(); return zone?.ready && found })
  const { server } = await world.act({ action: 'up', project: 'loja', name: 'web' })
  const ready = await world.reach(server.id, 'running'), { cookie } = await enter(server.id, 'loja')
  return { world, web, host, found, server: ready, cookie, get: (path = '/', headers = {}) => get('loja', path, { headers: { cookie, ...headers } }) }
}

test('Vite de verdade: abre pelo endereço, sem mexer no projeto, e a página recarrega quando o arquivo muda', { skip: lacks(VITE, 'vite') }, async t => {
  const { world, web, host, found, server, cookie, get } = await project(t, VITE, {
    'package.json': '{ "name": "loja", "private": true, "type": "module", "scripts": { "dev": "vite" }, "packageManager": "bun@1.3.0" }',
    'index.html': '<!doctype html><title>Loja</title><h1>Loja</h1><script type="module" src="/main.js"></script>', 'main.js': "console.log('um')\nimport.meta.hot?.accept()\n",
  })
  assert.deepEqual(found, [{ project: 'loja', name: 'web', command: ['bun', 'run', 'dev', '--port', '{port}', '--strictPort', '--host', '{host}'] }])
  const page = await get()
  assert.equal(page.status, 200)
  assert.match(page.body, /<h1>Loja<\/h1>/)
  // Who opened it is the variable of the address: any other name is still refused by Vite itself.
  assert.deepEqual([(await call(server.port!, host('loja'))).status, (await call(server.port!, 'outro.exemplo.com')).status], [200, 403])
  assert.match((await get('/main.js')).body, /'um'/)
  const token = /wsToken = "([^"]+)"/.exec((await get('/@vite/client')).body)?.[1]
  assert.ok(token)
  const live = await channel(web, host('loja'), '/?token=' + token, { cookie, origin: 'https://' + host('loja'), 'sec-websocket-protocol': 'vite-hmr' })
  t.after(live.end)
  assert.equal(live.status, 101)
  await until(() => live.heard().includes('"connected"'))
  world.leave('main.js', "console.log('dois')\nimport.meta.hot?.accept()\n")
  await until(() => /"type":"(update|full-reload)"/.test(live.heard()))
  assert.deepEqual([(await channel(web, host('loja'), '/?token=' + token, { origin: 'https://' + host('loja'), 'sec-websocket-protocol': 'vite-hmr' })).status !== 101, world.read('package.json').includes('"dev": "vite"')], [true, true])
})

test('Next de verdade: a página abre, e a recarga pede a linha na configuração dele ou "Apresentar como localhost"', { skip: lacks(NEXT, 'next'), timeout: 240_000 }, async t => {
  const { world, web, host, found, server, cookie, get } = await project(t, NEXT!, {
    'package.json': '{ "name": "loja", "private": true, "scripts": { "dev": "NEXT_TELEMETRY_DISABLED=1 next dev" }, "packageManager": "bun@1.3.0" }',
    'next.config.mjs': 'export default {}\n',
    'app/layout.js': 'export default function Layout({ children }) { return <html><body>{children}</body></html> }\n',
    'app/page.js': 'export default function Page() { return <h1>Loja</h1> }\n',
  }, true)
  assert.deepEqual(found, [{ project: 'loja', name: 'web', command: ['bun', 'run', 'dev', '--port', '{port}', '--hostname', '{host}'] }])
  const address = 'https://' + host('loja'), hmr = () => channel(web, host('loja'), '/_next/hmr?id=prova', { cookie, origin: address })
  const again = async () => { await world.act({ action: 'restart', id: server.id }); await world.reach(server.id, 'running') }
  const page = await get()
  assert.equal(page.status, 200)
  assert.match(page.body, /<h1>Loja<\/h1>/)
  assert.notEqual((await hmr()).status, 101)
  // The line that the panel shows is the one that Next itself asks for.
  const { needs } = await until(async () => { const one = await world.one(server.id); return one.needs ? one : undefined })
  assert.ok(needs && world.servers.lines(server.id).some(line => line.trim() === needs), needs)
  world.leave('next.config.mjs', 'export default { ' + needs + ' }\n')
  await again()
  assert.deepEqual([(await get()).status, await hmr().then(live => { live.end(); return live.status }), (await world.one(server.id)).needs], [200, 101, undefined])
  world.leave('next.config.mjs', 'export default {}\n')
  await world.act({ action: 'configure', id: server.id, project: 'loja', name: 'web', local: true })
  await again()
  assert.equal((await get()).status, 200)
  const live = await hmr()
  t.after(live.end)
  assert.equal(live.status, 101)
  await until(() => live.heard().length > 0)
  const before = live.heard().length
  world.leave('app/page.js', 'export default function Page() { return <h1>Loja nova</h1> }\n')
  await until(() => live.heard().length > before)
  await until(async () => /<h1>Loja nova<\/h1>/.test((await get()).body))
})
