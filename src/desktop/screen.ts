import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { HttpError } from '../common.ts'
import { mask } from '../kanban/text.ts'
import { cleanEnv, run, which } from '../system/exec.ts'
import type { Look } from './look.ts'
import { listening, portsOf, type Port } from './ports.ts'

export const screenTiming = { startMs: 12_000, killMs: 3000, lastMs: 300 }

/** The address of a unix socket has at most 107 bytes. */
const LONGEST = 100

/** A screen that is on: the server that draws it and the desktop that lives in it. */
export interface Screen {
  /** Where the bridge connects. Only this user can open it. */
  socket: string
  clipboard(on: boolean): Promise<void>
  /** What was opened in it and takes connections from the network. */
  ports(): Port[]
  /** Resolves with the last thing the desktop said, when it ends by itself. */
  ended: Promise<string>
  stop(): Promise<void>
}

/** The key of the screen, in the format of Xauthority, valid for any name of this machine. Without it any user of the machine could draw on it. */
function authority(): Buffer {
  const field = (value: Buffer) => { const size = Buffer.alloc(2); size.writeUInt16BE(value.length); return Buffer.concat([size, value]) }
  const none = Buffer.alloc(0)
  return Buffer.concat([Buffer.from([0xff, 0xff]), field(none), field(none), field(Buffer.from('MIT-MAGIC-COOKIE-1')), field(randomBytes(16))])
}

/** Keeps the end of what the programs say, in memory: a desktop may write for days. */
function listen(...children: ChildProcess[]) {
  let text = ''
  for (const child of children) for (const stream of [child.stdout, child.stderr]) stream?.setEncoding('utf8').on('data', (more: string) => { text = (text + more).slice(-8000) })
  return () => mask(text).trim().split(/[\r\n]+/).at(-1)?.trim().slice(0, 200) ?? ''
}

/** A part of its own in systemd, when there is one: if the memory ends, the desktop falls and not the service with the agents. */
let scoped: Promise<boolean> | undefined
const mayScope = () => scoped ??= which('systemd-run') ? run('systemd-run', ['--user', '--scope', '--quiet', '--collect', '--', which('true') ?? '/bin/true']).then(({ code }) => code === 0) : Promise.resolve(false)
export const forgetScope = () => { scoped = undefined }

export async function openScreen({ server, desktop }: Look, { stateDir, name, clipboard }: { stateDir: string; name: string; clipboard: boolean }): Promise<Screen> {
  if (!server || !desktop) throw new HttpError(409, 'A área de trabalho não está instalada nesta máquina.')
  let folder = join(stateDir, 'tela'), own = false
  if (Buffer.byteLength(join(folder, 'rfb')) > LONGEST) { folder = mkdtempSync(join(tmpdir(), 'otg-tela-')); own = true }
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  chmodSync(folder, 0o700)
  const socket = join(folder, 'rfb'), key = join(folder, 'chave')
  rmSync(socket, { force: true })
  writeFileSync(key, authority(), { mode: 0o600 })

  const scope = await mayScope(), units: string[] = []
  const launch = (file: string, args: string[], env: NodeJS.ProcessEnv, more: 'pipe'[] = []) => {
    let command = [file, ...args]
    if (scope) {
      const unit = 'otg-tela-' + randomBytes(4).toString('hex') + '.scope'
      units.push(unit)
      command = [which('systemd-run')!, '--user', '--scope', '--quiet', '--collect', '--unit=' + unit, '--', ...command]
    }
    const child = spawn(command[0], command.slice(1), { env, cwd: homedir(), detached: true, stdio: ['ignore', 'pipe', 'pipe', ...more] })
    child.on('error', () => {})
    // When the memory ends, the system picks the desktop first.
    if (child.pid) try { writeFileSync(`/proc/${child.pid}/oom_score_adj`, '500') } catch { /* Not on this system. */ }
    return child
  }
  const gone = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null || !child.pid
  const children: ChildProcess[] = []
  async function stop() {
    // The whole group: whoever started it may have ended and left the others behind.
    const signal = (name: NodeJS.Signals | 0) => children.filter(({ pid }) => { try { return pid && process.kill(-pid, name) } catch { return false } }).length > 0
    signal('SIGTERM')
    for (const end = Date.now() + screenTiming.killMs; Date.now() < end && signal(0);) await wait(40)
    signal('SIGKILL')
    // What the desktop opened in other groups also goes.
    if (units.length) await run('systemctl', ['--user', 'kill', '--signal=SIGKILL', ...units])
    // A program that left the group may still hold the output of the desktop: nobody reads it any more.
    for (const child of children) for (const stream of child.stdio) stream?.destroy()
    for (const file of own ? [folder] : [socket, key]) rmSync(file, { recursive: true, force: true })
  }

  // No password because the socket already is only of this user; no port, and nothing of the clipboard until somebody asks for it.
  const cut = clipboard ? '1' : '0'
  const xvnc = launch(server, ['-displayfd', '3', '-rfbport', '-1', '-rfbunixpath', socket, '-rfbunixmode', '0600', '-SecurityTypes', 'None', '-nolisten', 'tcp', '-auth', key, '-geometry', '1280x800', '-depth', '24',
    '-AcceptCutText=' + cut, '-SendCutText=' + cut, '-SendPrimary=0', '-SetPrimary=0', '-desktop', name.replace(/[^\p{L}\p{N} ._-]/gu, ''),
    // If this service falls without saying goodbye, nobody else would turn the screen off.
    '-MaxDisconnectionTime', '1200'], cleanEnv(), ['pipe'])
  children.push(xvnc)
  const last = listen(xvnc)
  let number = ''
  ;(xvnc.stdio[3] as NodeJS.ReadableStream | null)?.on('data', (chunk: Buffer) => { number += chunk }).on('error', () => {})
  for (const end = Date.now() + screenTiming.startMs; !(/^\d+\n/.test(number) && existsSync(socket));) {
    if (gone(xvnc) || Date.now() > end) {
      const why = last()
      await stop()
      throw new HttpError(409, why ? 'A tela não ligou: ' + why : 'A tela não ligou nesta máquina.', why ? { template: 'A tela não ligou: {{reason}}', params: { reason: why } } : {})
    }
    await wait(30)
  }
  chmodSync(socket, 0o600)
  const ports = listening(xvnc.pid!)
  if (ports.length) {
    await stop()
    throw new HttpError(409, 'O TigerVNC desta máquina abriu uma porta de rede, e o OTG o desligou por segurança. Atualize o TigerVNC.')
  }

  const env = { ...cleanEnv(), DISPLAY: ':' + number.trim(), XAUTHORITY: key, XDG_SESSION_TYPE: 'x11' } as NodeJS.ProcessEnv
  // The language of the person comes back; what tells about another graphical session of the same user does not go.
  for (const name of ['LC_ALL', 'XDG_SESSION_ID', 'XDG_SEAT', 'XDG_VTNR', 'XDG_CURRENT_DESKTOP', 'XDG_SESSION_DESKTOP', 'XDG_SESSION_CLASS']) delete env[name]
  for (const [name, value] of Object.entries(process.env)) if (/^(LANG|LANGUAGE|LC_\w+)$/.test(name)) env[name] = value
  // A bus of its own, so it does not mix with a desktop that is already open on the monitor of this machine.
  const bus = which('dbus-run-session')
  if (!bus) delete env.DBUS_SESSION_BUS_ADDRESS
  const session = launch(bus ?? desktop.command, bus ? ['--', desktop.command] : [], env)
  children.push(session)
  const told = listen(session)
  // Not "close": a program left behind holds the output of the desktop, and the screen would stay on with nothing in it. The last line may still be on its way.
  const ended = new Promise<string>(done => {
    for (const [child, say] of [[session, told], [xvnc, last]] as const) child.once('exit', () => { const tell = () => done(say()); child.once('close', tell); setTimeout(tell, screenTiming.lastMs) })
    session.once('error', () => done(''))
  })

  /** Unknown after a change that stopped halfway, so the next one is always sent. */
  let cutting: boolean | undefined = clipboard
  return {
    socket, ended, stop, ports: () => portsOf(key),
    async clipboard(on) {
      if (on === cutting) return
      const tool = which('tigervncconfig') ?? which('vncconfig')
      cutting = undefined
      for (const parameter of ['AcceptCutText', 'SendCutText']) {
        const { code } = tool ? await run(tool, ['-display', env.DISPLAY!, '-set', parameter + '=' + (on ? 1 : 0)], { env: { DISPLAY: env.DISPLAY!, XAUTHORITY: key } }) : { code: -1 }
        if (code !== 0) throw new HttpError(409, 'Não consegui mudar a área de transferência com a tela ligada. Desligue a área de trabalho e abra de novo.')
      }
      cutting = on
    },
  }
}
