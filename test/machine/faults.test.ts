import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import type { Unit } from '../../shared/contract.ts'
import { createHistory } from '../../src/machine/history.ts'
import { clean } from '../../src/machine/logs.ts'
import { createMeter, parseMounts } from '../../src/machine/metrics.ts'
import { groupOf, titleOf } from '../../src/machine/processes.ts'
import { createSystem, valueOf } from '../../src/machine/system.ts'
import { person } from '../people.ts'
import { breathe, clock, IDS, sample, settled, START, world } from './world.ts'

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
const denied = { ask: async () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }) } }
const quiet = (t: TestContext) => { const { mock } = t.mock.method(console, 'error', () => {}); return () => (mock.calls as { arguments: unknown[] }[]).map(call => String(call.arguments[0])) }

test('o nome de um processo nunca é código, valor de opção nem segredo', async () => {
  const title = (...args: string[]) => titleOf({ name: 'node-MainThread', args })
  assert.deepEqual([
    title('python3', '-c', "import http.server; SENHA='hunter2-secreta'"), title('python3', '-uc', 'segredo'), title('python3', '-cimport os'), title('node', '-e', 'abc123segredo'), title('node', '--eval=abc123segredo'), title('node', '-pe', 'segredo'), title('bash', '-lc', 'segredo'), title('perl', '-ne', 'segredo'), title('php', '-r', 'segredo'), title('deno', 'eval', 'segredo'), title('python3', '-', 'segredo'),
    title('node', '--token', 'abc123segredo'), title('node', '--token', 'abc123segredo', 'server.js'), title('java', '-cp', 'x', '--password', 'abc.segredo'), title('npm', 'run', 'SENHA=abc123segredo'), title('npm run dev --token abc123segredo'),
  ], ['python3', 'python3', 'python3', 'node', 'node', 'node', 'bash', 'perl', 'php', 'deno', 'python3', 'node', 'node server', 'java', 'npm', 'npm dev'])
  assert.deepEqual([
    title('node', '--watch', '/x/vite.js'), title('node', '--max-old-space-size', '4096', '/x/fila.js'), title('node', '-r', './antes.js', '/x/fila.mjs'), title('python3', '-m', 'http.server', '8000'), title('python3', '-u', '/x/robo.py'), title('java', '-cp', '/x/a.jar', 'com.exemplo.Fila', 'abc.segredo'), title('java', '-jar', '/x/api.jar'), title('bun', 'run', '--silent', 'dev'), title('/usr/sbin/nginx'), title('postgres: 18/main: checkpointer'), title('sh', '-x', '/x/sobe.sh'),
  ], ['vite', 'fila', 'fila', 'http.server', 'robo', 'Fila', 'api', 'bun dev', 'nginx', 'postgres', 'sobe.sh'])
  assert.equal(title('/x/ghp_abcdefghijklmnopqrstuvwxyz0123456789'), '[segredo]')
  assert.equal(title('/x/' + 'a'.repeat(200)).length, 60)

  const a = await world()
  try {
    a.process(1200, 1101, 'python3', { args: ['python3', '-c', "import http.server; SENHA='hunter2-secreta'; http.server.test()"], folder: a.work + '/site', cgroup: '/' })
    const items = (await a.get('machine/units', {}, person('qa', { projects: ['site'] }))).body.items as Unit[]
    assert.deepEqual(items.filter(item => item.kind === 'process').map(item => [item.id, item.name]), [['pid:1200', 'python3']])
    assert.doesNotMatch(JSON.stringify(items), /hunter2/)
  } finally { await a.close() }
})

test('só um arquivo estragado recomeça: disco cheio e arquivo preso não apagam o histórico', t => {
  const folder = mkdtempSync(join(tmpdir(), 'otg-h-')), file = join(folder, 'metrics.db'), said = quiet(t), count = () => { const history = createHistory(file); try { return history.points('', 'ram', '1h', START + HOUR / 2).points.length } finally { history.close() } }
  try {
    const history = createHistory(file)
    for (let i = 0; i < 3; i++) history.add('', 'ram', 5, START + i * MINUTE)
    history.close()
    assert.equal(count(), 3)
    const other = new DatabaseSync(file)
    other.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE')
    assert.equal(count(), 0, 'preso por outro programa: segue só na memória')
    other.exec('ROLLBACK'); other.close()
    assert.equal(count(), 3, 'e nada se perdeu')
    assert.match(said().at(-1)!, /só na memória.*locked/)
    // The same failure of a disk without space: the file cannot be written.
    const exec = DatabaseSync.prototype.exec, full = t.mock.method(DatabaseSync.prototype, 'exec', function (this: DatabaseSync, sql: string) { if (this.location()) throw Object.assign(new Error('database or disk is full'), { errcode: 13 }); return exec.call(this, sql) })
    assert.equal(count(), 0)
    full.mock.restore()
    assert.equal(count(), 3)
    // Damage in the middle, where only reading the rows finds it.
    for (const end of ['-wal', '-shm']) rmSync(file + end, { force: true })
    const bytes = readFileSync(file)
    bytes.fill(0xa5, 4096)
    writeFileSync(file, bytes)
    assert.equal(count(), 0)
    assert.deepEqual(readFileSync(file + '.estragado'), bytes, 'o estragado fica guardado')
  } finally { rmSync(folder, { recursive: true, force: true }) }
})

test('o que não coube no disco espera, e entra quando houver espaço', () => {
  const folder = mkdtempSync(join(tmpdir(), 'otg-h-')), file = join(folder, 'metrics.db')
  try {
    const history = createHistory(file), other = new DatabaseSync(file)
    other.exec("CREATE TRIGGER cheio BEFORE INSERT ON points BEGIN SELECT raise(FAIL, 'database or disk is full'); END")
    let failed = 0
    for (let i = 0; i < 30; i++) { history.add('', 'cpu', i, START + i * MINUTE); try { history.tick(START + i * MINUTE) } catch { failed++ } }
    assert.ok(failed >= 28)
    other.exec('DROP TRIGGER cheio'); other.close()
    history.tick(START + 30 * MINUTE)
    assert.equal(history.points('', 'cpu', '1h', START + 30 * MINUTE).points.length, 30)
    assert.deepEqual(history.points('', 'cpu', '7d', START + 30 * MINUTE).points.map(([, average]) => average), [4.5, 14.5, 24.5], 'e a condensação não pulou nada')
    history.close()
  } finally { rmSync(folder, { recursive: true, force: true }) }
})

test('um relógio que foi ao futuro e voltou não esvazia as janelas', () => {
  const history = createHistory(':memory:'), run = (from: number, to: number) => { for (let at = from; at < to; at += MINUTE) { history.add('', 'cpu', 10, at); history.tick(at) } }
  run(START, START + 5 * HOUR)
  run(START + 400 * DAY, START + 400 * DAY + 5 * MINUTE)
  const end = START + 55 * HOUR
  run(START + 5 * HOUR, end)
  for (const [range, least] of [['24h', 1439], ['7d', 55 * 6 - 1], ['30d', 55]] as const) {
    const { points } = history.points('', 'cpu', range, end)
    assert.ok(points.length >= least, range + ' tem ' + points.length); assert.ok(points.every(([at]) => at <= end))
  }
  assert.equal(history.points('', 'cpu', '30d', START + 500 * DAY).points.length, 0, 'nada ficou no futuro')
  history.close()
})

test('histórico sem espaço não para as medidas ao vivo nem os avisos', async t => {
  const a = await world()
  try {
    const time = clock(t), said = quiet(t), other = new DatabaseSync(join(a.root, 'metrics.db'))
    other.exec("CREATE TRIGGER cheio BEFORE INSERT ON points BEGIN SELECT raise(FAIL, 'database or disk is full'); END")
    a.module.start!()
    await a.get('machine/units'); await settled()
    for (let i = 0; i < 15; i++) { const before = a.lives.length; a.state.now += 10_000; time.turn(); await breathe(() => a.lives.length > before) }
    a.state.disk = { used: 95, total: 100 }; a.state.now += 10_000; time.turn()
    await breathe(() => a.told.some(item => item.type === 'machine.alerts' && JSON.stringify(item).includes('disk:/')))
    assert.equal(said().filter(line => /histórico parou de gravar/.test(line)).length, 1, 'avisa uma vez, e não a cada medida')
    other.exec('DROP TRIGGER cheio'); other.close()
    a.state.now += 10_000; const before = a.lives.length; time.turn(); await breathe(() => a.lives.length > before)
    assert.ok((await a.get('machine/history', { series: 'ram', range: '1h' })).body.points.length >= 2, 'o que esperava foi gravado')
  } finally { await a.close() }
})

/** A machine whose user does not reach Docker, with the control group and the network of the container readable, as Linux leaves them. */
async function helped(open: boolean) {
  const a = await world({ docker: false, caddy: false, helper: 'read', own: denied }), group = '/system.slice/docker-' + IDS.web + '.scope', state = { cpu: 1_000_000, down: 1_690_000_000, up: 5_000_000 }
  const put = () => {
    if (!open) return
    a.put('sys/fs/cgroup' + group + '/memory.current', '330000000'); a.put('sys/fs/cgroup' + group + '/memory.stat', 'anon 1\ninactive_file 20000000\n'); a.put('sys/fs/cgroup' + group + '/memory.max', '536870912\n')
    a.put('sys/fs/cgroup' + group + '/cpu.stat', 'usage_usec ' + state.cpu + '\n')
    a.put('proc/2000/net/dev', sample('netdev-1.txt').split('\n').slice(0, 2).join('\n') + `\n    lo: 9 1 0 0 0 0 0 0 9 1 0 0 0 0 0 0\n  eth0: ${state.down} 19 0 0 0 0 0 0 ${state.up} 3 0 0 0 0 0 0\n`)
  }
  put()
  return { a, state, put }
}
const units = async (a: Awaited<ReturnType<typeof world>>) => new Map(((await a.get('machine/units')).body.items as Unit[]).map(item => [item.id, item]))

test('com a leitura com root, consumo e rede do contêiner vêm do sistema, em bytes e sem pedir docker stats', async t => {
  const { a, state, put } = await helped(true)
  try {
    const time = clock(t)
    a.flags.watched = false
    a.module.start!()
    await units(a); await settled()
    for (let i = 0; i < 60; i++) {
      state.cpu += 3_000_000; state.down += 20_000 * 30; state.up += 1000 * 30; put()
      a.state.now += 30_000; const before = a.context.services.metrics!.now().at; time.turn()
      await breathe(() => a.context.services.metrics!.now().at > before && valueOf(a.context.services.metrics!.usage('loja')?.net) !== undefined); await new Promise(done => setImmediate(done))
      const usage = a.context.services.metrics!.usage('loja')!
      assert.deepEqual(valueOf(usage.net), { down: 20_000, up: 1000, source: 'container' }, 'passo ' + i)
    }
    const web = (await units(a)).get('docker:loja-web-1')!
    assert.deepEqual([web.ram, web.cpu, web.net], [310e6, 5, { down: 20_000, up: 1000 }])
    // The space of the machine is measured once, ten minutes after the start. It asks for the sizes alone, with a time limit of its own.
    const asked = (verb: string) => a.state.asked.filter(item => item === verb).length
    assert.deepEqual([asked('stats'), asked('space')], [0, 1], 'meia hora sem ninguém olhando')
    a.told.length = 0
    await a.post({ action: 'measure-space' })
    await breathe(() => a.told.some(item => item.type === 'projects'))
    assert.deepEqual([asked('stats'), asked('space')], [0, 2], 'só quem mede o espaço pede os tamanhos, e sem repetir o consumo')
    assert.ok((await a.get('machine/space')).body.items.some((item: { id: string }) => item.id === 'docker-images'))
  } finally { await a.close() }
})

test('abrir a lista várias vezes não chama o root a cada pedido, e uma operação vê o estado novo', async () => {
  const { a } = await helped(false)
  try {
    const qa = person('qa', { projects: ['loja'] }), count = (verb: string) => a.state.asked.filter(item => item === verb).length
    await units(a)
    for (let i = 0; i < 10; i++) { a.state.now += 2000; await a.get('machine/units', {}, qa) }
    assert.ok(count('units') <= 3 && count('stats') <= 1, a.state.asked.join(' '))
    const before = count('units')
    a.state.now += 2000; await a.context.services.units!.get('docker:loja-web-1')
    assert.equal(count('units'), before + 1, 'a operação confere na hora')
    a.state.now += 2000
    a.store.db.prepare("INSERT INTO tasks (id, op, title, state, steps, params, commands, started, ended) VALUES ('t', 'unit.stop', '{}', 'done', '[]', '{}', '[]', ?, ?)").run(a.state.now, a.state.now)
    await units(a)
    assert.equal(count('units'), before + 2, 'e a tela, depois dela')
  } finally { await a.close() }
})

test('enquanto o docker stats não volta, a leitura de antes continua', async t => {
  const { a } = await helped(false)
  try {
    const time = clock(t)
    a.module.start!()
    assert.equal((await units(a)).get('docker:loja-web-1')!.ram, 120 * 1024 ** 2)
    let free = () => {}
    const gate = new Promise<void>(done => { free = done })
    a.state.answer = async verb => { if (verb === 'stats') await gate; return undefined }
    for (let i = 0; i < 8; i++) {
      a.state.now += 5000; const before = a.lives.length; time.turn(); await breathe(() => a.lives.length > before)
      assert.equal((valueOf((a.lives.at(-1) as any).projects.loja.ram) as any)?.used > 120 * 1024 ** 2, true, 'passo ' + i)
    }
    assert.ok(a.state.asked.filter(verb => verb === 'stats').length >= 2, 'havia uma leitura parada no meio')
    free()
    // A helper that stops answering does not empty the list either.
    a.state.answer = async () => { throw new Error('Tempo esgotado.') }
    a.state.now += 40_000; time.turn(); await settled()
    assert.ok((await units(a)).has('docker:loja-web-1'))
    a.state.now += 11 * MINUTE
    assert.ok(!(await units(a)).has('docker:loja-web-1'))
    assert.match((await a.get('machine')).body.machine.features.docker.reason, /ajudante com root não respondeu/)
  } finally { await a.close() }
})

test('com o número arredondado do Docker a rede vem com o motivo, nunca com zero nem pico falso', async t => {
  const { a, state } = await helped(false)
  try {
    const time = clock(t), seen: number[] = []
    a.state.answer = async verb => verb === 'stats' ? JSON.stringify({ kind: 'container', name: 'loja-web-1', cpu: '12.00%', memory: '120MiB / 512MiB', net: (state.down / 1e9).toFixed(2) + 'GB / 12.3GB' }) : undefined
    a.module.start!()
    await units(a); await settled()
    for (let i = 0; i < 60; i++) {
      state.down += 20_000 * 30; a.state.now += 30_000; const before = a.lives.length; time.turn(); await breathe(() => a.lives.length > before); await settled()
      const net = a.context.services.metrics!.usage('loja')!.net as any
      if (net.value) seen.push(net.value.down); else assert.match(net.why.text, /arredondada/)
    }
    assert.ok(seen.every(value => value > 15_000 && value < 25_000), seen.join(' '))
    const { ram } = (await units(a)).get('docker:loja-web-1')!
    assert.equal(ram, 120 * 1024 ** 2)
  } finally { await a.close() }
})

test('contêiner pausado não oferece iniciar, e o que usa a rede da máquina diz isso', async () => {
  const a = await world()
  try {
    const web = a.state.containers.find(item => item.Id === IDS.web)!
    web.State = 'paused'; web.Status = 'Up 2 hours (Paused)'
    const { state, actions, locked } = (await units(a)).get('docker:loja-web-1')!
    assert.deepEqual([state, actions], ['stopped', ['logs']]); assert.match(locked!, /unpause/)
  } finally { await a.close() }
  const { a: b } = await helped(true)
  try {
    b.state.answer = async verb => verb === 'units' ? sample('ajudante-units.txt', b.work).replace('"loja_default"', '"host"') : undefined
    await units(b); b.state.now += 6000
    const usage = b.context.services.metrics!.usage('loja')!
    assert.match((usage.net as any).why.text, /usa a rede da máquina/)
  } finally { await b.close() }
})

test('DOCKER_HOST para fora não esconde o Docker desta máquina nem inventa o motivo', async () => {
  const a = await world({ docker: false, env: { DOCKER_HOST: 'tcp://203.0.113.9:2375' }, own: { ask: async door => { if ('socketPath' in door && door.socketPath === '/var/run/docker.sock') return { status: 200, type: 'application/json', body: Buffer.from(sample('containers.json')) }; throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) } } })
  const b = await world({ docker: false, env: { DOCKER_HOST: 'ssh://dev@203.0.113.9' }, own: { ask: async () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) } } })
  try {
    assert.ok((await units(a)).has('docker:loja-web-1'))
    await units(b)
    assert.match((await b.get('machine')).body.machine.features.docker.reason, /DOCKER_HOST/)
  } finally { await a.close(); await b.close() }
})

test('com a primeira versão dos grupos de controle, o que está no contêiner não conta duas vezes', async () => {
  assert.equal(groupOf('12:memory:/docker/' + IDS.web + '\n1:name=systemd:/system.slice/x.service\n'), '/docker/' + IDS.web)
  assert.equal(groupOf('12:memory:/user.slice\n1:name=systemd:/system.slice/x.service\n'), '/system.slice/x.service')
  assert.equal(groupOf('0::/system.slice/y.service\n'), '/system.slice/y.service')
  assert.equal(groupOf(undefined), '')
  const a = await world()
  try {
    a.put('proc/2000/cgroup', '12:memory:/docker/' + IDS.web + '\n1:name=systemd:/docker/' + IDS.web + '\n')
    await units(a)
    const { items } = (await a.get('machine/consumers', { of: 'ram' })).body
    assert.ok(!items.some((item: { id: string }) => item.id === 'process:node'))
  } finally { await a.close() }
})

test('dentro de um contêiner o disco é "/", e não um arquivo que o Docker põe lá', async () => {
  const text = sample('mountinfo-conteiner.txt')
  assert.deepEqual(parseMounts(text), ['/', '/var/lib/postgresql/data'])
  const a = await world({ own: { disk: async () => ({ used: 50, total: 100 }) } }), real = createSystem()
  try {
    a.put('proc/self/mountinfo', text)
    assert.deepEqual(valueOf((await a.get('machine')).body.metrics.disks as any), [{ mount: '/', used: 50, total: 100 }], 'o volume está no mesmo disco')
    await assert.rejects(real.disk(import.meta.filename), 'um arquivo não é um disco')
    assert.ok((await real.disk('/')).total > 0)
  } finally { await a.close(); real.close() }
})

test('os núcleos são os da máquina, mesmo com cota no serviço', () => {
  const root = mkdtempSync(join(tmpdir(), 'otg-c-'))
  try {
    mkdirSync(join(root, 'proc'))
    writeFileSync(join(root, 'proc/stat'), 'cpu  1 1 1 1\n' + Array.from({ length: 300 }, (_, index) => 'cpu' + index + ' 1 1 1 1\n').join('') + 'intr 5\n')
    const sys = createSystem({ root })
    assert.equal(sys.os.cores(), 300)
    sys.close()
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('sem resposta do Termux:API, nada espera, nada fica vivo e só se pergunta de novo horas depois', async () => {
  const root = mkdtempSync(join(tmpdir(), 'otg-t-')), pids = join(root, 'pids')
  const sys = createSystem({ root: '/nao-existe', home: root, env: { TERMUX_VERSION: '1', PATH: root + ':/usr/bin:/bin' } }), state = { now: START, asked: 0 }
  const own = { ...sys, now: () => state.now, run: (file: string, args: string[]) => { state.asked++; return sys.run(file, args, { ms: 300 }) } }
  try {
    writeFileSync(join(root, 'termux-battery-status'), '#!/bin/sh\nsleep 600 &\necho $! >>' + pids + '\nwait\n', { mode: 0o755 })
    const meter = createMeter(own), started = performance.now()
    await meter.sample()
    assert.ok(performance.now() - started < 200, 'a medida não esperou a bateria')
    assert.equal((meter.now().battery as any).unknown, 'pending'); assert.ok(valueOf(meter.now().ram))
    await breathe(() => (meter.now().battery as any).unknown === 'denied')
    const alive = (pid: string) => { try { return !/^\d+ \(.*\) Z/.test(readFileSync('/proc/' + pid + '/stat', 'utf8')) } catch { return false } }
    await breathe(() => existsSync(pids) && !readFileSync(pids, 'utf8').trim().split('\n').some(alive))
    for (let i = 0; i < 5; i++) { state.now += MINUTE; await meter.sample() }
    assert.equal(state.asked, 1)
    state.now += 6 * HOUR; await meter.sample()
    assert.equal(state.asked, 2)
  } finally { sys.close(); rmSync(root, { recursive: true, force: true }) }
})

test('o cursor do arquivo conta os bytes dele, em qualquer codificação', async () => {
  const a = await world()
  try {
    const path = join(a.root, 'saida.log'), latin = (text: string) => Buffer.from(text, 'latin1')
    writeFileSync(path, latin(Array.from({ length: 5 }, (_, index) => 'ação número é ' + index + '\n').join('')))
    mkdirSync(join(a.root, 'proc/1200/fd')); symlinkSync(path, join(a.root, 'proc/1200/fd/1'))
    const read = async (cursor?: string) => (await a.get('machine/logs', { unit: 'pid:1200', ...(cursor ? { cursor } : {}) })).body, first = await read()
    assert.equal(first.lines.length, 5)
    const again = await read(first.cursor)
    assert.deepEqual([again.lines, again.cursor], [[], first.cursor])
    appendFileSync(path, 'x\n'.repeat(30))
    assert.equal((await read(first.cursor)).lines.length, 30)
    // A file larger than what is read at once starts in the middle of a line, which may be the middle of a password.
    writeFileSync(path, 'TOKEN=' + 'meia-senha-'.repeat(10) + 'z'.repeat(1024 * 1024) + '\nfim\n')
    assert.deepEqual((await read()).lines, [{ text: 'fim' }])
  } finally { await a.close() }
})

test('chave privada com o nome do programa em cada linha não vaza, nem com a página no meio dela', () => {
  const body = ['MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj', 'c2VncmVkbw0123456789abcdefghijklMZ0123456789abcdefghijklmnopqrsT', 'Zm9v'], key = ['-----BEGIN PRIVATE KEY-----', ...body, '-----END PRIVATE KEY-----', 'fim']
  for (const before of ['', 'app | ', 'app-1  | ']) for (let from = 0; from < key.length; from++) for (let to = from + 1; to <= key.length; to++) {
    const text = JSON.stringify(clean(key.slice(from, to).map(line => ({ text: before + line }))))
    for (const part of body.slice(0, 2)) assert.ok(!text.includes(part.slice(0, 20)), before + from + ' a ' + to + ': ' + text)
  }
  const sum = 'a'.repeat(32) + '0123456789abcdef'.repeat(2)
  assert.deepEqual(clean([{ text: 'imagem ' + sum }, { text: 'normal' }]).map(line => line.text), ['imagem ' + sum, 'normal'])
})

test('os avisos acompanham a máquina: o que foi resolvido some logo depois da tarefa, e o valor que mudou é contado', async t => {
  const time = clock(t), a = await world()
  const listed = () => a.told.filter(item => item.type === 'machine.alerts').at(-1)?.alerts as { id: string; value?: string }[] | undefined
  const disk = () => listed()?.find(({ id }) => id === 'disk:/')?.value
  try {
    a.state.disk = { used: 88, total: 100 }
    a.module.start!(); time.turn()
    await breathe(() => disk() === '88%'); await settled()
    a.state.disk = { used: 84, total: 100 }; a.state.now += 40_000; time.turn()
    await breathe(() => disk() === '84%'); await settled()
    // Nobody is looking, so the next measure would take half a minute: the end of a task does not wait for it.
    a.flags.watched = false; a.state.disk = { used: 40, total: 100 }; a.state.now += 5000
    a.store.db.prepare("INSERT INTO tasks (id, op, title, state, steps, params, commands, started, ended) VALUES ('t1', 'space.free', '{}', 'done', '[]', '{}', '[]', ?, ?)").run(a.state.now - 1000, a.state.now)
    time.turn()
    await breathe(() => listed() && !disk()); await settled()
  } finally { await a.close() }
})

test('um comando avulso que terminou com erro não é um serviço que caiu; o que tem nome próprio é', async () => {
  const failed = (name: string) => `\n\nId=${name}\nType=simple\nMainPID=0\nControlGroup=\nWorkingDirectory={{raiz}}/site\nActiveState=failed\nSubState=failed\nFragmentPath=/run/user/1000/systemd/transient/${name}\nUnitFileState=transient\nActiveEnterTimestamp=\nInactiveEnterTimestamp=Sat 2026-12-26 03:00:00 UTC`
  const real = await world(), run = real.sys.run
  real.sys.run = async (file, args, limits) => {
    const said = await run(file, args, limits)
    return file === 'systemctl' && args.includes('--user') ? { ...said, out: said.out.trimEnd() + ['run-u2251.service', 'run-p11-i12.service', 'loja-servidor.service'].map(failed).join('').replaceAll('{{raiz}}', real.work) } : said
  }
  try {
    const { alerts } = (await real.get('machine')).body as { alerts: { id: string }[] }
    assert.deepEqual(alerts.map(({ id }) => id).filter(id => id.startsWith('down:user:')), ['down:user:loja-servidor.service'])
    const items = (await real.get('machine/units')).body.items as Unit[]
    assert.deepEqual(items.filter(({ id }) => id.startsWith('user:run-')), [])
  } finally { await real.close() }
})
