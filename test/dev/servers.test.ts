import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import test from 'node:test'
import { bridgeOf } from '../../src/dev/bridge.ts'
import { detect } from '../../src/dev/detect.ts'
import { devOf } from '../../src/dev/index.ts'
import { publishedBy } from '../../src/dev/ports.ts'
import { devTiming, FALLS, machineMemory, serverMemory } from '../../src/dev/servers.ts'
import { unitPlaces } from '../../src/dev/units.ts'
import { createRuntime, tunnelTiming } from '../../src/runtime.ts'
import { person } from '../people.ts'
import { hostApp } from '../host-app.ts'
import { alive, devWorld, SITE, until } from './world.ts'

const page = async (port: number) => (await fetch('http://127.0.0.1:' + port)).text()

test('liga em unidade própria, só fica pronto quando a porta é dele, e para inteiro com os filhos', async t => {
  const world = devWorld(t), { id, port } = await world.make()
  assert.equal((await world.one(id)).state, 'stopped')
  // Two requests at once end in one server.
  await Promise.all([world.up(id), world.act({ action: 'up', project: 'loja' })])
  const on = await world.reach(id, 'running')
  assert.equal(on.port, port)
  assert.equal(await page(port!), 'Loja GET 127.0.0.1:' + port)
  assert.equal(world.read('partidas').split('\n').length, 1)
  const [pid, child] = world.pids()
  assert.ok(alive(pid!) && alive(child!))

  const words = world.log('unidades').split('\n'), before = words.slice(0, words.indexOf('--'))
  for (const word of ['--user', '--collect', '--expand-environment=no', '--unit=otg-dev-' + id, '--working-directory=' + world.folder(), '--property=MemoryMax=' + serverMemory(16 * 1024 ** 3)]) assert.ok(before.includes(word), word)
  const env = JSON.parse(world.read('ambiente.json'))
  assert.deepEqual([env.PORT, env.HOST, env.HOME], [String(port), '127.0.0.1', world.root])
  assert.doesNotMatch(JSON.stringify(env) + words.join(), /plantad|segredo-do-gerente|OTG_CARD|"CI"/)

  await world.act({ action: 'down', id })
  assert.equal((await world.one(id)).state, 'stopped')
  await until(() => !alive(pid!) && !alive(child!))
  assert.deepEqual((await world.act({ action: 'logs', id })).lines, ['abrindo verde'])
  await world.up(id)
  assert.equal((await world.reach(id, 'running')).port, port)
})

test('uma porta tomada por outro programa não vira pronto, e a de outro número é dita', async t => {
  const world = devWorld(t), { id, port } = await world.make(), other = createServer((_, reply) => reply.end('intruso'))
  await new Promise<void>(done => other.listen(port, '127.0.0.1', done))
  await world.up(id)
  assert.match((await world.reach(id, 'failed')).error!.text, /ocupada por outro programa/)
  assert.equal(world.read('partidas'), '')
  await new Promise<void>(done => other.close(() => done()))
  // The intruder comes after the server opened and before it listened.
  world.leave('mudo')
  devTiming.readyMs = 1500
  await world.up(id)
  await until(() => world.read('partidas'))
  const late = createServer((_, reply) => reply.end('intruso'))
  await new Promise<void>(done => late.listen(port, '127.0.0.1', done))
  assert.match((await world.reach(id, 'failed')).error!.text, /ocupada por outro programa/)
  await new Promise<void>(done => { late.closeAllConnections(); late.close(() => done()) })
  rmSync(join(world.folder(), 'mudo'))
  world.leave('teimoso', String(port! + 500))
  await world.up(id)
  const { error } = await world.reach(id, 'failed')
  assert.deepEqual([error!.text.includes('{{other}}'), error!.params], [true, { other: String(port! + 500), port: String(port) }])
  await until(() => !world.pids().some(alive))
})

test('reiniciar o OTG não mexe no servidor; reiniciar a máquina religa só o que a política manda, um por vez e no mesmo endereço', async t => {
  const world = devWorld(t, { names: ['Loja', 'Blog', 'Painel'] }), servers = []
  for (const [project, policy] of [['loja', 'manual'], ['blog', 'always'], ['painel', 'session']] as const) servers.push(await world.make({ project, policy }))
  world.start()
  for (const { id } of servers) { if ((await world.one(id)).state === 'stopped') await world.up(id); await world.reach(id, 'running') }
  const pids = world.pids()
  await world.restart()
  for (const { id } of servers) await world.reach(id, 'running')
  assert.deepEqual(world.pids(), pids)
  assert.ok(pids.every(alive))

  await world.restart({ machine: true })
  const [shop, blog, panel] = servers.map(({ id }) => id)
  assert.equal((await world.reach(blog!, 'running')).port, servers[1]!.port)
  // It was on, and nobody asked for it to come back.
  assert.deepEqual([(await world.one(shop!)).state, (await world.one(shop!)).wanted], ['stopped', true])
  assert.equal((await world.one(panel!)).state, 'stopped')
  world.state.sessions = [{ id: 's', title: '', project: 'painel', running: true, owner: null }]
  assert.equal((await world.reach(panel!, 'running')).port, servers[2]!.port)
  assert.deepEqual([world.read('partidas', 'loja').split('\n').length, world.read('partidas', 'blog').split('\n').length], [1, 2])
})

test('dois que voltam juntos abrem um de cada vez', async t => {
  const world = devWorld(t, { names: ['Loja', 'Blog'] })
  for (const project of ['loja', 'blog']) { world.leave('mudo', '', project); const { id } = await world.make({ project }); world.store.db.prepare("UPDATE dev_servers SET policy = 'always', wanted = 1 WHERE id = ?").run(id) }
  world.start()
  const opened = await until(() => ['loja', 'blog'].filter(project => world.read('partidas', project)).length === 1 && ['loja', 'blog'].find(project => world.read('partidas', project)))
  // It does not answer yet, so the other one waits for as long as this one takes.
  for (let turn = 0; turn < 20; turn++) { await world.servers.look(); assert.equal(['loja', 'blog'].filter(project => world.read('partidas', project)).length, 1) }
  const row = world.servers.rows().find(({ project }) => project === opened)!
  await world.act({ action: 'down', id: row.id })
  await until(() => world.read('partidas', opened === 'loja' ? 'blog' : 'loja'))
})

test('quem cai cinco vezes para de tentar, mostra o fim do log e avisa; o ligado à mão mostra o erro na primeira', async t => {
  const world = devWorld(t), { id } = await world.make()
  world.leave('quebra')
  await world.up(id)
  const first = await world.reach(id, 'failed')
  assert.deepEqual([first.error, first.wanted], [{ text: 'O programa terminou: {{line}}', params: { line: 'Falta a tabela pedidos' } }, true])
  assert.equal(world.read('partidas').split('\n').length, 1)
  assert.deepEqual(world.servers.alerts(), [])
  await world.act({ action: 'down', id })
  await world.act({ action: 'configure', id, project: 'loja', name: 'web', policy: 'always' })
  const last = await world.reach(id, 'failed')
  assert.deepEqual([last.error!.params, world.read('partidas').split('\n').length], [{ n: FALLS, line: 'Falta a tabela pedidos' }, 1 + FALLS])
  assert.deepEqual(world.servers.alerts().map(({ what, project }) => [what.params, project]), [[{ name: 'loja' }, 'loja']])
  // Somebody fixed it and asked again: the count starts over.
  rmSync(join(world.folder(), 'quebra'))
  await world.up(id)
  assert.equal((await world.reach(id, 'running')).error, undefined)
  assert.deepEqual(world.servers.alerts(), [])
})

test('quem cai depois de pronto volta sozinho quando a política é sempre, e o parado por uma pessoa não', async t => {
  const world = devWorld(t), { id } = await world.make({ policy: 'always' })
  world.start()
  await world.reach(id, 'running')
  const [pid] = world.pids()
  process.kill(pid!, 'SIGKILL')
  await until(async () => world.read('partidas').split('\n').length === 2 && (await world.one(id)).state === 'running')
  await world.act({ action: 'down', id })
  await world.restart({ machine: true })
  await until(() => world.told.length > 0)
  await world.servers.restore()
  assert.deepEqual([(await world.one(id)).state, (await world.one(id)).wanted, world.read('partidas').split('\n').length], ['stopped', false, 2])
})

test('sem systemd liga, volta depois de uma partida falsa e para inteiro, sem tocar em um número reaproveitado', async t => {
  const world = devWorld(t, { systemd: false }), { id, port } = await world.make({ policy: 'always' })
  world.leave('solto')
  world.start()
  await world.reach(id, 'running')
  const [pid, child] = world.pids()
  await world.restart()
  await world.reach(id, 'running')
  assert.deepEqual(world.pids(), [pid, child])
  await world.restart({ machine: true })
  assert.equal((await world.reach(id, 'running')).port, port)
  const now = Number(world.read('partidas').split('\n').at(-1)), left = Number(world.read('filho'))
  assert.notEqual(now, pid)
  await world.act({ action: 'down', id })
  // The child had left the group of its parent, and carries the mark it was born with.
  await until(() => !alive(now) && !alive(left))

  // Another program got the number that was written down.
  const stranger = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  try {
    world.store.db.prepare('INSERT INTO settings(name, value) VALUES (?, ?)').run('dev.process:' + id, JSON.stringify({ pid: stranger.pid, start: '1', boot: readFileSync(join(world.root, 'boot'), 'utf8').trim() }))
    await world.act({ action: 'down', id })
    assert.ok(alive(stranger.pid!))
  } finally { stranger.kill() }
})

test('com a sessão: liga quando o trabalho começa e desliga depois do último acesso, sem religar o que uma pessoa parou', async t => {
  const world = devWorld(t), { id } = await world.make({ policy: 'session' }), session = { id: 's', title: '', project: 'loja', running: true, owner: null }
  await world.servers.look()
  world.state.sessions = [session]
  await world.servers.look()
  await world.reach(id, 'running')
  await world.act({ action: 'down', id })
  await world.servers.look()
  assert.equal((await world.one(id)).state, 'stopped')
  world.state.sessions = []
  await world.servers.look()
  world.state.sessions = [session]
  await world.servers.look()
  await world.reach(id, 'running')
  world.state.sessions = []
  await world.servers.look()
  assert.equal((await world.one(id)).state, 'running')
  devTiming.idleMs = -1
  await world.servers.look()
  await world.reach(id, 'stopped')
})

test('a máquina leva até três, menos com pouca memória, e diz por que recusou', async t => {
  const world = devWorld(t, { names: ['A1', 'B2', 'C3', 'D4'] }), ids = []
  for (const { id: project } of world.projects) ids.push((await world.make({ project })).id)
  for (const id of ids.slice(0, 3)) await world.up(id)
  assert.deepEqual(await world.ask('POST', { action: 'up', project: 'loja', id: ids[3]! }), { status: 409, body: { error: 'O limite de servidores de dev ligados nesta máquina é 3. Pare um antes.', template: 'O limite de servidores de dev ligados nesta máquina é {{n}}. Pare um antes.', params: { n: 3 } } })
  for (const id of ids.slice(0, 3)) await world.act({ action: 'down', id })
  machineMemory.read = () => ({ total: 16 * 1024 ** 3, available: 200 * 1024 ** 2 })
  assert.match(String((await world.ask('POST', { action: 'up', project: 'loja', id: ids[3]! })).body.error), /memória livre/)
  machineMemory.read = () => ({ total: 2 * 1024 ** 3, available: 1.5 * 1024 ** 3 })
  await world.up(ids[3]!)
  assert.match(String((await world.ask('POST', { action: 'up', project: 'loja', id: ids[0]! })).body.error), /nesta máquina é 1\. Pare/)
})

test('unidade sem linha no banco é parada, a de outro OTG fica, e o servidor de um card vai com a pasta dele', async t => {
  const world = devWorld(t), { id } = await world.make(), folder = join(world.root, 'card')
  world.start()
  await world.up(id)
  await world.reach(id, 'running')
  mkdirSync(folder)
  for (const name of ['nome', 'server.mjs']) writeFileSync(join(folder, name), readFileSync(join(world.folder(), name)))
  const said = await world.control.forCard({ card: 'c-1', project: 'loja', cwd: folder, action: 'up' })
  assert.match(said, /^web: abrindo em http:\/\/localhost:\d+/)
  const card = (await world.list()).items.find(item => item.card)!
  assert.deepEqual([card.card, card.cwd, card.command], ['c-1', folder, [process.execPath, 'server.mjs']])
  await world.reach(card.id, 'running')
  const pid = Number(readFileSync(join(folder, 'partidas'), 'utf8'))
  // The next card of the project gets the same server, in its folder.
  rmSync(folder, { recursive: true })
  await until(async () => !(await world.list()).items.some(item => item.card))
  await until(() => !alive(pid))
  assert.doesNotMatch(await world.control.forCard({ card: 'c-1', project: 'loja', cwd: folder, action: 'status' }), /ligado/)

  const mine = world.pids()
  world.store.db.prepare('DELETE FROM dev_servers').run()
  const other = 'otg-dev-zzzzz0000aaaa.service'
  mkdirSync(join(world.root, 'cgroup', other)); const stranger = spawn('setsid', ['sleep', '60'], { stdio: 'ignore' })
  try {
    writeFileSync(join(world.root, 'un', other), String(stranger.pid))
    await world.restart()
    await until(() => !mine.some(alive))
    assert.ok(alive(stranger.pid!))
    assert.doesNotMatch(world.log('paradas'), /zzzzz/)
  } finally { stranger.kill('SIGKILL') }
})

test('cada pessoa vê o que alcança, e quem só acompanha o publicado não recebe comando nem pasta', async t => {
  const world = devWorld(t, { names: ['Loja', 'Blog'] }), { id } = await world.make()
  world.leave('package.json', JSON.stringify({ scripts: { dev: 'vite' } }), 'blog')
  const admin = await world.list()
  assert.deepEqual(admin.found?.map(({ project, command }) => [project, command.includes('--strictPort')]), [['blog', true]])
  const sales = person('sales', { projects: ['loja'] }), seen = await world.list(sales)
  assert.deepEqual(Object.keys(seen.items[0]!).sort(), ['access', 'id', 'name', 'policy', 'project', 'state', 'wanted'])
  assert.equal(seen.found, undefined)
  assert.equal((await world.list(person('dev', { projects: ['blog'] }))).items.length, 0)
  assert.equal((await world.ask('POST', { action: 'up', project: 'loja', id }, person('dev', { projects: ['blog'] }))).status, 404)
  assert.equal((await world.ask('POST', { action: 'up', project: 'loja', id }, sales)).status, 403)
  // The command changes only with a password of now.
  assert.equal((await world.ask('POST', { action: 'configure', id, project: 'loja', name: 'web', command: ['id'] }, person('admin', { confirmedAt: Date.now() - 20 * 60_000 }))).status, 403)
  for (const command of [[], [''], ['-x'], ['a\nb'], 'vite']) assert.equal((await world.ask('POST', { action: 'configure', id, project: 'loja', name: 'web', command: command as string[] })).status, 400)
})

test('acha o comando do projeto pelo que ele declara, e pede quando não dá', t => {
  const world = devWorld(t), folder = world.folder(), pack = (value: object) => writeFileSync(join(folder, 'package.json'), JSON.stringify(value))
  assert.equal(detect(folder), undefined)
  for (const [script, manager, expected] of [
    ['vite', 'npm@11', ['npm', 'run', 'dev', '--', '--port', '{port}', '--strictPort', '--host', '{host}']],
    ['next dev --turbopack', 'bun@1.4', ['bun', 'run', 'dev', '--port', '{port}', '--hostname', '{host}']],
    ['astro dev', 'pnpm@10', ['pnpm', 'run', 'dev', '--port', '{port}', '--host', '{host}']],
    ['tsc -w & vite', 'yarn@4', ['yarn', 'run', 'dev']], ['node server.mjs', 'npm@11', ['npm', 'run', 'dev']],
  ] as const) { pack({ packageManager: manager, scripts: { dev: script } }); assert.deepEqual(detect(folder)?.command, expected, script) }
  rmSync(join(folder, 'package.json'))
  mkdirSync(join(folder, 'web')); writeFileSync(join(folder, 'web/package.json'), JSON.stringify({ scripts: { dev: 'vite --open' } })); writeFileSync(join(folder, 'web/bun.lock'), '')
  assert.deepEqual(detect(folder)?.command.slice(0, 4), ['bun', '--cwd=web', 'run', 'dev'])
  writeFileSync(join(folder, 'compose.yaml'), 'services:\n  banco:\n    image: postgres\n  dev:\n    build: .\n    ports: ["127.0.0.1:3000:3000"]\n')
  assert.equal(detect(folder)?.framework, 'vite')
  writeFileSync(join(folder, 'compose.yaml'), 'services:\n  banco:\n    image: postgres\n  dev:\n    build: .\n    ports: ["127.0.0.1:${PORT}:3000"]\n')
  assert.deepEqual(detect(folder)?.command, ['docker', 'compose', '-f', 'compose.yaml', 'up', 'dev'])
})

test('um túnel aberto volta com o OTG, só para o destino do host.json, até alguém fechar', async t => {
  const world = devWorld(t), config = { tunnel: { target: 'dev@vps.exemplo.com' } }, log = () => world.log('ssh').trim().split('\n').filter(Boolean)
  world.program('ssh', '#!/bin/sh\necho "$@" >>"' + world.root + '/ssh"\n[ -e "' + world.root + '/cai" ] && { rm "' + world.root + '/cai"; exit 255; }\nexec sleep 60\n')
  tunnelTiming.againMs = 30
  const open = () => { const own = { ...config }; bridgeOf(own).db = world.store.db; const made = createRuntime(new Map(), own); t.after(made.close); return { made, own } }
  const first = open(), { id } = await first.made.action({ action: 'tunnel-open', localPort: 24001, remotePort: 18080 })
  first.made.close()
  // The first try after the restart finds no network.
  writeFileSync(join(world.root, 'cai'), '')
  const second = open()
  bridgeOf(second.own).reopen!()
  await until(async () => log().length === 3 && (await second.made.inspect()).tunnels.find(item => item.id === id)?.status === 'active')
  assert.equal(new Set(log()).size, 1)
  await second.made.action({ action: 'tunnel-close', id })
  second.made.close()
  const third = open()
  bridgeOf(third.own).reopen!()
  assert.deepEqual((await third.made.inspect()).tunnels, [])
})

test('o motivo é o que o programa disse, e não a linha de quem o abriu; e a recusa do Next vira a linha que falta', async t => {
  const world = devWorld(t), said = (text: string) => 'console.error(' + JSON.stringify(text) + ')'
  const broken = await world.make({ command: [process.execPath, '-e', said("Error: Couldn't find any app directory") + ';' + said('error: script "dev" exited with code 1') + ';process.exit(1)'] })
  await world.up(broken.id)
  assert.deepEqual((await world.reach(broken.id, 'failed')).error?.params, { line: "Error: Couldn't find any app directory" })
  world.leave('next.mjs', "import { createServer } from 'node:http'\ncreateServer((request, reply) => { if (request.url === '/recusa') console.log('Blocked cross-origin request to Next.js dev resource /_next/hmr'); reply.end() }).listen(Number(process.env.PORT), '127.0.0.1')\n")
  world.servers.setZone({ name: 'dev.exemplo.test', gate: 18_460, ready: true })
  const next = await world.make({ name: 'next', command: [process.execPath, 'next.mjs'] })
  await world.up(next.id)
  const on = await world.reach(next.id, 'running')
  await world.servers.look()
  assert.equal((await world.one(next.id)).needs, undefined)
  await fetch('http://127.0.0.1:' + on.port + '/recusa')
  await until(async () => { await world.servers.look(); return (await world.one(next.id)).needs === "allowedDevOrigins: ['loja-next.dev.exemplo.test']," })
  assert.equal((await world.list(person('sales', { projects: ['loja'] }))).items.some(item => 'needs' in item), false)
  await world.act({ action: 'configure', id: next.id, project: 'loja', name: 'next', local: true })
  assert.equal((await world.one(next.id)).needs, undefined)
})

test('um systemd que não responde não é um servidor parado: nada é dado por caído, nada é aberto por fora, e o que é sempre volta sozinho', async t => {
  const world = devWorld(t, { names: ['Loja', 'Blog'] }), silent = join(world.root, 'sem-systemd'), manual = await world.make(), always = await world.make({ project: 'blog', policy: 'always' })
  world.start()
  await world.up(manual.id)
  for (const { id } of [manual, always]) await world.reach(id, 'running')
  const pids = world.pids()
  // The OTG comes back and the system says nothing.
  writeFileSync(silent, '')
  await world.restart()
  const asked = await world.ask('POST', { action: 'down', id: manual.id })
  assert.deepEqual([asked.status, asked.body.error, pids.every(alive)], [502, 'O systemd não respondeu.', true])
  assert.ok((await world.list()).items.every(({ state, error }) => state !== 'failed' && !error))
  rmSync(silent)
  await world.reach(always.id, 'running')
  // What a person asked to stop, stops as soon as it can.
  await until(() => !alive(pids[0]!))
  assert.deepEqual([pids.slice(2).every(alive), world.read('partidas', 'blog').split('\n').length], [true, 1])

  // The machine began again, and the first question got no answer.
  const deaf = () => { world.program('systemctl', '#!/bin/sh\n[ -e "' + world.root + '/uma-vez" ] && { rm "' + world.root + '/uma-vez"; exit 1; }\n' + readFileSync(join(world.bin, 'systemctl'), 'utf8').replace('#!/bin/sh\n', '')); writeFileSync(join(world.root, 'uma-vez'), '') }
  world.servers.close()
  deaf()
  await world.restart({ machine: true })
  await world.reach(always.id, 'running')
  assert.equal(existsSync(join(world.root, 'uma-vez')), false)

  // Turned on meanwhile, it does not become a process of the OTG, which would end with it.
  const units = world.log('unidades')
  writeFileSync(silent, '')
  await world.restart()
  await world.up(manual.id)
  assert.match((await world.reach(manual.id, 'failed')).error!.params!.reason as string, /systemd não respondeu/)
  assert.deepEqual([world.log('unidades'), world.store.db.prepare("SELECT value FROM settings WHERE name LIKE 'dev.process:%'").all()], [units, []])
  rmSync(silent)
})

test('o que volta sozinho espera a memória, em vez de desistir', async t => {
  const world = devWorld(t), { id } = await world.make({ policy: 'always' }), good = machineMemory.read
  world.start()
  await world.reach(id, 'running')
  machineMemory.read = () => ({ total: 16 * 1024 ** 3, available: 500 * 1024 ** 2 })
  await world.restart({ machine: true })
  assert.match((await world.reach(id, 'failed')).error!.text, /tenta de novo a cada minuto/)
  assert.equal(world.servers.alerts().length, 1)
  machineMemory.read = good
  await world.reach(id, 'running')
  assert.deepEqual(world.servers.alerts(), [])
})

test('um servidor aberto para a rede é parado e diz por quê; no Compose, só serve a porta que fica na máquina', async t => {
  const world = devWorld(t), folder = world.folder()
  world.leave('server.mjs', SITE.replace(", '127.0.0.1')", ')'))
  const { id, port } = await world.make({ policy: 'always' })
  world.start()
  const shut = await world.reach(id, 'failed')
  assert.deepEqual([/para a rede toda/.test(shut.error!.text), shut.error!.params], [true, { port: String(port) }])
  await until(() => !world.pids().some(alive))
  // It is no accident: it is not opened to the network again.
  await world.servers.look()
  assert.equal(world.read('partidas').split('\n').length, 1)
  // One that opens to the network only later stops too.
  world.leave('server.mjs', "import { createServer } from 'node:http'\nimport { appendFileSync, existsSync } from 'node:fs'\nappendFileSync('partidas', process.pid + '\\n')\nconst port = Number(process.env.PORT), open = host => { const made = createServer((_, reply) => reply.end('oi')).listen(port, host); return made }\nconst first = open('127.0.0.1')\nconst timer = setInterval(() => { if (!existsSync('abre')) return; clearInterval(timer); first.close(() => open()); first.closeAllConnections() }, 20)\n")
  await world.up(id)
  await world.reach(id, 'running')
  world.leave('abre')
  assert.match((await world.reach(id, 'failed')).error!.text, /para a rede toda/)

  for (const [ports, served] of [['"127.0.0.1:${PORT}:3000"', true], ['"127.0.0.1:${PORT:-3000}:3000"', true], ['"${PORT}:3000"', false], ['${PORT:-3000}:3000', false], ['"0.0.0.0:$PORT:3000"', false], ['"127.0.0.1:${PORT}:3000", "${PORT}:3000"', false]] as const) {
    writeFileSync(join(folder, 'compose.yaml'), 'services:\n  dev:\n    build: .\n    environment: { PORT: "${PORT}" }\n    ports: [' + ports + ']\n')
    assert.equal(detect(folder)?.framework, served ? 'compose' : undefined, ports)
  }
  for (const [host, served] of [['      host_ip: 127.0.0.1\n', true], ['', false]] as const) {
    writeFileSync(join(folder, 'compose.yaml'), 'services:\n  dev:\n    build: .\n    ports:\n      - target: 3000\n        published: "${PORT}"\n  ' + host)
    assert.equal(detect(folder)?.framework, served ? 'compose' : undefined, host)
  }
  const says = (list: object[]) => world.program('docker', "#!/bin/sh\necho '" + JSON.stringify({ Publishers: list }) + "'\n"), asked = () => publishedBy(['docker', 'compose', '-f', 'compose.yaml', 'up', 'dev'], folder, port!)
  for (const [list, answer] of [[[{ URL: '127.0.0.1', PublishedPort: port }], 'ours'], [[{ URL: '0.0.0.0', PublishedPort: port }, { URL: '::', PublishedPort: port }], 'open'], [[{ URL: '127.0.0.1', PublishedPort: port }, { URL: '::', PublishedPort: port }], 'open'], [[{ URL: '127.0.0.1', PublishedPort: 1 }], undefined]] as const) { says([...list]); assert.equal(await asked(), answer) }
})

test('a porta continua sendo conferida: quem a larga deixa de estar pronto, e outro programa nela não recebe visita', async t => {
  const world = devWorld(t)
  world.leave('server.mjs', "import { createServer } from 'node:http'\nimport { existsSync, appendFileSync } from 'node:fs'\nappendFileSync('partidas', process.pid + '\\n')\nlet on\nsetInterval(() => { if (existsSync('larga')) { on?.closeAllConnections(); on?.close(); on = undefined } else on ??= createServer((_, reply) => reply.end('meu')).listen(Number(process.env.PORT), '127.0.0.1') }, 20)\n")
  const { id, port } = await world.make()
  world.start()
  await world.up(id)
  await world.reach(id, 'running')
  world.leave('larga')
  assert.match((await world.reach(id, 'starting')).error!.text, /não respondeu/)
  // As a program that opens itself again after a change in the code: it is the same one, and it is ready again.
  rmSync(join(world.folder(), 'larga'))
  assert.equal((await world.reach(id, 'running')).error, undefined)
  assert.equal(world.pids().length, 1)
  world.leave('larga')
  await world.reach(id, 'starting')
  const other = createServer((_, reply) => reply.end('intruso'))
  await new Promise<void>(done => other.listen(port, '127.0.0.1', () => done()))
  try {
    assert.match((await world.reach(id, 'failed')).error!.text, /ocupada por outro programa/)
    await until(() => !world.pids().some(alive))
  } finally { other.closeAllConnections(); other.close() }
})

test('ligar enquanto outra pessoa para não se perde', async t => {
  const world = devWorld(t), { id } = await world.make()
  world.leave('server.mjs', SITE + "\nprocess.on('SIGTERM', () => setTimeout(() => process.exit(), 400))\n")
  world.start()
  await world.up(id)
  await world.reach(id, 'running')
  const stopping = world.act({ action: 'down', id })
  assert.equal((await world.up(id)).server.wanted, true)
  await stopping
  assert.equal((await world.reach(id, 'running')).wanted, true)
  assert.equal(world.read('partidas').split('\n').length, 2)
})

test('sem systemd, o filho que tem ambiente próprio e ignora o pedido de sair é reconhecido e vai junto', async t => {
  const world = devWorld(t, { systemd: false }), child = "process.on('SIGTERM', () => {});require('http').createServer((_, reply) => reply.end('filho')).listen(Number(process.env.PORT), '127.0.0.1')"
  unitPlaces.stopMs = 300
  world.leave('server.mjs', "import { spawn } from 'node:child_process'\nimport { appendFileSync, writeFileSync } from 'node:fs'\nappendFileSync('partidas', process.pid + '\\n')\nwriteFileSync('filho', String(spawn(process.execPath, ['-e', " + JSON.stringify(child) + "], { env: { PORT: process.env.PORT, PATH: process.env.PATH }, stdio: 'ignore' }).pid))\nsetInterval(() => {}, 1000)\n")
  const { id } = await world.make()
  for (let turn = 0; turn < 2; turn++) {
    await world.up(id)
    await world.reach(id, 'running')
    await world.act({ action: 'down', id })
    assert.deepEqual(world.pids().filter(alive), [])
  }
})

test('tirar o projeto leva o servidor dele; um projeto que só sumiu por um tempo volta com ele', async t => {
  const world = devWorld(t, { names: ['Loja', 'Blog'] }), shop = await world.make({ policy: 'always' }), blog = await world.make({ project: 'blog', policy: 'always' }), [lost, kept] = [...world.projects]
  world.start()
  for (const { id } of [shop, blog]) await world.reach(id, 'running')
  const pids = world.pids()
  world.projects.splice(0)
  world.store.savePanelProject({ path: lost!.path, id: lost!.id, name: lost!.name, hidden: true })
  await until(() => !pids.some(alive))
  assert.deepEqual(world.servers.rows().map(({ id }) => id), [blog.id])
  assert.equal((await world.ask('POST', { action: 'up', project: 'blog', id: blog.id })).status, 404)
  world.projects.push(kept!)
  await world.reach(blog.id, 'running')
  assert.equal((await world.one(blog.id)).port, blog.port)
})

test('pela rota de verdade: remover o projeto do painel desliga o servidor de dev dele', async t => {
  const timing = { ...devTiming }, places = { ...unitPlaces }, app = hostApp({ before(path) { for (const name of ['systemctl', 'systemd-run', 'loginctl', 'docker', 'podman', 'sudo', 'crontab']) writeFileSync(join(path, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 }) } })
  t.after(() => { app.close(); Object.assign(devTiming, timing); Object.assign(unitPlaces, places) })
  Object.assign(devTiming, { tickMs: 60, probeMs: 30, againMs: 30 })
  unitPlaces.system = join(app.path, 'nao-ha')
  writeFileSync(join(app.project, 'server.mjs'), "import { createServer } from 'node:http'\nimport { writeFileSync } from 'node:fs'\nwriteFileSync('pid', String(process.pid))\ncreateServer((_, reply) => reply.end('oi')).listen(Number(process.env.PORT), '127.0.0.1')\n")
  const { servers } = devOf(app.host.context.services)!, project = app.host.context.projects().find(({ id }) => id === 'otg')!, { id } = await servers.ensure({ project, name: 'web', command: [process.execPath, 'server.mjs'] })
  await servers.configure({ id }, { policy: 'always' })
  await until(() => servers.phase(id) === 'running')
  const pid = Number(readFileSync(join(app.project, 'pid'), 'utf8')), gone = await app.call('POST', 'projects', { action: 'remove', project: 'otg' }, { principal: person('admin'), at: Date.now() } as object)
  assert.equal(gone.status ?? 200, 200, JSON.stringify(gone.body))
  await until(() => !servers.get(id) && !alive(pid))
})
