import { ownerOf, type ProjectFiles } from './files.ts'
import { between, elements, goRules, host, mavenRules, npmRules, nugetOpen, open, pipOpen, requirements, sections, without } from './sources.ts'

export type Ecosystem = 'npm' | 'Go' | 'Maven' | 'crates.io' | 'PyPI' | 'Packagist' | 'RubyGems' | 'Pub' | 'NuGet'
export interface Package {
  name: string; ecosystem: Ecosystem; version: string
  /** Asked for by the project itself, and not by another package. */
  direct: boolean
  /** Known to come from the public registry. What is not known to be public never leaves the machine. */
  open: boolean
  from: string
}
/** What a project asks for by name, with the version as it was written there: it may be a range, so nobody is asked about it. */
export interface Asked { name: string; ecosystem: Ecosystem; version?: string; from: string }
export interface Packages { packages: Package[]; /** The files that were read, by name. */ from: string[]; /** Whether every version came from a lock. */ locked: boolean; asked: Asked[] }

const json = (text: string | undefined): any => { try { return JSON.parse(text ?? '') } catch { return undefined } }
const NAME = /^[@\w][\w@./:+~-]{0,213}$/, NUMBER = /^v?\d[\w.+~!-]*$/

/** The lock of Bun is JSON with a comma after the last item. */
function loose(text: string): any {
  const parts: string[] = []
  let from = 0, quoted = false
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (quoted) { if (code === 92) i++; else if (code === 34) quoted = false; continue }
    if (code === 34) quoted = true
    if (code !== 44) continue
    let next = i + 1
    while (next - i < 200 && /\s/.test(text[next] ?? '')) next++
    if (text[next] === '}' || text[next] === ']') { parts.push(text.slice(from, i)); from = i + 1 }
  }
  return json(parts.join('') + text.slice(from))
}

// ---------- npm ----------

type Found = { name: string; version: string; url?: string; top: boolean }
const NPM: Record<string, (text: string) => Found[]> = {
  'bun.lock': text => Object.entries(loose(text)?.packages ?? {}).flatMap(([key, item]) => {
    if (!Array.isArray(item)) return []
    const [, name, version] = /^(.+)@(\d[^@/:]*)$/.exec(String(item[0])) ?? []
    return name ? [{ name, version, ...(item[1] ? { url: String(item[1]) } : {}), top: key === name }] : []
  }),
  'package-lock.json'(text) {
    const data = json(text)
    if (data?.packages) return Object.entries(data.packages as Record<string, any>).flatMap(([key, item]) => {
      const at = key.lastIndexOf('node_modules/')
      return at < 0 || item.link || !item.version ? [] : [{ name: String(item.name ?? key.slice(at + 13)), version: String(item.version), ...(item.resolved ? { url: String(item.resolved) } : {}), top: at === 0 }]
    })
    const walk = (all: Record<string, any>, top: boolean): Found[] => Object.entries(all ?? {}).flatMap(([name, item]) => [{ name, version: String(item.version), ...(item.resolved ? { url: String(item.resolved) } : {}), top }, ...walk(item.dependencies, false)])
    return walk(data?.dependencies, true)
  },
  'pnpm-lock.yaml'(text) {
    const asked = new Set([...text.matchAll(/^\s+['"]?([@\w][\w@./-]*)['"]?:\s*\n\s+specifier: .*\n\s+version: ['"]?(\d[^\s('"]*)/gm)].map(([, name, version]) => name + '@' + version))
    return [...(/^packages:\s*$([\s\S]*?)(?=^\S|(?![\s\S]))/m.exec(text)?.[1] ?? '').matchAll(/^ {2}(\S.{0,400}):$((?:\n {4,}.*)*)/gm)].flatMap(([, key, body]) => {
      const [, name, version] = /^\/?((?:@[^@/]+\/)?[^@/]+)[@/](\d[^(]*)/.exec(key.replace(/^['"]|['"]$/g, '')) ?? [], url = /tarball:\s*['"]?([^\s,'"}]+)/.exec(body)?.[1]
      return name ? [{ name, version, ...(url ? { url } : {}), top: asked.has(name + '@' + version) }] : []
    })
  },
  'yarn.lock': text => text.split(/\n(?=\S)/).flatMap(block => {
    const version = /^ {2}version:?\s+"?([^"\s]+)/m.exec(block)?.[1], name = /^"?(@?[^@"\s]+)@/.exec(block)?.[1], url = /^ {2}resolved\s+"([^"]+)"/m.exec(block)?.[1], real = /^ {2}resolution:\s+"(@?[^@"]+)@([a-z]+):/m.exec(block)
    if (!version || !name || (real && real[2] !== 'npm')) return []
    return [{ name: real?.[1] ?? name, version, ...(url ? { url } : {}), top: true }]
  }),
}

// ---------- the others ----------

/** The versions of a pom that are written in it or in its properties. A version that only Maven knows how to find is left out. */
function pomPackages(files: ProjectFiles): { name: string; version: string }[] {
  const poms = files.folders.flatMap(({ path, files: names }) => names.includes('pom.xml') ? [without(files.text(path, 'pom.xml') ?? '', '<!--', '-->')] : []), props = new Map<string, string>(), found: { name: string; version: string }[] = []
  for (const pom of poms) for (const body of between(pom, '<properties>', '</properties>')) for (const [, name, value] of body.matchAll(/<([\w.-]+)>([^<]*)<\/\1>/g)) if (!props.has(name)) props.set(name, value.trim())
  const read = (body: string, name: string) => new RegExp('<' + name + '>([^<]*)</' + name + '>').exec(body)?.[1].trim()
  // A value made of others that are made of others would grow without end.
  const fill = (value: string | undefined, depth = 0): string | undefined => value === undefined || depth > 5 || value.length > 300 ? undefined : value.includes('${') ? ((next: string) => next === value ? undefined : fill(next, depth + 1))(value.replace(/\$\{([^}]+)\}/g, (whole, name) => props.get(name) ?? whole)) : value
  const boms = new Map<string, string>()
  for (const pom of poms) {
    const items = [...elements(pom, ['dependency', 'parent', 'plugin', 'extension'])].map(([kind, body]) => ({ kind, group: fill(read(body, 'groupId')), id: fill(read(body, 'artifactId')), version: fill(read(body.split('<dependencies>', 1)[0], 'version')) }))
    for (const { group, version } of items) if (group && version) for (const known of ['io.quarkus', 'org.springframework.boot']) if (group === known || group.startsWith(known + '.')) boms.set(known, version)
    for (const { kind, group, id, version } of items) if (group && id && (kind === 'dependency' || (kind === 'parent' && group.startsWith('org.springframework')))) { const number = version ?? boms.get(group); if (number) found.push({ name: group + ':' + id, version: number }) }
  }
  return found
}

function gradlePackages(files: ProjectFiles): { list: { name: string; version: string }[]; locked: boolean; from: string[] } {
  const asked = new Map<string, string>(), locked = new Map<string, string>(), from = new Set<string>()
  for (const { path, files: names } of files.folders) for (const name of names) {
    const text = /^(build\.gradle(\.kts)?|gradle\.lockfile|libs\.versions\.toml)$/.test(name) ? files.text(path, name) ?? '' : ''
    if (!text) continue
    if (name === 'gradle.lockfile') for (const [, item, version] of text.matchAll(/^([\w.-]+:[\w.-]+):([\w.+-]+)=/gm)) { locked.set(item, version); from.add(name) }
    else if (name === 'libs.versions.toml') {
      const numbers = new Map([...(/^\[versions\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text)?.[1] ?? '').matchAll(/^\s*"?([\w.-]+)"?\s*=\s*"([^"]+)"/gm)].map(([, key, value]) => [key, value]))
      for (const line of (/^\[libraries\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text)?.[1] ?? '').split('\n')) {
        const whole = /=\s*"([\w.-]+:[\w.-]+):([\w.+-]+)"/.exec(line), item = whole?.[1] ?? /module\s*=\s*"([^"]+)"/.exec(line)?.[1] ?? [/group\s*=\s*"([^"]+)"/.exec(line)?.[1], /name\s*=\s*"([^"]+)"/.exec(line)?.[1]].filter(Boolean).join(':')
        const version = whole?.[2] ?? numbers.get(/version\.ref\s*=\s*"([^"]+)"/.exec(line)?.[1] ?? '') ?? /version\s*=\s*"([^"]+)"/.exec(line)?.[1]
        if (item.includes(':')) { asked.set(item, version ?? ''); from.add(name) }
      }
    } else {
      for (const [, item, version] of text.matchAll(/['"]([\w.-]+:[\w.-]+)(?::([\w.+-]+))?['"]/g)) if (!asked.get(item)) { asked.set(item, version ?? ''); from.add(name) }
      for (const [, id, version] of text.matchAll(/id\s*\(?\s*['"](io\.quarkus|org\.springframework\.boot)['"]\s*\)?\s*version\s*['"]([^'"]+)/g)) { asked.set(id + ':' + id + '.gradle.plugin', version); from.add(name) }
    }
  }
  if (locked.size) return { list: [...locked].map(([name, version]) => ({ name, version })), locked: true, from: [...from] }
  return { list: [...asked].filter(([, version]) => version).map(([name, version]) => ({ name, version })), locked: false, from: [...from] }
}
const gradleAsked = (files: ProjectFiles) => new Set(files.folders.flatMap(({ path, files: names }) => names.filter(name => /^(build\.gradle(\.kts)?|libs\.versions\.toml)$/.test(name)).flatMap(name => [...(files.text(path, name) ?? '').matchAll(/['"]([\w.-]+:[\w.-]+)(?::[\w.+-]+)?['"]/g)].map(match => match[1]))))

/** Everything a project uses, from its locks; without one, only what its own files say exactly. */
export function packagesOf(files: ProjectFiles): Packages {
  const found = new Map<string, Package>(), from = new Set<string>()
  const owner = ownerOf(files.root), asked: Asked[] = []
  let locked = true
  const put = (ecosystem: Ecosystem, name: string, version: string, direct: boolean, isOpen: boolean, source: string) => {
    if (!NAME.test(name) || !NUMBER.test(version) || version.length > 100) return
    const key = ecosystem + ' ' + name + ' ' + version, before = found.get(key)
    from.add(source)
    // Said in two places, it is public only when both agree.
    found.set(key, { name, ecosystem, version, direct: direct || Boolean(before?.direct), open: isOpen && before?.open !== false, from: before?.from ?? source })
  }
  const ask = (ecosystem: Ecosystem, name: string, version: unknown, source: string) => { if (NAME.test(name) && asked.length < 5000) asked.push({ name, ecosystem, ...(typeof version === 'string' && /^[\^~<>=!v\s]*\d/.test(version) ? { version: version.slice(0, 100) } : {}), from: source }) }
  const all = (name: string) => files.folders.flatMap(({ path, files: names }) => names.includes(name) ? [{ path, text: files.text(path, name) ?? '' }] : [])
  const below = (folder: string) => (item: { path: string }) => !folder || item.path === folder || item.path.startsWith(folder + '/')

  const manifests = all('package.json').map(({ path, text }) => ({ path, data: json(text) })), named = manifests.flatMap(({ data }) => typeof data?.name === 'string' ? [data.name as string] : [])
  const wants = ({ data }: { data: any }) => ['dependencies', 'devDependencies', 'optionalDependencies'].flatMap(field => Object.entries((data?.[field] ?? {}) as Record<string, unknown>))
  for (const manifest of manifests) for (const [name, version] of wants(manifest)) ask('npm', name, version, 'package.json')
  // Whoever has a scope, on npm or on GitHub, usually has packages in it that are not public.
  const scopes = new Set([...named.flatMap(name => /^@([\w.-]+)\//.exec(name)?.[1] ?? []), ...(owner ? [owner] : [])])
  for (const { path, files: names } of files.folders) {
    const name = ['bun.lock', 'pnpm-lock.yaml', 'package-lock.json', 'yarn.lock'].find(item => names.includes(item))
    if (!name) continue
    const direct = new Set(manifests.filter(below(path)).flatMap(wants).map(([item]) => item)), own = new Set(named), rule = npmRules(files, path, scopes)
    for (const item of NPM[name](files.text(path, name) ?? '')) if (!own.has(item.name)) put('npm', item.name, item.version, item.top && direct.has(item.name), rule(item.name, item.url), name)
  }

  for (const { text } of all('go.mod')) {
    const rule = goRules(/^module\s+"?([^\s"]+)/m.exec(text)?.[1], owner), replaced = new Set([...text.matchAll(/^(?:replace)?\s*(\S+)(?:\s+v\S+)?\s+=>/gm)].map(match => match[1]))
    for (const [, name, version, note] of text.matchAll(/^(?:require\s+|\s+)([\w-]+(?:\.[\w-]+)+\/\S+)\s+v(\d\S*)(.*)$/gm)) if (!replaced.has(name)) put('Go', name, version, !note.includes('indirect'), rule(name), 'go.mod')
  }

  const crates = all('Cargo.toml').map(({ path, text }) => ({ path, list: sections(text).filter(([name]) => /^(workspace\.|target\..*\.)?(dev-|build-)?dependencies$/.test(name)).flatMap(([, body]) => [...body.matchAll(/^\s*([\w-]+)\s*(?:\.workspace)?\s*=(.*)$/gm)].map(([, name, rest]) => [/\bpackage\s*=\s*"([\w-]+)"/.exec(rest)?.[1] ?? name, /^\s*"([^"]+)"/.exec(rest)?.[1] ?? /\bversion\s*=\s*"([^"]+)"/.exec(rest)?.[1]] as const)) }))
  for (const { list } of crates) for (const [name, version] of list) ask('crates.io', name, version, 'Cargo.toml')
  for (const { path, text } of all('Cargo.lock')) {
    const direct = new Set(crates.filter(below(path)).flatMap(({ list }) => list.map(([name]) => name)))
    for (const block of text.split('[[package]]').slice(1)) {
      const read = (field: string) => new RegExp('^' + field + '\\s*=\\s*"([^"]+)"', 'm').exec(block)?.[1] ?? '', source = read('source')
      if (source) put('crates.io', read('name'), read('version'), direct.has(read('name')), /^registry\+https:\/\/github\.com\/rust-lang\/crates\.io-index$|^sparse\+https:\/\/index\.crates\.io\/?$/.test(source), 'Cargo.lock')
    }
  }

  const openMaven = mavenRules(files, owner)
  for (const { name, version } of pomPackages(files)) { locked = false; put('Maven', name, version, true, openMaven(name), 'pom.xml') }
  const gradle = gradlePackages(files), wanted = gradle.locked ? gradleAsked(files) : undefined
  if (gradle.list.length && !gradle.locked) locked = false
  for (const { name, version } of gradle.list) put('Maven', name, version, !wanted || wanted.has(name), openMaven(name), gradle.locked ? 'gradle.lockfile' : gradle.from.find(item => item === 'libs.versions.toml') ?? gradle.from[0])

  const plain = (name: string) => name.toLowerCase().replace(/[-_.]+/g, '-')
  for (const { path, files: names } of files.folders) {
    const list = pythonAsks(files.text(path, 'pyproject.toml') ?? '', files.text(path, 'Pipfile') ?? ''), direct = new Set(list.map(item => plain(item.name)))
    for (const { name, version, from } of list) ask('PyPI', plain(name), version, from)
    for (const name of ['uv.lock', 'poetry.lock'].filter(item => names.includes(item))) for (const block of (files.text(path, name) ?? '').split('[[package]]').slice(1)) {
      const read = (field: string, text = block) => new RegExp('^' + field + '\\s*=\\s*"([^"]+)"', 'm').exec(text)?.[1] ?? '', origin = block.indexOf('[package.source]')
      const source = name === 'uv.lock' ? /^source\s*=\s*\{\s*registry\s*=\s*"([^"]+)"/m.exec(block)?.[1] : origin < 0 ? '' : read('url', block.slice(origin))
      if (source === undefined) continue
      put('PyPI', plain(read('name')), read('version'), direct.has(plain(read('name'))), name === 'uv.lock' ? open('pypi', source) : origin < 0 || open('pypi', source), name)
    }
    if (names.includes('Pipfile.lock')) {
      const data = json(files.text(path, 'Pipfile.lock')), sources = (data?._meta?.sources ?? []) as { name: string; url: string }[]
      for (const group of ['default', 'develop']) for (const [name, item] of Object.entries((data?.[group] ?? {}) as Record<string, any>)) put('PyPI', plain(name), String(item.version ?? '').replace(/^==/, ''), direct.has(plain(name)), (sources.length > 0 && sources.every(source => open('pypi', source.url))) || sources.some(source => source.name === item.index && open('pypi', source.url)), 'Pipfile.lock')
    }
  }
  const pip = requirements(files), openPip = pipOpen(files, pip)
  for (const { name, text } of pip.list) for (const [, item, exact, range] of text.matchAll(/^\s*([A-Za-z0-9][\w.-]*)(?:\[[^\]\n]*\])?[^\S\n]*(?:===?[^\S\n]*(\d[\w.+!-]*)(?![\w.*])|([^\n]*))/gm)) if (exact) put('PyPI', plain(item), exact, true, openPip, name); else ask('PyPI', plain(item), range, name)

  const composed = (path: string) => { const manifest = json(files.text(path, 'composer.json')); return Object.entries({ ...manifest?.require, ...manifest?.['require-dev'] } as Record<string, unknown>) }
  for (const { path } of all('composer.json')) for (const [name, version] of composed(path)) if (name.includes('/')) ask('Packagist', name, version, 'composer.json')
  for (const { path, text } of all('composer.lock')) {
    const data = json(text), names = new Set(composed(path).map(([name]) => name))
    for (const item of [...data?.packages ?? [], ...data?.['packages-dev'] ?? []]) put('Packagist', String(item.name), String(item.version ?? '').replace(/^v/, ''), names.has(item.name), host(String(item['notification-url'] ?? '')) === 'packagist.org', 'composer.lock')
  }
  for (const { text } of all('Gemfile')) for (const [, name, version] of text.matchAll(/^\s*gem\s+['"]([\w.-]+)['"](?:\s*,\s*['"]([^'"\n]+)['"])?/gm)) ask('RubyGems', name, version, 'Gemfile')
  for (const { path, text } of all('Gemfile.lock')) {
    const direct = new Set([...(files.text(path, 'Gemfile') ?? '').matchAll(/^\s*gem\s+['"]([\w.-]+)/gm)].map(match => match[1]))
    for (const [, body] of text.matchAll(/^GEM\n([\s\S]*?)(?=^\S|(?![\s\S]))/gm)) {
      const remotes = [...body.matchAll(/^ {2}remote:\s*(\S+)/gm)].map(match => match[1])
      for (const [, name, version] of body.matchAll(/^ {4}([\w.-]+) \(([^)\s]+)\)$/gm)) put('RubyGems', name, version, direct.has(name), remotes.length > 0 && remotes.every(url => open('gem', url)), 'Gemfile.lock')
    }
  }
  for (const { text } of all('pubspec.lock')) for (const [, name, body] of text.matchAll(/^ {2}([\w-]+):\s*$((?:\n {4,}.*)*)/gm)) {
    const version = /^ {4}version:\s*"?([^"\s]+)/m.exec(body)?.[1], url = /^ {6}url:\s*"?([^"\s]+)/m.exec(body)?.[1], source = /^ {4}source:\s*(\w+)/m.exec(body)?.[1]
    if (source === 'hosted' && version) put('Pub', name, version, /dependency:\s*"?direct/.test(body), Boolean(url && open('pub', url)), 'pubspec.lock')  }
  const nuget = nugetOpen(files)
  for (const { path, files: names } of files.folders) {
    const lock = json(files.text(path, 'packages.lock.json'))
    if (names.includes('packages.lock.json')) for (const group of Object.values((lock?.dependencies ?? {}) as Record<string, any>)) for (const [name, item] of Object.entries(group as Record<string, any>)) { if (item.type !== 'Project') put('NuGet', name, String(item.resolved ?? ''), item.type === 'Direct', nuget, 'packages.lock.json') }
    else for (const name of names.filter(item => /^Directory\.Packages\.props$|\.(cs|fs|vb)proj$/.test(item))) for (const [, item, version] of (files.text(path, name) ?? '').matchAll(/<Package(?:Reference|Version)\s+Include="([^"]+)"\s+Version="(\d[^"]*)"/g)) { locked = false; put('NuGet', item, version, true, nuget, name) }
  }
  if (found.size && [...found.values()].some(item => /requirements/.test(item.from) || pip.list.some(({ name }) => name === item.from))) locked = false
  // What one part of the project says is private is not asked about because of another part, in any version.
  const closed = new Set([...found.values()].filter(item => !item.open).map(item => item.ecosystem + ' ' + item.name))
  return { packages: [...found.values()].map(item => closed.has(item.ecosystem + ' ' + item.name) ? { ...item, open: false } : item), from: [...from], locked, asked }
}

/** What a pyproject or a Pipfile asks for: only from the tables of dependencies, since a keyword may be the name of a framework. */
function pythonAsks(project: string, pipfile: string): { name: string; version?: string; from: string }[] {
  const found: { name: string; version?: string; from: string }[] = []
  for (const [text, from] of [[project, 'pyproject.toml'], [pipfile, 'Pipfile']]) for (const [name, body] of sections(text)) {
    if (/^(tool\.poetry\.(group\.[\w-]+\.)?(dev-)?dependencies|packages|dev-packages)$/.test(name)) for (const [, item, rest] of body.matchAll(/^\s*"?([A-Za-z0-9][\w.-]*)"?\s*=(.*)$/gm)) { if (item !== 'python') found.push({ name: item, version: /["']([^"']*\d[^"']*)["']/.exec(rest)?.[1], from }) }
    const any = /^(project\.optional-dependencies|dependency-groups|tool\.pdm\.dev-dependencies)$/.test(name)
    if (!any && !/^(project|tool\.uv|)$/.test(name)) continue
    const list = /^\s*"?([\w.-]+)"?\s*=\s*\[/gm, piece = /"([^"\n]*)"|'([^'\n]*)'|#[^\n]*|\]/g
    for (let start = list.exec(body); start; start = list.exec(body)) {
      const wanted = any || /^((project\.)?dependencies|dev-dependencies)$/.test(start[1])
      piece.lastIndex = list.lastIndex
      let item = piece.exec(body)
      for (; item && item[0] !== ']'; item = piece.exec(body)) { const [, name, version] = /^\s*([A-Za-z0-9][\w.-]*)(?:\[[^\]]*\])?\s*([^;@]*)/.exec(item[1] ?? item[2] ?? '') ?? []; if (wanted && name) found.push({ name, version, from }) }
      if (!item) break
      list.lastIndex = piece.lastIndex
    }
  }
  return found
}
/** The names of files that say something here, to know when to read again. */
export const MATTERS = (name: string) => /^(package(-lock)?\.json|bun\.lockb?|bunfig\.toml|pnpm-lock\.yaml|yarn\.lock|\.npmrc|\.yarnrc\.yml|go\.mod|Cargo\.(toml|lock)|pom\.xml|.*\.gradle(\.kts)?|gradle\.lockfile|libs\.versions\.toml|pyproject\.toml|Pipfile(\.lock)?|uv\.lock|poetry\.lock|.*requirements.*\.(txt|in)|(base|common|constraints|dev|prod|production|test)\.(txt|in)|\.yarnrc|pnpm-workspace\.yaml|nuget\.config|pip\.conf|uv\.toml|.*\.(props|targets)|(maven-)?settings\.xml|composer\.(json|lock)|Gemfile(\.lock)?|pubspec\.(yaml|lock)|packages\.lock\.json|.*\.(cs|fs|vb)proj|.*\.sln|global\.json|Dockerfile|(docker-)?compose.*\.ya?ml|\.nvmrc|\.(node|bun|java|python|ruby)-version|\.sdkmanrc|\.tool-versions|\.fvmrc|mise\.toml|rust-toolchain(\.toml)?|deno\.(jsonc?|lock)|mix\.exs|Package\.swift|CMakeLists\.txt|index\.html)$/i.test(name)
