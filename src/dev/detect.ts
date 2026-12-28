import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { which } from '../system/exec.ts'

/** The command of a dev server: a list, never a phrase for a shell. {port} and {host} are changed for the reserved ones at each start. */
export type Found = { name: string; command: string[]; framework?: Framework }
export type Framework = 'vite' | 'next' | 'astro' | 'nuxt' | 'angular' | 'compose'

/** Each one with the options that hold it to the reserved port and to this machine. */
const FRAMEWORKS: [Framework, RegExp, string[]][] = [
  ['vite', /^vite( dev| serve)?( |$)/, ['--port', '{port}', '--strictPort', '--host', '{host}']],
  ['next', /^next dev( |$)/, ['--port', '{port}', '--hostname', '{host}']],
  ['astro', /^astro dev( |$)/, ['--port', '{port}', '--host', '{host}']],
  ['nuxt', /^(nuxt|nuxi) dev( |$)/, ['--port', '{port}', '--host', '{host}']],
  ['angular', /^ng serve( |$)/, ['--port', '{port}', '--host', '{host}']],
]
/** Where the screen of a project usually lives when it is not at its root. */
const FOLDERS = ['', 'web', 'webapp', 'frontend', 'front', 'client', 'site', 'app', 'apps/web']
const COMPOSE = ['compose.dev.yaml', 'compose.dev.yml', 'docker-compose.dev.yml', 'compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml']

const read = (path: string) => { try { return readFileSync(path, 'utf8') } catch { return undefined } }

/** ${PORT} given only to this machine, in the short form or in the long one. */
const HERE = /(?:127\.0\.0\.1|\[::1\]):\$\{?PORT\b[^}\s]*\}?:\d/, LONG = /published:\s*["']?\$\{?PORT\b/
/** ${PORT}:3000, alone or with another address: Docker gives it to the whole network, and past the firewall. */
const WIDE = /(?<!(?:127\.0\.0\.1|\[::1\]):)\$\{?PORT\b[^}\s"']*\}?:\d/
/** A compose file only serves when it takes the reserved port from outside, and only for this machine; with a fixed one the address would never answer. */
function compose(folder: string): Found | undefined {
  for (const file of COMPOSE) {
    const text = read(join(folder, file)), services = text && /^services:[^\n]*\n((?:[ \t]+[^\n]*\n?|[ \t]*#[^\n]*\n|\n)*)/m.exec(text)?.[1]
    if (!services || WIDE.test(services) || !(HERE.test(services) || (LONG.test(services) && /host_ip:\s*["']?(127\.0\.0\.1|::1)/.test(services)))) continue
    const indent = /^([ \t]+)[\w.-]+:/m.exec(services)?.[1], names = [...services.matchAll(/^([ \t]+)([\w.-]+):/gm)].filter(([, space]) => space === indent).map(([, , name]) => name!)
    const name = names.find(name => name === 'dev') ?? names.find(name => /(^|[-_.])dev([-_.]|$)/.test(name))
    if (name) return { name: 'web', framework: 'compose', command: ['docker', 'compose', '-f', file, 'up', name] }
  }
}

/** The one the project was installed with, which knows where its programs are. */
function managerOf(root: string, folder: string, wanted: unknown): 'bun' | 'pnpm' | 'yarn' | 'npm' {
  const named = /^(bun|pnpm|yarn|npm)@/.exec(String(wanted ?? ''))?.[1]
  if (named) return named as 'bun'
  for (const place of new Set([folder, root])) for (const [file, name] of [['bun.lock', 'bun'], ['bun.lockb', 'bun'], ['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['package-lock.json', 'npm']] as const) if (existsSync(join(place, file))) return name
  return which('bun') ? 'bun' : 'npm'
}
const INSIDE = { bun: (folder: string) => ['--cwd=' + folder], pnpm: (folder: string) => ['-C', folder], yarn: (folder: string) => ['--cwd', folder], npm: (folder: string) => ['--prefix', folder] }

/** What the project itself says that puts it to run, or nothing: then a person tells it. */
export function detect(root: string): Found | undefined {
  const held = compose(root)
  if (held) return held
  for (const folder of FOLDERS) {
    const text = read(join(root, folder, 'package.json'))
    if (!text) continue
    let kept: { scripts?: Record<string, unknown>; packageManager?: unknown }
    try { kept = JSON.parse(text) } catch { continue }
    const script = kept.scripts?.dev
    if (typeof script !== 'string' || !script.trim()) continue
    const manager = managerOf(root, join(root, folder), kept.packageManager), at = folder ? INSIDE[manager](folder) : []
    // Options at the end of a script with more than one command would go to the last one only.
    const known = /[;&|<>`]|\$\(/.test(script) ? undefined : FRAMEWORKS.find(([, start]) => start.test(script.trim().replace(/^(?:cross-env\s+)?(?:[A-Z_][A-Z0-9_]*=\S+\s+)*/, '')))
    // A port that the script already gives loses to the one that comes last.
    const options = known?.[2] ?? []
    return { name: 'web', ...(known ? { framework: known[0] } : {}), command: [manager, ...at, 'run', 'dev', ...(options.length && manager === 'npm' ? ['--'] : []), ...options] }
  }
}
/** Next refuses what its pages ask for from another origin until its own configuration names it. The line is only shown: nothing here writes in the project. */
export const nextLine = (host: string) => "allowedDevOrigins: ['" + host + "'],"
