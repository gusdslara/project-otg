import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'
import table from '../../shared/stacks.json' with { type: 'json' }
import type { Tech } from '../../shared/contract.ts'
import { run } from '../system/exec.ts'
import type { ProjectFiles } from './files.ts'
import { packagesOf, type Ecosystem, type Packages } from './packages.ts'

type Row = { id: string; name: string; hides?: string[]; covers?: string[]; alone?: boolean; images?: string[]; plugins?: string[] } & Partial<Record<Field, string[]>>
type Field = 'npm' | 'maven' | 'go' | 'cargo' | 'pypi' | 'composer' | 'gem' | 'pub' | 'nuget'
const TECHS = table.techs as Row[], VERSIONS = (table.versions as { tech: string; file: string; match?: string }[]).map(({ tech, file, match }) => ({ tech, file, match: match ? new RegExp(match, 'm') : undefined }))
const FIELDS: Record<Ecosystem, Field> = { npm: 'npm', Maven: 'maven', Go: 'go', 'crates.io': 'cargo', PyPI: 'pypi', Packagist: 'composer', RubyGems: 'gem', Pub: 'pub', NuGet: 'nuget' }
const MOST = 10

/** ">=24.1 <25" is told as "24.1": the number that the project wrote, without the signs. */
const plain = (version: string | undefined) => /\d+(?:\.\d+)*(?:-[0-9A-Za-z.]+)?|^(?:stable|beta|nightly)/.exec(version ?? '')?.[0]
/** The package itself, or one of its group in Maven, or one of its folders in Go. */
const same = (field: Field, wanted: string, name: string) => name === wanted || (field === 'maven' && name.startsWith(wanted + ':')) || (field === 'go' && name.startsWith(wanted + '/'))

/** With what a project is made and in which version. It comes from the lock, then from what the project asks for, then from what is installed. The first one is its face. */
export function stackOf(files: ProjectFiles, { packages, asked }: Pick<Packages, 'packages' | 'asked'> = packagesOf(files)): Tech[] {
  const found = new Map<string, Tech>()
  const put = (id: string, version?: string, from?: string) => {
    const row = TECHS.find(item => item.id === id), before = found.get(id)
    if (!row || before?.version || (before && !version)) return
    found.set(id, { id, name: row.name, ...(version ? { version } : {}), ...(from ? { from } : {}) })
  }
  // Without a lock that says the number, it is the one the project asks for.
  for (const list of [packages.filter(item => item.direct), asked]) for (const item of list) {
    const field = FIELDS[item.ecosystem]
    for (const row of TECHS) if (row[field]?.some(wanted => same(field, wanted, item.name))) put(row.id, row.images ? undefined : plain(item.version), item.from)
  }
  for (const { tech, file, match } of VERSIONS) for (const folder of files.folders) {
    const names = file.includes('/') ? [file] : file.startsWith('*') ? folder.files.filter(name => name.endsWith(file.slice(1))) : folder.files.includes(file) ? [file] : []
    for (const name of names) {
      if (!match && !file.includes('/')) { put(tech, undefined, name); continue }
      const said = match?.exec(files.text(folder.path, name) ?? ''), got = plain(said?.[1])
      // A rule without a number in it only says that it is used.
      if (got || said?.length === 1) put(tech, got, name.split('/').at(-1))
    }
  }
  for (const { path, files: names } of files.folders) {
    for (const name of names.filter(item => /^(docker-)?compose(\.[\w-]+)?\.ya?ml$/.test(item))) for (const [, image] of files.text(path, name)?.matchAll(/^\s*image:\s*["']?([^\s"'#]+)/gm) ?? []) {
      const [, base, tag] = /^(?:docker\.io\/)?(?:library\/)?([^:@]+)(?::([^@]+))?/.exec(image) ?? []
      const row = TECHS.find(item => item.images?.includes(base))
      if (row) put(row.id, /^\d/.test(tag ?? '') ? /^[\d.]+/.exec(tag)![0].replace(/\.$/, '') : undefined, name)
    }
    for (const name of names.filter(item => /^build\.gradle(\.kts)?$/.test(item))) for (const row of TECHS) if (row.plugins?.some(plugin => files.text(path, name)?.includes(plugin))) put(row.id, undefined, name)
    // The versions of the plugins usually live in the catalog of Gradle.
    if (path.split('/').at(-1) === 'gradle' && names.includes('libs.versions.toml')) {
      const text = files.text(path, 'libs.versions.toml') ?? '', numbers = new Map([...text.matchAll(/^\s*([\w-]+)\s*=\s*"([^"\n]+)"/gm)].map(([, name, number]) => [name, number]))
      for (const [, plugin, ref, version] of text.matchAll(/id\s*=\s*"([\w.-]+)"\s*,\s*version(?:\.ref\s*=\s*"([^"]+)"|\s*=\s*"([^"]+)")/g)) {
        const row = TECHS.find(item => item.plugins?.some(name => plugin === name || plugin.startsWith(name + '.'))), number = version ?? numbers.get(ref)
        if (row) { if (!found.get(row.id)?.version) found.delete(row.id); put(row.id, plain(number), 'libs.versions.toml') }
      }
    }
  }
  if (found.has('openjdk') && !found.get('openjdk')!.version) { const jdk = installedJdk(); if (jdk) { found.delete('openjdk'); put('openjdk', jdk, 'instalado') } }
  const rows = TECHS.filter(({ id }) => found.has(id)), hidden = new Set(rows.flatMap(row => [...row.hides ?? [], ...(row.covers ?? []).filter(id => !found.get(id)?.version)]))
  const shown = rows.filter(({ id, alone }) => !hidden.has(id) && !(alone && rows.length > 1))
  return shown.slice(0, MOST).map(({ id }) => found.get(id)!)
}

/** Every JDK says its version in the file "release", so none is started to know. */
export function installedJdk(home = homedir()): string | undefined {
  const places = [join(home, '.sdkman/candidates/java/current'), join(home, '.local/share/mise/installs/java/latest'), '/usr/lib/jvm/default-java', '/usr/lib/jvm/default']
  const list = (folder: string) => { try { return readdirSync(folder).sort().reverse().map(name => join(folder, name)) } catch { return [] } }
  for (const folder of [...places, ...list(join(home, '.sdkman/candidates/java')), ...list(join(home, '.local/share/mise/installs/java')), ...list('/usr/lib/jvm'), ...list(join(home, '.gradle/jdks'))]) {
    try { const version = /^JAVA_VERSION="([^"]+)"/m.exec(readFileSync(join(folder, 'release'), 'utf8'))?.[1]; if (version) return version } catch { /* Not a JDK. */ }
  }
}

const BY_EXTENSION = new Map(Object.entries(table.languages).flatMap(([id, all]) => all.map(item => ['.' + item, id] as const)))
/**
 * What a repository could make git run by itself. "ls-files" only reads the index, and this closes the rest. An index with folders in it
 * ("--sparse" leaves them closed) could make git look for what is missing in the origin, by the program that the repository names.
 */
const QUIET = ['-c', 'protocol.allow=never', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.untrackedCache=false', '-c', 'core.pager=cat']
const FILES = 20_000, BIG = 1024 * 1024

/** How much of the code is of each language, by size. Copies of libraries and generated files stay out, since they are not in git. */
export async function languagesOf(files: ProjectFiles): Promise<{ id: string; percent: number }[]> {
  const { code, out } = await run('git', [...QUIET, '-C', files.root, 'ls-files', '-z', '--cached', '--sparse'], { timeout: 15_000, env: { GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' } })
  const names = code === 0 && out ? out.split('\0') : files.folders.flatMap(({ path, files: all }) => all.map(name => join(path, name)))
  const mine = names.filter(name => BY_EXTENSION.has(extname(name).toLowerCase()) && !/\.min\.(js|css)$|(^|\/)(vendor|node_modules|third_party)\//.test(name)).slice(0, FILES), sizes = new Map<string, number>()
  for (let from = 0; from < mine.length; from += 200) await Promise.all(mine.slice(from, from + 200).map(async name => {
    try {
      const file = join(files.root, name)
      if (!lstatSync(file).isFile()) return
      const { size } = await stat(file), id = BY_EXTENSION.get(extname(name).toLowerCase())!
      if (size <= BIG) sizes.set(id, (sizes.get(id) ?? 0) + size)
    } catch { /* In the index and not in the folder. */ }
  }))
  const total = [...sizes.values()].reduce((sum, size) => sum + size, 0)
  return total ? [...sizes].map(([id, size]) => ({ id, percent: Math.round(size / total * 1000) / 10 })).filter(({ percent }) => percent >= 0.1).sort((a, b) => b.percent - a.percent) : []
}
