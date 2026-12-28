import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { totalmem } from 'node:os'

export type Launch = { file: string; args: string[]; env: NodeJS.ProcessEnv }
/** Puts a command in a unit of its own of the system, so that it neither ends with the OTG nor takes the memory of the whole machine. Undefined where that is not possible. */
export type Scope = (kind: 'teste' | 'publicacao', launch: Launch) => Promise<(Launch & { unit: string }) | undefined>

/** What the tests of one card may use: they are written by an AI, and without swap the machine itself is at stake. */
export const testMemory = (total = totalmem()) => Math.max(1024 ** 3, Math.floor(total * 0.6))

const BUS = ['XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS']
/**
 * With systemd-run in the session of the user. The command stays in the foreground of the unit and gets its environment from the one who calls,
 * so no value goes in an argument nor in a property of the unit, which any program could read.
 */
export function systemdScope(env: NodeJS.ProcessEnv = process.env): Scope {
  const bus = Object.fromEntries(BUS.flatMap(name => env[name] ? [[name, env[name]]] : []))
  const options = ['--user', '--scope', '--quiet', '--collect']
  // Asked each time: the session of the user may have ended since the last one.
  const possible = () => new Promise<boolean>(done => { execFile('systemd-run', [...options, '--', 'true'], { env, timeout: 8000 }, error => done(!error)).on('error', () => done(false)) })
  return async (kind, launch) => {
    if (process.platform !== 'linux' || env.TERMUX_VERSION || !await possible()) return
    const unit = 'otg-' + kind + '-' + randomBytes(4).toString('hex') + '.scope', extra = BUS.filter(name => bus[name] !== undefined && launch.env[name] === undefined)
    return {
      unit, file: 'systemd-run', env: { ...bus, ...launch.env },
      args: [...options, '--unit=' + unit, ...(kind === 'teste' ? ['--property=MemoryMax=' + testMemory()] : []), '--',
        ...(extra.length ? ['env', ...extra.flatMap(name => ['-u', name])] : []), launch.file, ...launch.args],
    }
  }
}
