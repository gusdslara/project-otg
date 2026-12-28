import { readdirSync, readFileSync, readlinkSync, statSync } from 'node:fs'
import { join, sep } from 'node:path'
import type { ProjectPlace } from '../modules.ts'
import type { Installed } from './managers.ts'

/** Which version each project asks for, by tool. An empty text: it uses the tool, without saying which version. */
export type Wants = Map<string, Map<string, string>>

const TOOLS: Record<string, string> = { node: 'nodejs', nodejs: 'nodejs', bun: 'bun', java: 'java', go: 'go', golang: 'go', python: 'python', rust: 'rust', dotnet: 'dotnet', deno: 'deno', php: 'php', ruby: 'ruby' }
const first = (text: string) => text.split('\n').map(line => line.trim()).find(line => line && !line.startsWith('#')) ?? ''
type Found = [tool: string, version: string][]

/** Each file by its name. They are only read as text; nothing of a project is run. */
const FILES: Record<string, (text: string) => Found> = {
  '.nvmrc': text => [['nodejs', first(text).replace(/^v/, '')]], '.node-version': text => [['nodejs', first(text).replace(/^v/, '')]],
  '.java-version': text => [['java', first(text)]], '.python-version': text => [['python', first(text)]], '.ruby-version': text => [['ruby', first(text)]],
  '.sdkmanrc': text => [...text.matchAll(/^\s*java\s*=\s*(\S+)/gm)].map(match => ['java', match[1]]),
  '.tool-versions': text => [...text.matchAll(/^\s*([a-z]+)\s+(\S+)/gm)].flatMap(([, name, version]) => TOOLS[name] ? [[TOOLS[name], version] as [string, string]] : []),
  'mise.toml': text => [...(/^\[tools\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text)?.[1] ?? '').matchAll(/^\s*"?([a-z]+)"?\s*=\s*(?:\[\s*)?"([^"]+)"/gm)].flatMap(([, name, version]) => TOOLS[name] ? [[TOOLS[name], version] as [string, string]] : []),
  'package.json': text => {
    const data = JSON.parse(text), manager = String(data.packageManager ?? '')
    return [['nodejs', String(data.engines?.node ?? '')], ...(data.engines?.bun || manager.startsWith('bun@') ? [['bun', String(data.engines?.bun ?? manager.slice(4))] as [string, string]] : [])]
  },
  'bun.lock': () => [['bun', '']], 'deno.json': () => [['deno', '']], 'composer.json': () => [['php', '']], 'Gemfile': () => [['ruby', '']], 'requirements.txt': () => [['python', '']],
  'pyproject.toml': text => [['python', /requires-python\s*=\s*"([^"]+)"/.exec(text)?.[1] ?? '']],
  'pom.xml': text => [['java', /<(?:maven\.compiler\.release|java\.version|maven\.compiler\.source|release)>\s*([\d.]+)\s*</.exec(text)?.[1] ?? '']],
  'build.gradle': text => [['java', /(?:JavaLanguageVersion\.of\(|JavaVersion\.VERSION_|sourceCompatibility\s*=\s*['"]?)(\d+)/.exec(text)?.[1] ?? '']], 'build.gradle.kts': text => FILES['build.gradle'](text),
  'go.mod': text => [['go', /^toolchain go([\d.]+)/m.exec(text)?.[1] ?? /^go ([\d.]+)/m.exec(text)?.[1] ?? '']],
  'rust-toolchain': text => [['rust', /channel\s*=\s*"([^"]+)"/.exec(text)?.[1] ?? first(text)]], 'rust-toolchain.toml': text => FILES['rust-toolchain'](text), 'Cargo.toml': () => [['rust', '']],
  'global.json': text => [['dotnet', String(JSON.parse(text).sdk?.version ?? '')]],
  'Dockerfile': () => [['docker', '']], 'compose.yml': () => [['docker', '']], 'compose.yaml': () => [['docker', '']], 'docker-compose.yml': () => [['docker', '']], 'docker-compose.yaml': () => [['docker', '']],
}
const SKIP = new Set(['node_modules', 'dist', 'build', 'target', 'vendor', '.git'])

/** The folder of the project and the ones right below it, which is where the parts of a repository live. */
export function wantsOf(projects: ProjectPlace[]): Wants {
  const wants: Wants = new Map()
  for (const { id, path } of projects) {
    const mine = new Map<string, string>()
    const look = (folder: string, depth: number) => {
      let items: import('node:fs').Dirent[]
      try { items = readdirSync(folder, { withFileTypes: true }) } catch { return }
      // The files that say the version on purpose come before the ones that only accept a range.
      for (const name of Object.keys(FILES)) {
        if (!items.some(item => item.name === name && item.isFile())) continue
        try {
          const file = join(folder, name)
          if (statSync(file).size > 512 * 1024) continue
          for (const [tool, version] of FILES[name](readFileSync(file, 'utf8'))) if (!mine.get(tool)) mine.set(tool, version.slice(0, 60))
        } catch { /* A broken file says nothing. */ }
      }
      if (depth) for (const item of items.filter(item => item.isDirectory() && !SKIP.has(item.name) && !item.name.startsWith('.')).slice(0, 40)) look(join(folder, item.name), depth - 1)
    }
    look(path, 1)
    for (const [tool, version] of mine) wants.set(tool, (wants.get(tool) ?? new Map()).set(id, version))
  }
  return wants
}

/** Whether an installed version answers to what a project asks for. "24" and "^24.1" are any 24; a range like ">=20" uses the one in use. */
export function fits(version: string, active: boolean, wanted: string): boolean {
  const asked = /^[~^=v]*\s*(\d+(?:\.\d+)*)/.exec(wanted.trim())
  if (!asked) return active
  const parts = asked[1].split('.'), have = version.split(/[.+-]/)
  return (/^\^/.test(wanted) ? parts.slice(0, 1) : /^~/.test(wanted) ? parts.slice(0, 2) : parts).every((part, i) => have[i] === part)
}

/** The projects with a process alive that came out of one of these folders. Only the ones of this same user can be seen. */
export function running(versions: Installed[], projects: ProjectPlace[]): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>()
  let ids: string[] = []
  try { ids = readdirSync('/proc').filter(name => /^\d+$/.test(name)) } catch { return found }
  for (const pid of ids) {
    try {
      const file = readlinkSync('/proc/' + pid + '/exe'), version = versions.find(item => item.path && file.startsWith(item.path + sep))
      if (!version) continue
      const folder = readlinkSync('/proc/' + pid + '/cwd'), project = projects.filter(({ path }) => folder === path || folder.startsWith(path + sep)).sort((a, b) => b.path.length - a.path.length)[0]
      if (project) found.set(version.raw, (found.get(version.raw) ?? new Set()).add(project.id))
    } catch { /* It ended, or it belongs to somebody else. */ }
  }
  return found
}
