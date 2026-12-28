import assert from 'node:assert/strict'
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { after, test } from 'node:test'
import type { Principal } from '../../shared/contract.ts'
import { CLOSED } from '../../src/channel/codes.ts'
import { channelTiming } from '../../src/channel/index.ts'
import { look } from '../../src/desktop/look.ts'
import { watchInput } from '../../src/desktop/rfb.ts'
import type { DesktopState } from '../../shared/contract.ts'
import { listening, ours } from '../../src/desktop/ports.ts'
import { openScreen } from '../../src/desktop/screen.ts'
import { addUser } from '../access/world.ts'
import { hostApp, until } from '../host-app.ts'
import { startPostgres, stopCluster } from '../kanban/support.ts'
import { person } from '../people.ts'
import { world as system } from '../system/world.ts'
import { programs, scene } from './scene.ts'

await startPostgres()
after(stopCluster)

/** What a viewer says before anything else. */
const HELLO = Buffer.concat([Buffer.from('RFB 003.008\n'), Buffer.from([1, 1])]), POINTER = Buffer.from([5, 0, 0, 9, 0, 9]), REFRESH = Buffer.from([3, 1, 0, 0, 0, 0, 5, 0, 3, 32])
const args = (text: string): string[] => JSON.parse(text.trim().split('\n').at(-1)!)

test('abrir liga a tela em um socket só deste usuário, sem porta nenhuma, e mostra a área de trabalho pelo relay', async t => {
  const a = await scene(t), ports = new Set(listening(process.pid))
  assert.equal((await a.state()).state, 'off')
  const one = await a.open()
  one.ws.send(HELLO); one.ws.send(REFRESH)
  await until(() => one.bytes > 1280 * 800 * 4)
  assert.match(Buffer.concat(one.data).toString('latin1'), /RFB 003\.008/)
  const { state, viewer, clipboard } = await a.state()
  assert.deepEqual([state, viewer?.name, clipboard], ['on', 'Administrador', false])

  const given = args(a.read('xvnc-args')), after = (name: string) => given[given.indexOf(name) + 1], socket = after('-rfbunixpath')
  assert.deepEqual([after('-rfbport'), after('-rfbunixmode'), after('-SecurityTypes'), after('-nolisten')], ['-1', '0600', 'None', 'tcp'])
  assert.ok(given.includes('-AcceptCutText=0') && given.includes('-SendCutText=0'))
  assert.deepEqual([statSync(socket).mode & 0o777, statSync(join(socket, '..')).mode & 0o777, statSync(after('-auth')).mode & 0o777], [0o600, 0o700, 0o600])
  // The desktop got the screen, with its key.
  assert.deepEqual((await until(() => a.read('sessao'))).split('|'), [':7', after('-auth'), 'x11'])
  // Neither this service nor what it turned on listens on a new port.
  assert.deepEqual(listening(process.pid).filter(port => !ports.has(port)), [])
  const { stdout } = await import('node:child_process').then(({ spawnSync }) => spawnSync('pgrep', ['-f', socket], { encoding: 'utf8' }))
  const pids = stdout.trim().split('\n').map(Number).filter(Boolean)
  assert.ok(pids.length)
  for (const pid of pids) assert.deepEqual(listening(pid), [])
  // The desktop and what it opens too.
  const session = ours(after('-auth'))
  assert.ok(session.length && !session.some(pid => pids.includes(pid)))
  for (const pid of session) assert.deepEqual(listening(pid), [])
  assert.equal((await a.state() as DesktopState).ports, undefined)

  assert.equal((await a.call('POST', 'desktop', a.owner, { action: 'stop' })).status, 200)
  assert.equal((await until(() => one.closed)).code, CLOSED.stopped)
  assert.equal((await a.state()).state, 'off')
  assert.ok(!existsSync(socket))
  await until(async () => pids.every(pid => { try { process.kill(pid, 0); return false } catch { return true } }))
})

test('uma pessoa por vez: a segunda sabe quem está, assumir derruba a primeira com aviso, e desligar não vale para quem não usa', async t => {
  const a = await scene(t), mine = await a.open()
  await addUser(a.relay.directory!, 'dev', { name: 'bruno', grants: [{ machine: 'casa', extras: ['desktop.open'] }] })
  const bruno = await a.relay.enter('bruno'), busy = await a.ask(bruno)
  assert.deepEqual([busy.status, busy.body.viewer.name, busy.body.error], [409, 'Administrador', 'Administrador está usando agora.'])
  assert.equal((await a.call('POST', 'desktop', bruno, { action: 'stop' })).status, 409)
  assert.equal(mine.closed, undefined)
  const his = await a.open(bruno, { take: true })
  assert.deepEqual(await until(() => mine.closed), { code: CLOSED.taken, reason: 'bruno' })
  assert.equal((await a.state()).viewer?.name, 'bruno')
  // The same person in another tab does not ask themselves.
  const again = await a.open(bruno)
  assert.equal((await until(() => his.closed)).code, CLOSED.taken)
  assert.equal(again.closed, undefined)
  // One start for all of them.
  assert.equal(a.read('xvnc-args').trim().split('\n').length, 1)
  again.ws.close()
  assert.equal(await until(async () => { const { viewer, state } = await a.state(); return viewer === null && state }), 'on')
})

test('assumir que falha no caminho deixa a primeira pessoa como estava, sem ligar a área de transferência dela', async t => {
  const a = await scene(t), mine = await a.open()
  await addUser(a.relay.directory!, 'dev', { name: 'bruno', grants: [{ machine: 'casa', extras: ['desktop.open'] }] })
  const bruno = await a.relay.enter('bruno'), { ticketMs } = channelTiming
  channelTiming.ticketMs = 1
  const failed = await a.ask(bruno, { take: true, clipboard: true })
  channelTiming.ticketMs = ticketMs
  assert.deepEqual([failed.status, failed.body.error], [502, 'A máquina não conseguiu abrir o canal até o painel.'])
  const { viewer, clipboard } = await a.state()
  assert.deepEqual([mine.closed, viewer?.name, clipboard, a.read('config')], [undefined, 'Administrador', false, ''])
  // When it works, the first one is already out when the clipboard changes.
  const his = await a.open(bruno, { take: true, clipboard: true })
  assert.deepEqual([mine.closed?.code, his.closed, (await a.state()).clipboard], [CLOSED.taken, undefined, true])
})

test('sem teclado nem mouse a tela desliga sozinha, mesmo com a imagem sendo pedida o tempo todo', async t => {
  const a = await scene(t, { idleMs: 700 })
  // A machine that stops for longer than the limit between two moves ends the use by itself. Such a round proves nothing, and another one is made.
  for (let round = 1; ; round++) {
    const one = await a.open(), from = Date.now()
    one.ws.send(HELLO)
    const asking = setInterval(() => one.ws.send(REFRESH), 20)
    t.after(() => clearInterval(asking))
    let last = from
    while (!one.closed && Date.now() - from < 1200) { one.ws.send(POINTER); last = Date.now(); await wait(50) }
    const used = !one.closed
    assert.equal((await until(() => one.closed)).code, CLOSED.idle)
    clearInterval(asking)
    if (used && Date.now() - last > 600) break
    assert.ok(round < 8, 'quem usa não perde a tela')
  }
  assert.equal(await until(async () => (await a.state()).state === 'off'), true)
})

test('a sessão que termina avisa com o que ela disse, e a tela que não liga diz o motivo', async t => {
  const a = await scene(t), one = await a.open()
  await until(() => a.read('sessao'))
  a.leave()
  assert.deepEqual(await until(() => one.closed), { code: CLOSED.ended, reason: 'a sessão acabou' })
  await until(async () => (await a.state()).state === 'off')
  a.mode('falha')
  const broken = await a.ask()
  assert.deepEqual([broken.status, broken.body.error], [409, 'A tela não ligou: Fatal server error: could not open the keyboard'])
  assert.equal((await a.state()).state, 'off')
  // A server that opens a port is turned off before anybody sees it.
  a.mode('porta')
  assert.match((await a.ask()).body.error, /porta de rede/)
  assert.equal((await a.state()).state, 'off')
})

test('a sessão que deixa um programa em segundo plano também termina na hora, e ele termina com a tela', async t => {
  const a = await scene(t)
  a.put('startxfce4', `sleep 60 &\necho $! >'${a.bin}/filho'\nwhile [ ! -e '${a.bin}/sair' ]; do sleep 0.05; done\necho 'a sessão acabou' >&2`)
  const one = await a.open(), child = Number(await until(() => a.read('filho').trim()))
  t.after(() => { try { process.kill(child, 'SIGKILL') } catch { /* It already ended. */ } })
  a.leave()
  assert.deepEqual(await until(() => one.closed, 3000), { code: CLOSED.ended, reason: 'a sessão acabou' })
  await until(async () => (await a.state()).state === 'off')
  await until(() => { try { process.kill(child, 0); return false } catch { return true } }, 4000)
})

test('um programa da tela que escuta na rede é dito, com o nome e a porta, mesmo fora do grupo dela', async t => {
  const a = await scene(t), serve = (host: string, name: string) => `"${process.execPath}" -e "process.title='${name}';setTimeout(process.exit,20000);const s=require('net').createServer().listen(0,'${host}',()=>require('fs').writeFileSync('${a.bin}/${name}',String(s.address().port)))"`
  a.put('startxfce4', `setsid ${serve('0.0.0.0', 'aberto')} &\n${serve('::', 'aberto6')} &\n${serve('127.0.0.1', 'local')} &\nwhile [ ! -e '${a.bin}/sair' ]; do sleep 0.05; done; kill 0`)
  const one = await a.open(), key = args(a.read('xvnc-args'))[args(a.read('xvnc-args')).indexOf('-auth') + 1]
  // The one that left the group only goes with its part of systemd, which the tests do not have.
  t.after(() => { for (const pid of ours(key)) try { process.kill(pid, 'SIGKILL') } catch { /* It already ended. */ } })
  const [open, six] = await until(() => a.read('local') && a.read('aberto') && a.read('aberto6') && [Number(a.read('aberto')), Number(a.read('aberto6'))])
  const ports = await until(async () => { const { ports } = await a.state() as DesktopState; return ports?.length === 2 && ports })
  assert.deepEqual(ports, [{ name: 'aberto', port: open }, { name: 'aberto6', port: six }], 'o que só responde na própria máquina não conta')
  assert.ok(a.app.items.some(item => item.type === 'desktop' && item.desktop.ports?.length === 2))
  assert.equal(one.closed, undefined, 'o OTG avisa, e não fecha o que é da pessoa')
  await a.call('POST', 'desktop', a.owner, { action: 'stop' })
  assert.equal((await a.state() as DesktopState).ports, undefined)
})

test('a área de transferência começa desligada, liga a pedido e volta a desligar para quem vem depois', async t => {
  const a = await scene(t)
  await a.open()
  await a.open(a.owner, { clipboard: true })
  assert.equal((await a.state()).clipboard, true)
  assert.deepEqual(a.read('config').trim().split('\n'), ['-display :7 -set AcceptCutText=1', '-display :7 -set SendCutText=1'])
  await a.open()
  assert.equal((await a.state()).clipboard, false)
  assert.match(a.read('config'), /SendCutText=0/)
  // Without a way of turning it off, nobody enters with it on.
  await a.open(a.owner, { clipboard: true })
  a.put('tigervncconfig', 'exit 1')
  assert.equal((await a.ask()).status, 409)
})

test('uma mudança da área de transferência que para no meio não deixa metade ligada para quem vem depois', async t => {
  const a = await scene(t)
  await a.open()
  a.put('tigervncconfig', `echo "$*" >>'${a.bin}/config'\ncase "$*" in *SendCutText=1) exit 1 ;; esac`)
  assert.equal((await a.ask(a.owner, { clipboard: true })).status, 409)
  assert.equal((await a.state()).clipboard, false)
  await a.open()
  assert.deepEqual(a.read('config').trim().split('\n').map(line => line.split(' ').at(-1)), ['AcceptCutText=1', 'SendCutText=1', 'AcceptCutText=0', 'SendCutText=0'])
})

test('sem o canal do relay não abre, e a tela muda chega pelos eventos', async t => {
  const a = await scene(t)
  const direct = await a.app.call('POST', 'desktop', { action: 'open' }, { principal: person('admin'), token: 'credencial-do-relay' })
  assert.deepEqual([direct.status, direct.body.error], [409, 'A área de trabalho só abre pelo painel, com a máquina ligada a ele.'])
  await a.open()
  const told = a.app.items.filter(item => item.type === 'desktop').map(item => item.desktop.state)
  assert.deepEqual([told[0], told.at(-1)], ['starting', 'on'])
})

const screens = (t: Parameters<typeof system>[0], names: string[], options: Parameters<typeof system>[1] = {}) => {
  const a = system(t, options)
  for (const name of names) a.tool(name)
  return a
}
const feature = async (a: ReturnType<typeof system>) => (await a.app.call('GET', 'machine')).body.machine.features.desktop
const state = async (a: ReturnType<typeof system>) => (await a.app.call('GET', 'desktop')).body.desktop

test('o KDE Plasma que já existe é usado: só o TigerVNC é instalado; sem área de trabalho nenhuma vem o XFCE', async t => {
  const a = screens(t, ['startplasma-x11', 'startplasma-wayland'])
  a.tool('apt-get', 'case "$*" in *assume-no*) printf "Need to get 14.7 MB of archives.\\nAfter this operation, 48.5 MB of additional disk space will be used.\\n"; exit 1 ;; esac')
  assert.match((await feature(a)).reason, /^O KDE Plasma desta máquina será usado/)
  const plan = await a.plan('desktop.install', {})
  assert.match(plan.commands[0], /otg-admin desktop install vnc$/)
  assert.deepEqual([plan.title.params?.desktop, plan.effects.downloadBytes, plan.effects.diskBytes], ['KDE Plasma', 14_700_000, 48_500_000])
  assert.ok(plan.effects.notes.some(note => /não tem swap/.test(note.text)))
  assert.equal((await a.go('desktop.install', {})).state, 'done')
  const asked = a.calls('apt-get').filter(call => call.args.includes('install') && !call.args.includes('--assume-no')).at(-1)!.args
  assert.deepEqual(asked.slice(asked.indexOf('install') + 1), ['tigervnc-standalone-server', 'tigervnc-common'])
  await until(async () => (await state(a)).install?.downloadBytes === 14_700_000)
  a.tool('Xtigervnc')
  assert.deepEqual([(await feature(a)).ready, (await state(a)).state, look().desktop?.id], [true, 'off', 'plasma'])
  assert.match((await a.plan('desktop.install', {})).blocked!.text, /já está instalada/)
})

test('o Plasma só com Wayland é dito, e a lista de pacotes é a mesma do ajudante em cada sistema', async t => {
  for (const distro of ['debian', 'fedora', 'suse', 'arch', 'alpine']) await t.test(distro, async t => {
    const a = screens(t, ['startplasma-wayland'], { distro }), wanted = look().packages!
    a.tool('pacman', '[ "$1" != -Q ] || [ -e "$STATE/instalou" ]'); a.tool('apk', '[ "$1" != info ] || [ -e "$STATE/instalou" ]')
    assert.match((await feature(a)).reason, /só tem a sessão Wayland/)
    const plan = await a.plan('desktop.install', {})
    assert.ok(plan.effects.notes.some(note => /sessão X11/.test(note.text)))
    assert.equal((await a.go('desktop.install', {})).state, 'done')
    assert.deepEqual(a.get('var/lib/otg/desktop-packages')!.trim().split('\n').sort(), wanted.filter(name => name !== 'dbus-x11' || distro !== 'debian').sort())
    // Removing asks for the name and takes only what was put.
    const removal = await a.plan('desktop.remove', {})
    assert.equal(removal.confirm, 'vps-dev')
    assert.equal((await a.go('desktop.remove', {})).state, 'done')
    assert.match((await a.plan('desktop.remove', {})).blocked!.text, /O OTG não instalou/)
  })
})

test('Termux e sistema desconhecido mostram o motivo, sem oferecer o que não funciona', async t => {
  const a = screens(t, [], { distro: 'plan9' })
  assert.match((await feature(a)).reason, /Ainda não sei instalar/)
  assert.deepEqual([(await state(a)).state, (await state(a)).install], ['missing', undefined])
  process.env.TERMUX_VERSION = '0.119'
  assert.match((await feature(a)).reason, /No Android/)
  assert.equal((await state(a)).install, undefined)
  for (const op of ['desktop.install', 'desktop.remove'] as const) assert.ok((await a.plan(op, {})).blocked, op)
  delete process.env.TERMUX_VERSION
})

test('com a trava fechada, instalar não é oferecido: a tela continuaria sem abrir', async t => {
  const a = screens(t, ['startplasma-x11'], { config: { remote: { desktop: false } } })
  assert.match((await feature(a)).reason, /^Travado/)
  assert.deepEqual([(await state(a)).state, (await state(a)).install], ['missing', undefined])
})

test('sem relay a tela não é oferecida, e a trava do host.json fecha para todos', async () => {
  const tools = programs(), path = process.env.PATH
  process.env.PATH = tools.bin + ':' + path
  const free = hostApp(), locked = hostApp({ config: { remote: { desktop: false } } }), who = (more: Partial<Principal> = {}) => ({ principal: person('admin', more), token: 'credencial-do-relay' })
  try {
    assert.match((await free.call('GET', 'machine')).body.machine.features.desktop.reason, /não está ligada/)
    const shut = await locked.call('POST', 'desktop', { action: 'open' }, who())
    assert.deepEqual([shut.status, shut.body.lock], [403, 'desktop'])
    assert.equal((await free.call('POST', 'desktop', { action: 'open' }, who({ confirmedAt: Date.now() - 6 * 60_000 }))).body.fresh, true, 'senha de até 5 min')
  } finally { locked.close(); free.close(); process.env.PATH = path; tools.remove() }
})

test('o que conta como uso é teclado, mouse e área de transferência, também em pedaços', () => {
  const cut = Buffer.concat([Buffer.from([6, 0, 0, 0, 0, 0, 0, 5]), Buffer.from('texto')]), many = Buffer.from([5, 0x81, 0, 1, 0, 1, 0]), encodings = Buffer.from([2, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 1]), fence = Buffer.from([248, 0, 0, 0, 0, 0, 0, 0, 2, 9, 9])
  const saw = watchInput()
  assert.equal(saw(HELLO), false)
  for (const [message, used] of [[encodings, false], [REFRESH, false], [fence, false], [POINTER, true], [many, true], [cut, true], [Buffer.from([4, 1, 0, 0, 0, 0, 0, 65]), true], [REFRESH, false], [Buffer.from([251, 0, 5, 0, 3, 32, 1, 0, ...new Array(16).fill(0)]), false], [REFRESH, false]] as const) assert.equal(saw(message), used)
  const slow = watchInput(), all = Buffer.concat([HELLO, REFRESH, cut, REFRESH, POINTER])
  assert.equal([...all].filter(byte => slow(Buffer.from([byte]))).length, 2)
  // Something it does not know keeps the screen on instead of closing it on somebody.
  assert.equal(saw(Buffer.from([99])) && saw(REFRESH), true)
})

test('um caminho comprido demais para um socket vai para uma pasta temporária, que some no fim', async () => {
  const tools = programs(), path = process.env.PATH
  process.env.PATH = tools.bin + ':' + path
  try {
    const screen = await openScreen(look(), { stateDir: join(tools.bin, 'x'.repeat(90)), name: 'vps-dev', clipboard: false })
    assert.ok(screen.socket.length < 100 && existsSync(screen.socket))
    await screen.stop()
    assert.ok(!existsSync(join(screen.socket, '..')))
  } finally { process.env.PATH = path; tools.remove() }
})
