import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { run, which, type Command } from '../system/exec.ts'
import type { ManagerId, Spec } from './catalog.ts'

/** raw is how the manager itself calls it, such as "21.0.9-tem" or "stable-x86_64-unknown-linux-gnu". */
export interface Installed { version: string; raw: string; active: boolean; from: ManagerId | 'system'; path?: string }
export interface Manager {
  name: string; present(): boolean
  list(spec: Spec): Promise<Installed[]>
  /** first: there is no other version, so this one becomes the one in use. */
  install(spec: Spec, version: string, first: boolean): Command[]
  remove(spec: Spec, raw: string): Command
  use(spec: Spec, raw: string): Command
}

const home = (...parts: string[]) => join(homedir(), ...parts)
const folders = (path: string) => { try { return readdirSync(path, { withFileTypes: true }).filter(item => item.isDirectory() && !item.name.startsWith('.')).map(item => item.name) } catch { return [] } }
const read = (path: string) => { try { return readFileSync(path, 'utf8').trim() } catch { return '' } }
const real = (path: string) => { try { return realpathSync(path) } catch { return undefined } }
/** By number, and not by letter: 9 comes before 24. */
export const newer = (a: string, b: string) => b.localeCompare(a, 'en', { numeric: true })
export const numberOf = (text: string) => /\d+(?:\.\d+)*(?:[.+_-]?[0-9A-Za-z.+]*)?/.exec(text)?.[0] ?? ''

const places = {
  sdkman: () => process.env.SDKMAN_DIR || home('.sdkman'), nvm: () => process.env.NVM_DIR || home('.nvm'), rustup: () => process.env.RUSTUP_HOME || home('.rustup'),
}
// SDKMAN and nvm only exist as functions of a shell. The text is fixed and what is asked goes as separate arguments, so nothing in it is read as a command.
const SDK = '. "$0/bin/sdkman-init.sh" && sdk "$@"', NVM = '. "$0/nvm.sh" --no-use && nvm "$@"'
const sdk = (...args: string[]): Command => ({ file: 'bash', args: ['-c', SDK, places.sdkman(), ...args], input: 'n\n', shown: 'sdk ' + args.join(' ') })
const nvm = (...args: string[]): Command => ({ file: 'bash', args: ['-c', NVM, places.nvm(), ...args], shown: 'nvm ' + args.join(' ') })
const rustup = (...args: string[]): Command => ({ file: 'rustup', args })

/** Kept beside the other programs of the person. Its address is written because the service may not have ~/.local/bin in its PATH. */
export const MISE = () => which('mise') ?? home('.local/bin/mise')
const mise = (...args: string[]): Command => ({ file: MISE(), args, env: { MISE_YES: '1' }, shown: 'mise ' + args.join(' ') })
const inMise = ({ id, runtime }: Spec, version: string) => runtime!.mise + '@' + (id === 'java' && /^\d/.test(version) ? 'temurin-' : '') + version

let miseList: { at: number; asked: Promise<Record<string, { version: string; install_path?: string; active?: boolean; installed?: boolean }[]>> } | undefined
export const forgetManagers = () => { miseList = undefined }
function askMise() {
  if (!miseList || Date.now() - miseList.at > 5000) {
    miseList = { at: Date.now(), asked: run(MISE(), ['ls', '--json'], { cwd: homedir() }).then(({ code, out }) => { try { return code === 0 ? JSON.parse(out) : {} } catch { return {} } }) }
  }
  return miseList.asked
}

export const MANAGERS: Record<ManagerId, Manager> = {
  sdkman: {
    name: 'SDKMAN', present: () => existsSync(join(places.sdkman(), 'bin/sdkman-init.sh')),
    async list() {
      const base = join(places.sdkman(), 'candidates/java'), current = real(join(base, 'current'))
      return folders(base).filter(name => name !== 'current').map(raw => ({ version: raw, raw, active: real(join(base, raw)) === current, from: 'sdkman' as const, path: join(base, raw) }))
    },
    install: (_spec, version, first) => [{ ...sdk('install', 'java', version), input: first ? 'y\n' : 'n\n' }],
    remove: (_spec, raw) => sdk('uninstall', 'java', raw), use: (_spec, raw) => sdk('default', 'java', raw),
  },
  nvm: {
    name: 'nvm', present: () => existsSync(join(places.nvm(), 'nvm.sh')),
    async list() {
      const base = join(places.nvm(), 'versions/node'), names = folders(base).filter(name => /^v\d/.test(name)).sort(newer)
      let wanted = read(join(places.nvm(), 'alias/default'))
      // An alias may point to another one, such as "lts/*" to "lts/krypton" and that one to a version.
      for (let i = 0; i < 4 && wanted && !/^v?\d/.test(wanted) && !['node', 'stable'].includes(wanted) && /^[\w/*-]+$/.test(wanted); i++) wanted = read(join(places.nvm(), 'alias', wanted))
      const prefix = 'v' + wanted.replace(/^v/, ''), active = ['node', 'stable'].includes(wanted) ? names[0] : names.find(name => name === prefix || name.startsWith(prefix + '.'))
      return names.map(raw => ({ version: raw.slice(1), raw: raw.slice(1), active: raw === active, from: 'nvm' as const, path: join(base, raw) }))
    },
    // With "--no-use", nvm does not choose a first version by itself.
    install: (_spec, version, first) => [nvm('install', version), ...(first ? [nvm('alias', 'default', version)] : [])],
    remove: (_spec, raw) => nvm('uninstall', raw), use: (_spec, raw) => nvm('alias', 'default', raw),
  },
  rustup: {
    name: 'rustup', present: () => Boolean(which('rustup')),
    async list() {
      const base = join(places.rustup(), 'toolchains'), chosen = /^default_toolchain\s*=\s*"([^"]+)"/m.exec(read(join(places.rustup(), 'settings.toml')))?.[1]
      return Promise.all(folders(base).map(async raw => {
        const version = /^\d/.test(raw) ? raw.split('-')[0] : numberOf((await run(join(base, raw, 'bin/rustc'), ['--version'])).out)
        return { version: version || raw, raw, active: raw === chosen, from: 'rustup' as const, path: join(base, raw) }
      }))
    },
    install: (_spec, version, first) => [rustup('toolchain', 'install', version, '--profile', 'default', '--no-self-update'), ...(first ? [rustup('default', version)] : [])],
    remove: (_spec, raw) => rustup('toolchain', 'uninstall', raw), use: (_spec, raw) => rustup('default', raw),
  },
  mise: {
    name: 'mise', present: () => existsSync(MISE()),
    async list({ runtime }) {
      const rows = (await askMise())[runtime!.mise]
      return (Array.isArray(rows) ? rows : []).filter(row => row.installed !== false && typeof row.version === 'string').map(row => ({ version: numberOf(row.version) || row.version, raw: row.version, active: row.active === true, from: 'mise' as const, ...(row.install_path ? { path: row.install_path } : {}) }))
    },
    install: (spec, version, first) => [first ? mise('use', '--global', inMise(spec, version)) : mise('install', inMise(spec, version))],
    remove: (spec, raw) => mise('uninstall', inMise(spec, raw)), use: (spec, raw) => mise('use', '--global', inMise(spec, raw)),
  },
}
/** The manager the owner already has comes first; mise only enters where there is none. */
export function managerFor({ runtime }: Spec): ManagerId {
  return runtime?.own && MANAGERS[runtime.own].present() ? runtime.own : 'mise'
}
