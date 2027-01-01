import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { sep } from 'node:path'
import type { OpId, Principal, Tool } from '../../shared/contract.ts'
import type { HostContext } from '../modules.ts'
import { distro } from '../system/distro.ts'
import { projectNames } from '../system/effects.ts'
import { run, which } from '../system/exec.ts'
import { timing } from '../system/places.ts'
import { loginOf } from './accounts.ts'
import { SPECS, type Spec } from './catalog.ts'
import { createLatest } from './latest.ts'
import { forgetManagers, MANAGERS, managerFor, newer, numberOf, type Installed } from './managers.ts'
import { fits, running, wantsOf, type Wants } from './usage.ts'

export interface Found { spec: Spec; path?: string; version?: string; from?: string; versions: Installed[]; login?: Tool['login']; wants: Map<string, string>; running: Map<string, Set<string>> }

const FROM: [RegExp, string][] = [[/\/node_modules\//, 'npm'], [/^\/snap\//, 'snap'], [/^\/nix\//, 'nix'], [/\/(Cellar|homebrew|linuxbrew)\//, 'Homebrew']]
const SYSTEM: Record<string, string> = { debian: 'apt', fedora: 'dnf', suse: 'zypper', arch: 'pacman', alpine: 'apk', termux: 'pkg', brew: 'Homebrew' }
/** Where a program came from, by the folder it really lives in. */
export function sourceOf(path: string): string {
  let real = path
  try { real = realpathSync(path) } catch { /* The link is what there is. */ }
  const known = FROM.find(([pattern]) => pattern.test(real))?.[1]
  if (known) return known
  if (real.startsWith(homedir() + sep)) return 'instalador oficial'
  return /^(\/usr\/local|\/opt)\//.test(real) ? 'instalado à mão' : SYSTEM[distro().family] ?? 'sistema'
}

function createTools(context: HostContext) {
  let last: { at: number; asked: Promise<Found[]> } | undefined
  const latest = createLatest(context.stateDir, () => { context.publish('tools', {}) })

  async function look(spec: Spec, wants: Wants): Promise<Found> {
    const path = spec.binaries.map(which).find(Boolean), projects = context.projects()
    const kinds = spec.runtime ? [...new Set([spec.runtime.own, 'mise' as const])].flatMap(id => id && MANAGERS[id].present() ? [id] : []) : []
    const [said, lists, login] = await Promise.all([
      path ? run(path, spec.args ?? ['--version'], { timeout: 10_000 }) : undefined, Promise.all(kinds.map(id => MANAGERS[id].list(spec).catch(() => []))), path && spec.agent ? loginOf(spec.agent, context) : undefined,
    ])
    const versions = lists.flat(), inside = path && versions.some(item => item.path && (() => { try { return realpathSync(path).startsWith(realpathSync(item.path) + sep) } catch { return false } })())
    const number = said && numberOf(said.out + '\n' + said.err)
    // The shims of a manager are not one more version.
    if (path && spec.runtime && !inside && number && !/\/(shims|\.cargo\/bin)\//.test(path)) versions.push({ version: number, raw: number, active: !versions.some(item => item.active), from: 'system', path })
    versions.sort((a, b) => Number(b.active) - Number(a.active) || newer(a.version, b.version))
    const active = versions.find(item => item.active) ?? versions[0]
    return {
      spec, path, version: spec.runtime ? active?.version ?? number : number || undefined, versions, login, wants: wants.get(spec.id) ?? new Map(), running: spec.runtime ? running(versions.filter(item => item.from !== 'system'), projects) : new Map(),
      from: spec.runtime && active && active.from !== 'system' ? MANAGERS[active.from].name : path ? sourceOf(path) : undefined,
    }
  }
  /** Everything that is installed, read again after a minute or after a change. */
  function all(): Promise<Found[]> {
    if (last && Date.now() - last.at < timing.cacheMs) return last.asked
    forgetManagers()
    const wants = wantsOf(context.projects()), asked = Promise.all(SPECS.map(spec => look(spec, wants)))
    last = { at: Date.now(), asked }
    asked.catch(() => { last = undefined })
    return asked
  }
  const users = (found: Found, version: Installed) => [...new Set([...[...found.wants].filter(([, wanted]) => fits(version.version, version.active, wanted)).map(([id]) => id), ...found.running.get(version.raw) ?? []])]

  /** What can be done with a tool on this machine, and why not. */
  function abilities({ spec, path, versions }: Found): { actions: OpId[]; locked?: string } {
    const { family } = distro()
    if (spec.agent) {
      if (!path) return { actions: ['tool.install'] }
      const own = ['instalador oficial', 'npm'].includes(sourceOf(path)), sign: OpId[] = ['agent.connect', 'agent.disconnect']
      return own ? { actions: ['tool.update', 'tool.remove', ...sign] } : { actions: sign, locked: 'Veio com o sistema: atualiza com ele e se remove no terminal.' }
    }
    if (spec.runtime) {
      const managed = versions.some(item => item.from !== 'system'), bun = spec.id === 'bun' && path?.includes('/.bun/')
      return managed ? { actions: ['tool.install', 'tool.update', 'tool.remove', 'tool.default'] } : versions.length ? { actions: bun ? ['tool.install', 'tool.update'] : ['tool.install'], ...(bun ? {} : { locked: 'A versão de agora veio com o sistema. Uma nova fica ao lado dela, sem root.' }) } : { actions: ['tool.install'] }
    }
    if (path) return { actions: [], locked: 'Veio com o sistema: atualiza com ele e se remove no terminal.' }
    return family !== 'unknown' && spec.packages?.[family] ? { actions: ['tool.install'] } : { actions: [], locked: 'Não sei instalar isto neste sistema.' }
  }

  async function list(who: Principal): Promise<Tool[]> {
    // Only the reading of the screen: what somebody asks to install still finds out which version to get.
    if (context.config.versions !== false) void latest.look()
    const units = await context.services.units?.list().catch(() => []) ?? [], manages = who.can.includes('tools.manage')
    return (await all()).map(found => {
      const { spec, path, version, versions, from, login, wants } = found, installed = Boolean(path || versions.length)
      const newest = spec.runtime ? version && latest.within(spec, version) : latest.single(spec.id)
      const inUnits = spec.group === 'databases' ? units.flatMap(unit => unit.project && new RegExp('(^|/)' + (spec.id === 'postgresql' ? 'postgres' : spec.id)).test(unit.image ?? '') ? [unit.project] : []) : []
      const names = (ids: string[]) => projectNames(context, who, ids), { actions, locked } = abilities(found)
      const root = spec.packages && !distro().own && !who.can.includes('system.manage')
      // Where there can be one account for each server, one more can always come in.
      const settled: OpId | undefined = spec.agent === 'gitlab' ? login?.servers ? undefined : 'agent.disconnect' : login?.state === 'ok' ? 'agent.connect' : 'agent.disconnect'
      const shown = actions.filter(action => action !== settled && !(root && action === 'tool.install'))
      return {
        id: spec.id, name: spec.name, group: spec.group, installed, ...(version ? { version } : {}), ...(newest ? { latest: newest } : {}),
        ...(versions.length ? { versions: versions.map(item => ({ version: item.version, active: item.active, from: item.from === 'system' ? sourceOf(item.path ?? '') : MANAGERS[item.from].name, usedBy: names(users(found, item)) })) } : {}),
        ...(from ? { from } : {}),
        // Whose account it is only matters to who takes care of it.
        ...(login ? { login: manages ? login : { state: login.state, methods: login.methods } } : {}),
        usedBy: names([...wants.keys(), ...inUnits]), actions: shown, ...(locked ? { locked } : {}),
      }
    })
  }
  return {
    list, latest, users, abilities, manager: managerFor,
    async find(id: string): Promise<Found> { return (await all()).find(item => item.spec.id === id)! },
    /** After a change: the next one to ask gets what is there now. */
    changed() { last = undefined; context.publish('tools', {}) },
    close: () => latest.close(),
  }
}
export type Tools = ReturnType<typeof createTools>

const made = new WeakMap<HostContext, Tools>()
/** One for each host: the screen and the operations look at the same reading. */
export function toolsOf(context: HostContext): Tools {
  let found = made.get(context)
  if (!found) made.set(context, found = createTools(context))
  return found
}
