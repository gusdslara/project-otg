import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { ROLES, type Principal, type TerminalInfo } from '../../shared/contract.ts'
import type { Data } from '../../src/common.ts'
import { createOscFilter, createTerminals, PER_MACHINE, PER_PERSON, socketFolder } from '../../src/terminal/tmux.ts'
import { hostApp, until } from '../host-app.ts'
import { person } from '../people.ts'
import { freePort } from '../ports.ts'

const skip = (() => { try { execFileSync('tmux', ['-V']); return false } catch { return 'tmux ausente' } })()
// The server that older versions shared is a pretend one here, in a folder of the test: the real "otg" of this user is never touched.
const sockets = mkdtempSync('/tmp/otg-tmux-'), LEGACY = 'otg-antigo'
Object.assign(process.env, { TMUX_TMPDIR: sockets, OTG_TMUX_LEGACY: LEGACY })
const legacy = (...args: string[]) => execFileSync('tmux', ['-L', LEGACY, ...args], { env: { ...process.env, TMUX: undefined }, encoding: 'utf8' })
const apps: ReturnType<typeof hostApp>[] = []
/** Beside the state, or in a short place when the temporary folder of who runs the tests is a long path. */
const socket = (path: string) => join(socketFolder(join(path, 'terminal')), 'tmux.sock')
after(() => {
  // Both servers were started by this file.
  for (const app of apps) {
    try { execFileSync('tmux', ['-S', socket(app.path), 'kill-server'], { stdio: 'ignore' }) } catch { /* Nothing was left open. */ }
    rmSync(socketFolder(join(app.path, 'terminal')), { recursive: true, force: true })
  }
  try { legacy('kill-server') } catch { /* It was never started. */ }
  for (const app of apps) rmSync(app.path, { recursive: true, force: true })
  rmSync(sockets, { recursive: true, force: true })
})

const as = (principal: Principal) => ({ principal, token: 'credencial-do-relay' })
// The terminal is not of the role: it is given to the person.
const can = [...ROLES.dev.can, 'terminal.open' as const]
const ana = person('dev', { id: 'ana', can }), bia = person('dev', { id: 'bia', can }), admin = person('admin', { id: 'chefe' })
const text = (data: string) => Buffer.from(data, 'base64').toString()
const keys = (value: string) => Buffer.from(value).toString('base64')
function world() {
  const a = hostApp()
  apps.push(a)
  a.host.setRemoteWatch(true)
  const term = async (who: Principal, body: Data) => a.call('POST', 'terminal', body, as(who))
  const open = async (who: Principal, more: Data = {}) => { const answer = await term(who, { action: 'open', target: { project: 'otg' }, cols: 80, rows: 24, ...more }); assert.equal(answer.status, 200, JSON.stringify(answer.body)); return answer.body.id as string }
  const list = async (who: Principal) => (await term(who, { action: 'list' })).body.items as TerminalInfo[]
  /** What a screen shows of a terminal, following the events as the console does. */
  const screen = (id: string) => {
    const seen = { text: '', snapshots: 0, bytes: 0 }
    a.host.hub.subscribe(item => {
      if (item?.type !== 'terminal' || item.id !== id) return
      const data = text(item.data)
      seen.bytes += data.length
      if (item.snapshot) { seen.snapshots++; seen.text = data } else seen.text = (seen.text + data).slice(-200_000)
    })
    return seen
  }
  return { a, term, open, list, screen }
}

test('a área de transferência e o título da janela não saem do terminal, mesmo em pedaços', () => {
  const clean = createOscFilter(), pass = (...parts: string[]) => parts.map(part => clean(Buffer.from(part)).toString()).join('')
  assert.equal(pass('antes\x1b]52;c;c2VncmVkbw==\x07depois'), 'antesdepois')
  assert.equal(pass('a\x1b]0;titulo\x1b\\b\x1b]2;outro\x07c\x1b]1;x\x07d'), 'abcd')
  assert.equal(pass('a\x1b', ']5', '2;c;c2Vn', 'cmVkbw==\x1b', '\\b'), 'ab')
  // Colours, links and the rest of what a program writes go on as they came.
  for (const kept of ['\x1b[1;32mverde\x1b[0m', '\x1b]8;;https://exemplo.com\x07link\x1b]8;;\x07', '\x1b]52x', 'é\x1b\x1b[A', '\x1b]520;x\x07']) assert.equal(pass(kept), kept)
})

test('título ou OSC 52 sem fim não esconde o que vem depois: acaba onde o tmux acaba', () => {
  const pass = (...parts: string[]) => { const clean = createOscFilter(); return parts.map(part => clean(Buffer.from(part)).toString()).join('') }
  assert.equal(pass('a\x1b]0;titulo-sem-fim', '\r\n\x1b', '[?2004h$ visivel'), 'a\x1b[?2004h$ visivel')
  assert.equal(pass('a\x1b]52;c;c2Vn\x1b[31mb'), 'a\x1b[31mb')
  assert.equal(pass('a\x1b]0;um\x1b]52;c;eA==\x07b\x1b]2;x\x1b\x1b\\c'), 'ab\x1b\x1b\\c')
  assert.equal(pass('a\x1b]0;um\x18b\x1b]52;c;eA==\x1ac'), 'abc')
  // One with no escape after it gives the terminal back soon, and at once when the whole screen was sent.
  assert.match(pass('\x1b]0;' + 'x'.repeat(5000) + 'fim'), /fim$/)
  const clean = createOscFilter()
  assert.equal(clean(Buffer.from('a\x1b]0;sem-fim')).toString(), 'a')
  clean.reset()
  assert.equal(clean(Buffer.from('depois')).toString(), 'depois')
})

test('uma lista pedida enquanto o serviço para não recria a pasta dos terminais, que pode já ter saído', async () => {
  const path = mkdtempSync(join(tmpdir(), 'otg-fim-')), dir = join(path, 'terminal')
  try {
    const terminals = createTerminals(() => {}, { dir })
    terminals.stop()
    assert.deepEqual([(await terminals.sessions()).sure, existsSync(dir)], [false, false])
  } finally { rmSync(path, { recursive: true, force: true }) }
})

test('com o estado e a pasta temporária em caminhos longos, o soquete fica em um curto', () => {
  const before = process.env.TMPDIR, long = '/tmp/' + 'x'.repeat(100)
  process.env.TMPDIR = long
  try {
    const folder = socketFolder(join(long, 'terminal'))
    try { assert.ok(join(folder, 'tmux.sock').length <= 100 && folder.startsWith('/tmp/otg-') && !existsSync(long), folder) } finally { rmSync(folder, { recursive: true, force: true }) }
  } finally { if (before === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = before }
})

test('cada pessoa só lista, lê e escreve nos seus terminais; o administrador lista e fecha, sem ler', { skip }, async () => {
  const { a, term, open, list, screen } = world()
  const id = await open(ana, { name: 'testes' }), seen = screen(id)
  // The socket is in a folder where only this user gets in, and it is of this host alone.
  assert.equal(statSync(socketFolder(join(a.path, 'terminal'))).mode & 0o777, 0o700)
  assert.ok(existsSync(socket(a.path)))
  assert.throws(() => legacy('has-session', '-t', '=' + id))
  await term(ana, { action: 'input', id, data: keys('echo soma-$((40+2)); pwd\r') })
  await until(() => seen.text.includes('soma-42') && seen.text.includes(a.project))
  assert.ok(a.items.filter(item => item.type === 'terminal').every(item => item.scope?.owner === 'ana'), 'a saída é só de quem abriu')
  assert.deepEqual((await list(ana)).map(item => [item.id, item.name, item.owner, item.target]), [[id, 'testes', 'ana', { project: 'otg' }]])
  assert.deepEqual(await list(bia), [])
  for (const body of [{ action: 'snapshot', id }, { action: 'open', id }, { action: 'input', id, data: keys('whoami\r') }, { action: 'resize', id, cols: 90, rows: 30 }, { action: 'rename', id, name: 'meu' }, { action: 'close', id }]) {
    assert.equal((await term(bia, body)).status, 409, 'outra pessoa: ' + body.action)
  }
  assert.deepEqual((await list(admin)).map(item => [item.id, item.owner]), [[id, 'ana']])
  for (const body of [{ action: 'snapshot', id }, { action: 'open', id }, { action: 'input', id, data: keys('whoami\r') }, { action: 'rename', id, name: 'meu' }]) {
    assert.equal((await term(admin, body)).status, 403, 'administrador: ' + body.action)
  }
  // What it answers speaks of the panel: on the machine the processes of the same user reach the socket.
  assert.equal((await term(admin, { action: 'snapshot', id })).body.error, 'Este terminal é de outra pessoa. Pelo painel, você só pode encerrar.')
  assert.equal((await list(ana))[0].name, 'testes')
  assert.equal((await term(admin, { action: 'close', id })).status, 200)
  const closed = await until(() => a.items.find(item => item.type === 'terminal.closed' && item.id === id))
  assert.equal(closed.scope?.owner, 'ana')
  assert.deepEqual(await list(admin), [])
  a.host.close(); a.store.close()
})

test('destino fora do cadastro ou da concessão é recusado, e nada do pedido vira comando', { skip }, async () => {
  const { a, term, open, list } = world()
  // A name takes 60 characters, so the mark is in a short place.
  const mark = join(sockets, 'virou-comando'), bait = '$(touch ' + mark + ');#'
  // A pretend ssh that only writes down how it was called.
  writeFileSync(join(a.path, 'ssh'), '#!/bin/sh\nfor arg in "$@"; do printf "%s\\n" "$arg"; done > "' + join(a.path, 'ssh-args') + '"\nexec sleep 600\n', { mode: 0o700 })
  a.store.db.prepare('INSERT INTO ssh_targets(id, name, user, address, port, fingerprint) VALUES (?, ?, ?, ?, ?, ?)').run('ssh-1', bait, 'deploy', '203.0.113.40', 2222, null)
  a.store.db.prepare('INSERT INTO ssh_targets(id, name, user, address, port, fingerprint) VALUES (?, ?, ?, ?, ?, ?)').run('ssh-2', 'ruim', 'deploy', '-oProxyCommand=touch ' + mark, 22, null)
  const refused = async (who: Principal, target: unknown, more: Data = {}) => (await term(who, { action: 'open', target, cols: 80, rows: 24, ...more })).status
  assert.equal(await refused(ana, { machine: true }), 404, 'a máquina inteira não é de quem tem um projeto')
  assert.equal(await refused(ana, { ssh: 'ssh-1' }), 404, 'outra máquina pede a máquina inteira')
  assert.equal(await refused(ana, { project: 'outro' }), 404)
  assert.equal(await refused(ana, { session: 'nenhuma' }), 404)
  assert.equal(await refused(admin, { ssh: 'ssh-9' }), 404)
  assert.equal(await refused(admin, { ssh: bait }), 404)
  assert.equal(await refused(admin, { ssh: 'ssh-2' }), 409, 'cadastro com endereço que seria uma opção do ssh')
  assert.equal(await refused(admin, { command: bait }), 400)
  assert.equal(await refused(admin, { project: 'otg' }, { name: 'x'.repeat(61) }), 400)
  assert.deepEqual(await list(admin), [])
  const id = await open(admin, { target: { project: 'otg', command: bait, cwd: '/', ssh: undefined }, name: bait, command: bait, shell: bait })
  assert.equal((await term(admin, { action: 'rename', id, name: bait })).status, 200)
  assert.equal((await term(admin, { action: 'input', id: id + '; kill-server', data: '' })).status, 400)
  assert.equal((await term(admin, { action: 'input', id, data: "'; kill-server" })).status, 400)
  const remote = await open(admin, { target: { ssh: 'ssh-1' } })
  const args = await until(() => existsSync(join(a.path, 'ssh-args')) && readFileSync(join(a.path, 'ssh-args'), 'utf8').trim().split('\n'))
  assert.deepEqual(args.slice(-6), ['-p', '2222', '-l', 'deploy', '--', '203.0.113.40'])
  for (const option of ['StrictHostKeyChecking=yes', 'UserKnownHostsFile=' + join(a.path, 'ssh', 'ssh-1.known'), 'GlobalKnownHostsFile=/dev/null', 'ForwardAgent=no', 'ClearAllForwardings=yes']) assert.ok(args.includes(option), option)
  // ssh keeps the first value: here somebody is there to answer for the password of a key.
  assert.equal(args.find(item => item.startsWith('BatchMode=')), 'BatchMode=no')
  assert.deepEqual((await list(admin)).map(item => [item.id, item.target, item.name]).sort(), [[id, { project: 'otg' }, bait], [remote, { ssh: 'ssh-1' }, null]].sort())
  assert.equal(existsSync(mark), false)
  for (const item of [id, remote]) await term(admin, { action: 'close', id: item })
  // The folder stays in the PATH of this process: the next tests use the real one.
  rmSync(join(a.path, 'ssh'), { force: true, recursive: true })
  a.host.close(); a.store.close()
})

test('arranjo com versão: o segundo aparelho recebe 409 com o atual, e tudo volta igual depois de reiniciar o host', { skip }, async () => {
  const { a, term, open, list, screen } = world()
  const one = await open(ana, { name: 'bash' }), two = await open(ana), grid = { grid: { root: { type: 'branch', data: [] }, orientation: 'HORIZONTAL' }, panels: { [one]: {}, [two]: {} } }
  assert.deepEqual((await term(ana, { action: 'layout' })).body, { layout: { version: 0, areas: [] } })
  const first = { version: 0, active: 'a1', areas: [{ id: 'a1', name: 'Loja', terminals: [one, two], grid }, { id: 'a2', name: 'Servidor', terminals: [], grid: null }] }
  const saved = await term(ana, { action: 'save-layout', layout: first })
  assert.deepEqual([saved.status, saved.body.layout], [200, { ...first, version: 1 }])
  assert.deepEqual(a.items.filter(item => item.type === 'terminal.layout').map(item => [item.version, item.scope?.owner]), [[1, 'ana']])
  // The other device still has version 0.
  const late = await term(ana, { action: 'save-layout', layout: { version: 0, areas: [{ id: 'b1', name: 'Outro', terminals: [two], grid: null }] } })
  assert.deepEqual([late.status, late.body.layout], [409, { ...first, version: 1 }])
  const adopted = { ...late.body.layout, areas: [...late.body.layout.areas, { id: 'b1', name: 'Outro', terminals: [two], grid: null }] }
  assert.equal((await term(ana, { action: 'save-layout', layout: adopted })).body.layout.version, 2)
  assert.equal((await term(ana, { action: 'rename', id: two, name: 'logs da api' })).status, 200)
  // Each person has an arrangement, and what is saved is only read, never run.
  assert.deepEqual((await term(bia, { action: 'layout' })).body.layout, { version: 0, areas: [] })
  for (const bad of [{ version: 2, areas: [{ id: 'a b', name: 'x', terminals: [], grid: null }] }, { version: 2, areas: [{ id: 'a', name: 'x', terminals: ['otg-x; kill-server'], grid: null }] }, { version: 2, areas: 'x' }, { version: 2, areas: [{ id: 'a', name: '', terminals: [], grid: null }] }, { version: 2, areas: [{ id: 'a', name: 'x', terminals: [], grid: { big: 'x'.repeat(300_000) } }] }]) {
    assert.ok([400, 413].includes((await term(ana, { action: 'save-layout', layout: bad })).status), JSON.stringify(bad).slice(0, 80))
  }
  await term(ana, { action: 'input', id: one, data: keys('echo antes-$((1+1))\r') })
  const before = screen(one)
  await until(async () => text((await term(ana, { action: 'snapshot', id: one })).body.data).includes('antes-2'))
  a.restart()
  a.host.setRemoteWatch(true)
  assert.deepEqual((await term(ana, { action: 'layout' })).body.layout, { ...adopted, version: 2 })
  assert.deepEqual((await list(ana)).map(item => [item.id, item.name, item.target]).sort(), [[one, 'bash', { project: 'otg' }], [two, 'logs da api', { project: 'otg' }]].sort())
  assert.match(text((await term(ana, { action: 'snapshot', id: one })).body.data), /antes-2/)
  assert.equal(before.snapshots, 0)
  for (const id of [one, two]) await term(ana, { action: 'close', id })
  await until(async () => (await list(ana)).length === 0)
  a.host.close(); a.store.close()
})

test('saída de 10 MB seguida: a máquina manda a tela no lugar do que se perdeu, e o texto final chega', { skip }, async () => {
  const { term, open, screen, a } = world()
  const id = await open(ana), seen = screen(id)
  await term(ana, { action: 'input', id, data: keys('head -c 7500000 /dev/urandom | base64 -w 76; echo FIM-$((6*7))\r') })
  await until(() => /FIM-42\r?\n[^\n]*\$ ?$/.test(seen.text.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')), 60_000).catch(() => assert.fail(JSON.stringify([seen.snapshots, seen.bytes, seen.text.slice(-300)])))
  assert.ok(seen.snapshots > 0, 'a tela veio em um retrato')
  assert.ok(seen.bytes < 9_000_000, 'o que se perdeu não foi mandado: ' + seen.bytes)
  // What comes after the snapshot goes on from it, without a hole and without a repetition.
  await term(ana, { action: 'input', id, data: keys('echo depois-$((2+3))\r') })
  await until(() => seen.text.includes('depois-5'))
  const plain = seen.text.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
  assert.equal(plain.split('FIM-42').length, 2, 'o fim aparece uma vez')
  assert.ok(/FIM-42\r?\n[^\n]*\$ ?echo depois-\$\(\(2\+3\)\)\r?\n\r?depois-5/.test(plain), JSON.stringify(plain.slice(-300)))
  assert.ok(/FIM-42[\s\S]*depois-5/.test(text((await term(ana, { action: 'snapshot', id })).body.data)))
  await term(ana, { action: 'close', id })
  a.host.close(); a.store.close()
})

test('serviço sem idioma definido: o terminal aberto continua na lista, com a pasta certa, e os acentos chegam', { skip }, async () => {
  const names = ['LANG', 'LC_ALL', 'LC_CTYPE'], before = names.map(name => process.env[name])
  for (const name of names) delete process.env[name]
  try {
    const { term, open, list } = world(), id = await open(ana)
    assert.deepEqual((await list(ana)).map(item => item.id), [id])
    await term(ana, { action: 'input', id, data: keys('mkdir -p "$TMUX_TMPDIR/ação" && cd "$TMUX_TMPDIR/ação" && echo $(printf %s "$PWD" | wc -m) "$LANG"\r') })
    await until(async () => (await list(ana))[0]?.cwd?.endsWith('/ação'))
    const read = async () => text((await term(ana, { action: 'snapshot', id })).body.data)
    await until(async () => (await read()).includes((sockets + '/ação').length + ' C.UTF-8'))
    await term(ana, { action: 'close', id })
  } finally { names.forEach((name, index) => { if (before[index] !== undefined) process.env[name] = before[index] }) }
})
test('limite de terminais por pessoa e por máquina', { skip }, async () => {
  const { term, open, list, a } = world()
  const mine: string[] = []
  for (let n = 0; n < PER_PERSON; n++) mine.push(await open(ana))
  const full = await term(ana, { action: 'open', target: { project: 'otg' } })
  assert.deepEqual([full.status, full.body.error, full.body.limit], [429, '12 terminais abertos. Feche um para abrir outro.', PER_PERSON])
  await term(ana, { action: 'close', id: mine[0] })
  await until(async () => (await list(ana)).length === PER_PERSON - 1)
  mine[0] = await open(ana)
  for (let n = 0; n < PER_MACHINE - PER_PERSON; n++) await open(bia)
  const machine = await term(admin, { action: 'open', target: { machine: true } })
  assert.deepEqual([machine.status, machine.body.limit], [429, PER_MACHINE])
  assert.equal((await list(admin)).length, PER_MACHINE)
  for (const item of await list(admin)) await term(admin, { action: 'close', id: item.id })
  await until(async () => (await list(admin)).length === 0)
  a.host.close(); a.store.close()
})

test('terminais abertos por uma versão antiga, no servidor que os hosts dividiam, continuam com o administrador', { skip }, async () => {
  const old = 'otg-0123456789ab', alien = 'otg-ba9876543210', known = 'otg-aaaaaaaaaaaa'
  const made = hostApp()
  apps.push(made)
  // One of this host, one that started outside its folders (of another host of the same user), and one this host already had in its table.
  legacy('-f', '/dev/null', 'new-session', '-d', '-s', old, '-c', made.project, '-x', '80', '-y', '24')
  legacy('new-session', '-d', '-s', alien, '-c', '/', '-x', '80', '-y', '24')
  legacy('new-session', '-d', '-s', known, '-c', '/', '-x', '80', '-y', '24')
  made.store.db.prepare('INSERT INTO terminals(id, owner, name, target, created) VALUES (?, ?, ?, ?, ?)').run(known, 'ana', 'antigo', '{"project":"otg"}', Date.now())
  made.host.setRemoteWatch(true)
  const term = async (who: Principal, body: Data) => made.call('POST', 'terminal', body, as(who))
  const ids = async (who: Principal) => ((await term(who, { action: 'list' })).body.items as TerminalInfo[]).map(item => [item.id, item.owner]).sort()
  assert.deepEqual(await ids(admin), [[old, null], [known, 'ana']].sort())
  assert.deepEqual(await ids(ana), [[known, 'ana']])
  assert.deepEqual(await ids(bia), [])
  assert.equal((await term(admin, { action: 'snapshot', id: alien })).status, 409)
  let output = ''
  made.host.hub.subscribe(item => { if (item?.type === 'terminal' && item.id === old) output += text(item.data) })
  assert.equal((await term(admin, { action: 'snapshot', id: old })).status, 200)
  await term(admin, { action: 'input', id: old, data: keys('echo velho-$((5+5))\r') })
  await until(() => output.includes('velho-10'))
  assert.equal((await term(ana, { action: 'snapshot', id: known })).status, 200)
  // A new one goes to the server of this host, and one that shows up later in the old server is of nobody here.
  const fresh = (await term(ana, { action: 'open', target: { project: 'otg' } })).body.id
  assert.throws(() => legacy('has-session', '-t', '=' + fresh))
  legacy('new-session', '-d', '-s', 'otg-cccccccccccc', '-c', made.project)
  assert.deepEqual(await ids(admin), [[old, null], [known, 'ana'], [fresh, 'ana']].sort())
  assert.equal((await term(admin, { action: 'close', id: old })).status, 200)
  await term(ana, { action: 'close', id: fresh })
  // Closing one of them never ends the server that was shared.
  assert.deepEqual(legacy('list-sessions', '-F', '#{session_name}').trim().split('\n').sort(), [alien, known, 'otg-cccccccccccc'].sort())
  made.host.close(); made.store.close()
})

test('destino ssh cadastrado pela tela abre de verdade, e a recusa fica à vista até uma tecla', { skip: skip || (!existsSync('/usr/sbin/sshd') && 'sshd ausente') }, async t => {
  const { a, term, open, list, screen } = world()
  const port = await freePort()
  const folder = join(a.path, 'sshd'), allowed = join(folder, 'authorized_keys')
  mkdirSync(folder, { mode: 0o700 })
  for (const name of ['servidor', 'outro']) execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(folder, name)])
  writeFileSync(allowed, '', { mode: 0o600 })
  const serve = async (key: string) => {
    writeFileSync(join(folder, 'conf'), ['ListenAddress 127.0.0.1', 'Port ' + port, 'HostKey ' + join(folder, key), 'PidFile none', 'AuthorizedKeysFile ' + allowed, 'StrictModes no', 'UsePAM no', 'PasswordAuthentication no', 'KbdInteractiveAuthentication no', ''].join('\n'))
    const server = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', join(folder, 'conf')], { stdio: 'ignore' })
    await until(() => { try { return execFileSync('ssh-keyscan', ['-p', String(port), '127.0.0.1'], { stdio: 'pipe' }).length } catch { return false } })
    return server
  }
  let server = await serve('servidor')
  t.after(() => server.kill())
  const target = { name: 'vps-deploy', user: userInfo().username, address: '127.0.0.1', port }
  const ssh = async (body: Data) => a.call('POST', 'ssh', body, as(admin))
  // The first look creates the key of this host and says which one to accept there.
  const refused = await ssh({ action: 'probe', ...target })
  assert.equal(refused.status, 409, JSON.stringify(refused.body))
  writeFileSync(allowed, refused.body.publicKey + '\n')
  const found = await ssh({ action: 'probe', ...target })
  assert.equal(found.status, 200, JSON.stringify(found.body))
  const saved = (await ssh({ action: 'save', ...target, fingerprint: found.body.target.fingerprint })).body.items[0]
  const id = await open(admin, { target: { ssh: saved.id } }), seen = screen(id)
  await term(admin, { action: 'input', id, data: keys('echo "dentro-$((40+2)) $SSH_CONNECTION"\r') })
  await until(() => new RegExp('dentro-42 127\\.0\\.0\\.1 \\d+ 127\\.0\\.0\\.1 ' + port).test(seen.text)).catch(() => assert.fail(JSON.stringify(seen.text)))
  assert.deepEqual((await list(admin)).map(item => [item.target, item.command]), [[{ ssh: saved.id }, 'ssh']])
  await term(admin, { action: 'close', id })
  // Another server in the same address: ssh refuses, and the person reads why.
  const ended = new Promise(resolve => server.once('exit', resolve))
  server.kill(); await ended
  server = await serve('outro')
  const bad = await open(admin, { target: { ssh: saved.id } })
  const shown = await until(async () => { const all = text((await term(admin, { action: 'snapshot', id: bad })).body.data); return all.includes('Aperte Enter para fechar este terminal.') && all })
  assert.match(shown, /Host key verification failed/)
  await term(admin, { action: 'input', id: bad, data: keys('\r') })
  await until(async () => (await list(admin)).length === 0)
  a.host.close(); a.store.close()
})

test('comandos do tmux digitados em um terminal não alcançam os das outras pessoas', { skip }, async () => {
  const { a, term, open, list, screen } = world()
  const hers = await open(ana), his = await open(bia), seen = screen(his)
  await term(bia, { action: 'input', id: his, data: keys('echo "[$TMUX$TMUX_PANE]"; tmux ls; tmux capture-pane -p -t ' + hers + '; echo fim-$((40+2))\r') })
  await until(() => seen.text.includes('fim-42'))
  assert.ok(seen.text.includes('[]'), JSON.stringify(seen.text))
  assert.ok(!seen.text.includes(hers + ':'), seen.text)
  assert.deepEqual((await list(admin)).map(item => item.id).sort(), [hers, his].sort())
  for (const [who, id] of [[ana, hers], [bia, his]] as const) await term(who, { action: 'close', id })
  a.host.close(); a.store.close()
})

test('o host reiniciou com a tela aberta: ela fica sabendo que a contagem é outra, mesmo com o terminal parado', { skip }, async () => {
  const { a, term, open } = world()
  const id = await open(ana), before = (await term(ana, { action: 'snapshot', id })).body
  assert.equal(typeof before.epoch, 'string')
  a.restart()
  const from = a.items.length
  a.host.setRemoteWatch(true)
  const told = await until(() => a.items.slice(from).find(item => item.type === 'terminal' && item.id === id))
  assert.deepEqual([told.data, told.scope?.owner], ['', 'ana'])
  assert.notEqual(told.epoch, before.epoch)
  assert.equal((await term(ana, { action: 'snapshot', id })).body.epoch, told.epoch)
  await term(ana, { action: 'input', id, data: keys('echo volta-$((1+1))\r') })
  await until(() => a.items.slice(from).some(item => item.type === 'terminal' && item.epoch === told.epoch && text(item.data).includes('volta-2')))
  await term(ana, { action: 'close', id })
  a.host.close(); a.store.close()
})

test('a máquina reiniciou: o terminal volta com o mesmo lugar e a mesma pasta, e diz que o programa antigo acabou', { skip }, async () => {
  const boot = join(sockets, 'boot'), saved = process.env.OTG_BOOT_ID_FILE
  writeFileSync(boot, '11111111-1111-1111-1111-111111111111\n')
  process.env.OTG_BOOT_ID_FILE = boot
  try {
    const { a, term, open, list, screen } = world()
    const id = await open(ana, { name: 'servidor' }), other = await open(ana), folder = (await list(ana)).find(item => item.id === id)!.cwd
    await term(ana, { action: 'input', id, data: keys('echo antes-$((1+1))\r') })
    const seen = screen(id)
    await until(() => seen.text.includes('antes-2'))
    /** tmux goes with the machine. The server is the one of this test. */
    const reboot = (mark: string) => a.restart(() => { execFileSync('tmux', ['-S', socket(a.path), 'kill-server']); writeFileSync(boot, mark + '\n') })
    reboot('22222222-2222-2222-2222-222222222222')
    a.host.setRemoteWatch(true)
    assert.deepEqual((await list(ana)).map(item => [item.id, item.name, item.cwd]).sort(), [[id, 'servidor', folder], [other, null, folder]].sort())
    // A key pressed for the program that ended does not reach the new shell.
    await term(ana, { action: 'input', id, data: keys('touch digitado\r') })
    const back = await until(async () => { const { status, body } = await term(ana, { action: 'snapshot', id }); return status === 200 && /programa que estava neste terminal terminou/.test(text(body.data)) && body })
    assert.ok(!text(back.data).includes('antes-2') && !existsSync(join(folder, 'digitado')))
    const now = screen(id)
    await term(ana, { action: 'input', id, data: keys('echo pasta=$PWD.\r') })
    await until(() => now.text.includes('pasta=' + folder + '.'))
    // Another start of the service alone changes nothing, and one that nobody looked at can still be closed.
    a.restart()
    a.host.setRemoteWatch(true)
    assert.ok(text((await term(ana, { action: 'snapshot', id })).body.data).includes('pasta='))
    assert.equal((await term(ana, { action: 'close', id: other })).status, 200)
    assert.deepEqual((await list(ana)).map(item => item.id), [id])
    await term(ana, { action: 'close', id })
    await until(async () => !(await list(ana)).length)
    a.host.close(); a.store.close()
  } finally { if (saved === undefined) delete process.env.OTG_BOOT_ID_FILE; else process.env.OTG_BOOT_ID_FILE = saved }
})

test('duas telas no mesmo terminal: a outra sabe o tamanho em uso, e a que sai devolve', { skip }, async () => {
  const { a, term, open } = world()
  const id = await open(ana), sizes = () => a.items.filter(item => item.type === 'terminal' && item.id === id && (item.cols || item.free)).map(({ cols, rows, screen, free }) => free ? 'livre' : [cols, rows, screen].join(' '))
  const pc = (await term(ana, { action: 'resize', id, cols: 160, rows: 36, screen: 'pc' })).body
  const phone = (await term(ana, { action: 'resize', id, cols: 47, rows: 33, screen: 'celular' })).body
  assert.ok(phone.turn > pc.turn)
  await until(() => sizes().includes('47 33 celular'))
  const shot = (await term(ana, { action: 'snapshot', id })).body
  assert.deepEqual([shot.cols, shot.rows, shot.screen, shot.turn], [47, 33, 'celular', phone.turn])
  // Only the screen whose size stands gives it back.
  await term(ana, { action: 'resize', id, screen: 'pc', leave: true })
  assert.ok(!sizes().includes('livre'))
  await term(ana, { action: 'resize', id, screen: 'celular', leave: true })
  await until(() => sizes().at(-1) === 'livre')
  assert.equal((await term(ana, { action: 'snapshot', id })).body.screen, undefined)
  assert.equal((await term(ana, { action: 'resize', id, cols: 80, rows: 24, screen: 'x;y' })).status, 400)
  await term(ana, { action: 'close', id })
  a.host.close(); a.store.close()
})

test('quem perde o projeto não lê nem escreve mais no terminal aberto nele, e ainda pode encerrar', { skip }, async () => {
  const { a, term, open, screen } = world()
  const id = await open(ana), seen = screen(id), gone = { ...ana, projects: [] }
  await term(ana, { action: 'input', id, data: keys('(sleep 1; echo segredo-$((1+1))) &\r') })
  for (const body of [{ action: 'snapshot', id }, { action: 'input', id, data: keys('whoami\r') }, { action: 'resize', id, cols: 90, rows: 30 }]) {
    const answer = await term(gone, body)
    assert.deepEqual([answer.status, answer.body.error], [409, 'O lugar deste terminal saiu do seu acesso. Dá para encerrar, não para ler.'], body.action)
  }
  await new Promise(resolve => setTimeout(resolve, 1400))
  assert.ok(!seen.text.includes('segredo-2'), 'a saída também para')
  assert.match(text((await term(ana, { action: 'snapshot', id })).body.data), /segredo-2/)
  assert.equal((await term(gone, { action: 'close', id })).status, 200)
  a.host.close(); a.store.close()
})
