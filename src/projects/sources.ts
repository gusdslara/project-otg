import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, normalize, resolve } from 'node:path'
import { fromHome, type ProjectFiles } from './files.ts'

/**
 * Whether a package may be asked about outside of this machine. What a project and an account say about where their packages come
 * from is read from everywhere it may be written, and in doubt the answer is no: the name of a private package never leaves.
 */

export const host = (url: string) => { try { return new URL(url.replace(/^(?:git|registry|sparse)\+/, '')).hostname.toLowerCase() } catch { return '' } }
const HOSTS: Record<string, string[]> = {
  npm: ['registry.npmjs.org', 'registry.yarnpkg.com'], pypi: ['pypi.org', 'files.pythonhosted.org', 'pypi.python.org'], gem: ['rubygems.org'], pub: ['pub.dev', 'pub.dartlang.org'], nuget: ['api.nuget.org', 'www.nuget.org'],
  maven: ['repo.maven.apache.org', 'repo1.maven.org', 'repository.apache.org', 'plugins.gradle.org', 'maven.google.com', 'dl.google.com', 'repo.spring.io', 'oss.sonatype.org', 's01.oss.sonatype.org', 'central.sonatype.com'],
}
export const open = (kind: 'npm' | 'pypi' | 'gem' | 'pub' | 'nuget' | 'maven', url: string) => HOSTS[kind].includes(host(url))

/** What is between two marks, in order. Without the closing one the search ends there, so a file made of openings costs nothing. */
export function* between(text: string, start: string, end: string): Generator<string> {
  for (let at = text.indexOf(start); at >= 0;) {
    const close = text.indexOf(end, at + start.length)
    if (close < 0) return
    yield text.slice(at + start.length, close)
    at = text.indexOf(start, close + end.length)
  }
}
export function without(text: string, start: string, end: string): string {
  let left = '', from = 0
  for (let at = text.indexOf(start); at >= 0; at = text.indexOf(start, from)) {
    const close = text.indexOf(end, at + start.length)
    if (close < 0) break
    left += text.slice(from, at)
    from = close + end.length
  }
  return left + text.slice(from)
}
/** The elements with these names, whatever is inside of them. */
export function* elements(text: string, names: string[]): Generator<[name: string, body: string]> {
  const tag = new RegExp('<(' + names.join('|') + ')>', 'g'), unclosed = new Set<string>()
  for (let found = tag.exec(text); found; found = tag.exec(text)) {
    const name = found[1], close = unclosed.has(name) ? -1 : text.indexOf('</' + name + '>', tag.lastIndex)
    if (close < 0) { unclosed.add(name); continue }
    yield [name, text.slice(tag.lastIndex, close)]
    tag.lastIndex = close + name.length + 3
  }
}
/** The parts of a file of TOML: the name in brackets, empty for what comes first, and what is below it. */
export const sections = (text: string): [name: string, body: string][] => text.split(/^(?=\[)/m).map(part => {
  const name = /^\[+\s*([^\]\n]+?)\s*\]+/.exec(part.slice(0, 500))
  return name ? [name[1].replaceAll('"', ''), part.slice(name[0].length)] : ['', part]
})
/** The folder and the ones above it, up to the project. */
const above = (folder: string): string[] => folder ? [folder, ...above(dirname(folder) === '.' ? '' : dirname(folder))] : ['']
const setting = () => process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
/** Every place where this account may keep the settings of a program. */
const inHome = (...names: string[]) => names.map(fromHome).filter(Boolean)

// ---------- npm ----------

/** Scopes that anybody knows. With a key of npmjs in the account, a package of any other scope may be private there, and nothing in the lock tells. */
const SCOPES = new Set(('types angular angular-devkit angular-eslint schematics babel vitejs vitest vue vueuse nuxt sveltejs astrojs next react-router remix-run solidjs preact lit tailwindcss unocss typescript-eslint typescript eslint eslint-community eslint-react stylistic rollup rolldown esbuild swc rspack parcel webassemblyjs xtuc discoveryjs jest testing-library playwright storybook cypress wdio radix-ui base-ui base-ui-components floating-ui popperjs headlessui heroicons fortawesome fontsource fontsource-variable lucide iconify tabler tanstack reduxjs tiptap lexical codemirror lezer uiw mui emotion chakra-ui ark-ui mantine dnd-kit hookform formatjs internationalized react-aria react-stately react-types react-spring react-three use-gesture nestjs ngrx nx prisma trpc apollo graphql-tools graphql-codegen graphql-typed-document-node aws-sdk aws-crypto smithy azure google-cloud firebase supabase stripe sentry opentelemetry octokit actions grpc protobufjs bufbuild connectrpc fastify hono hapi redis jridgewell nodelib isaacs sinclair sindresorhus szmarczak img napi-rs emnapi tybys oxc-project oxc-parser oxc-resolver biomejs react-native react-native-async-storage react-navigation expo capacitor ionic tauri-apps electron electron-forge modelcontextprotocol anthropic-ai openai langchain huggingface xterm shikijs mdx-js standard-schema humanwhocodes humanfs pkgjs ungap tootallnate cspotcode tsconfig tsconfig-strictest changesets commitlint semantic-release istanbuljs bcoe asamuzakjp csstools noble scure peculiar simplewebauthn alloc ampproject embedded-postgres axe-core').split(' ').map(name => '@' + name))
const KEYS = ['NPM_TOKEN', 'NODE_AUTH_TOKEN', 'NPM_CONFIG_TOKEN', 'BUN_CONFIG_TOKEN', 'BUN_AUTH_TOKEN', 'YARN_NPM_AUTH_TOKEN']

/** Where the packages of each scope come from, from every file that may say it. A lock without the address of a package follows it. */
export function npmRules(files: ProjectFiles, folder: string, own: Iterable<string>) {
  const closed = new Set([...own].map(name => '@' + name)), settled = new Set<string>()
  let main = true, signed = KEYS.some(name => process.env[name])
  const say = (scope: string | undefined, url: string) => { if (scope) { if (!settled.has(scope)) { settled.add(scope); if (!open('npm', url)) closed.add(scope) } } else if (!open('npm', url)) main = false }
  const each = (name: string, ...home: string[]) => [...new Set([...above(folder).flatMap(path => { if (files.sealed(path, name)) main = false; return files.text(path, name) ?? [] }), ...inHome(...home)])]
  for (const name of ['npm_config_registry', 'NPM_CONFIG_REGISTRY', 'BUN_CONFIG_REGISTRY', 'YARN_NPM_REGISTRY_SERVER']) if (process.env[name]) say(undefined, process.env[name])
  for (const text of each('.npmrc', '.npmrc', join(setting(), 'pnpm/rc'), 'Library/Preferences/pnpm/rc', '/etc/npmrc')) {
    for (const [, scope, url] of text.matchAll(/^\s*["']?(?:(@[\w.-]+):)?registry["']?\s*=\s*["']?([^\s"']+)/gm)) say(scope, url)
    for (const [, where] of text.matchAll(/^\s*["']?(\/\/[^\s=]+:)?(?:_authToken|_auth|_password|tokenHelper)["']?\s*=/gm)) if (!where || open('npm', 'https:' + where.replace(/:$/, ''))) signed = true
  }
  for (const text of each('.yarnrc', '.yarnrc')) for (const [, scope, url] of text.matchAll(/^\s*"?(?:(@[\w.-]+):)?registry"?\s+"?([^\s"]+)/gm)) say(scope, url)
  for (const text of each('bunfig.toml', '.bunfig.toml', join(setting(), '.bunfig.toml'))) for (const [name, body] of sections(text)) {
    const url = (value: string) => /https?:\/\/[^"'\s]+/.exec(value)?.[0] ?? '', key = (value: string) => /\b(?:token|password)\b/.test(value)
    const general = name === 'install.registry' ? body : /^\s*(?:install\.)?registry\s*=\s*(.+)$/m.exec(body)?.[1]
    if (general !== undefined && !name.startsWith('install.scopes')) { say(undefined, url(general)); signed ||= key(general) }
    // A scope with a key is private, wherever it is.
    if (name === 'install.scopes') for (const [, scope, rest] of body.matchAll(/^\s*["']?@?([\w.-]+)["']?\s*=\s*(.+)$/gm)) { say('@' + scope, url(rest)); if (key(rest)) closed.add('@' + scope) }
    if (name.startsWith('install.scopes.')) closed.add('@' + name.slice(15).replace(/^@/, ''))
  }
  for (const text of each('.yarnrc.yml', '.yarnrc.yml')) {
    const url = /^npmRegistryServer:\s*["']?([^\s"']+)/m.exec(text)?.[1]
    if (url) say(undefined, url)
    if (/^(?:npmAuthToken|npmAuthIdent|npmRegistries):/m.test(text)) signed = true
    for (const [, scope, rest] of (/^npmScopes:\s*$([\s\S]*?)(?=^\S|(?![\s\S]))/m.exec(text)?.[1] ?? '').matchAll(/^ {2}["']?([\w.-]+)["']?:\s*$((?:\n {4,}.*)*)/gm)) { say('@' + scope, /npmRegistryServer:\s*["']?([^\s"']+)/.exec(rest)?.[1] ?? ''); if (/npmAuth/.test(rest)) closed.add('@' + scope) }
  }
  for (const text of each('pnpm-workspace.yaml', join(setting(), 'pnpm/config.yaml'))) {
    const url = /^registry:\s*["']?([^\s"']+)/m.exec(text)?.[1], list = /^registries:(.*(?:\n[^\S\n]+.*)*)/m.exec(text)?.[1], said = [...(list ?? '').matchAll(/["']?(@[\w.-]+|\bdefault)["']?:\s*["']?([^\s"',}]+)/g)]
    if (url) say(undefined, url)
    for (const [, scope, address] of said) say(scope === 'default' ? undefined : scope, address)
    if (list !== undefined && !said.length) main = false
  }
  return (name: string, url?: string) => {
    const scope = name.startsWith('@') ? name.split('/')[0] : ''
    if (scope && (closed.has(scope) || closed.has(scope.toLowerCase()) || (signed && !SCOPES.has(scope)))) return false
    return url ? open('npm', url) : main
  }
}

// ---------- Go ----------

/** What Go downloads has no registry in the lock. Only the addresses that anybody knows are asked about. */
const GO = /^(golang\.org\/x|google\.golang\.org|gopkg\.in|go\.uber\.org|go\.opentelemetry\.io|go\.mongodb\.org|go\.etcd\.io|k8s\.io|sigs\.k8s\.io|cloud\.google\.com\/go|modernc\.org|gorm\.io|filippo\.io|honnef\.co\/go|rsc\.io|dario\.cat|mvdan\.cc|go\.yaml\.in|gvisor\.dev|go4\.org|golang\.zx2c4\.com|go\.mau\.fi|github\.com|gitlab\.com|bitbucket\.org)\//

/** own: whoever has a repository usually has others that are not public. */
export function goRules(module: string | undefined, own: string | undefined) {
  const said = [process.env.GOPRIVATE, process.env.GONOPROXY, process.env.GONOSUMDB, ...inHome(join(setting(), 'go/env'), 'Library/Application Support/go/env').flatMap(text => [...text.matchAll(/^(?:GOPRIVATE|GONOPROXY|GONOSUMDB)=(.*)$/gm)].map(match => match[1]))]
  const closed = said.flatMap(item => item?.split(',') ?? []).map(item => item.trim().replace(/\/$/, '')).filter(Boolean).map(item => new RegExp('^' + item.replace(/[.+^${}()|\\]/g, '\\$&').replaceAll('*', '[^/]*').replaceAll('?', '[^/]') + '(/|$)'))
  const mine = new Set([module?.includes('.') ? module.toLowerCase().split('/')[1] : undefined, own].filter(Boolean))
  return (name: string) => GO.test(name) && !closed.some(rule => rule.test(name)) && !mine.has(name.toLowerCase().split('/')[1])
}

// ---------- Maven and Gradle ----------

/** The groups that anybody knows, for the projects that also use a repository that is not one of the known ones. "com.github" is not one: there it is the name of any account. */
const MAVEN = /^(org\.(apache|springframework|hibernate|junit|slf4j|postgresql|jetbrains|mockito|assertj|flywaydb|projectlombok|eclipse|bouncycastle|jboss|glassfish|mapstruct|testcontainers|json|yaml)|io\.(quarkus|netty|micrometer|smallrye|vertx|rest-assured|swagger|grpc|projectreactor|jsonwebtoken|ktor)|com\.(google|fasterxml|squareup|android|mysql|h2database|zaxxer|puppycrawl)|androidx|jakarta|javax|junit|ch\.qos|commons-)([.:-]|$)/
const GRADLE = /\.gradle(\.kts)?$/
/** "br.com.exemplo.loja" is of "br.com.exemplo". */
const houseOf = (group: string) => { const parts = group.split('.'); return parts.slice(0, /^(com?|org|net|gov|edu|ind|github|gitlab)$/.test(parts[1] ?? '') ? 3 : 2).join('.') }

export function mavenRules(files: ProjectFiles, own: string | undefined) {
  let elsewhere = false, builder = false
  // JitPack makes packages out of any repository, also of a private one, always with the name of the account in the group.
  const known = (url = '') => { const at = host(url); if (at !== 'jitpack.io' && at !== 'www.jitpack.io') return open('maven', url); builder = true; return true }
  const written: string[] = [], houses = new Set(own ? ['com.github.' + own, 'io.github.' + own] : []), groups = new Set<string>(), parents = new Set<string>()
  const read = (path: string, name: string) => { const text = files.text(path, name); if (text !== undefined) written.push(without(text, '<!--', '-->')); else if (files.sealed(path, name)) elsewhere = true }
  for (const { path, files: names } of files.folders) for (const name of names) if (name === 'pom.xml' || /^(maven-)?settings\.xml$/.test(name) || GRADLE.test(name)) read(path, name)
  for (const name of ['settings.xml', 'extensions.xml']) read('.mvn', name)
  // The settings may be in any file, said only in the line of the command.
  if (/(?:^|\s)(?:-s|-gs|--settings|--global-settings)\b/.test(files.text('.mvn', 'maven.config') ?? '') || files.sealed('.mvn', 'maven.config')) elsewhere = true
  for (const { path, files: names } of files.folders) for (const name of names) if (GRADLE.test(name)) {
    const text = files.text(path, name) ?? ''
    // The scripts that are brought from another file. One that was not read above, or whose name is not written there, may say anything.
    for (const [, from] of text.matchAll(/\bapply\s*[({]?\s*from\s*[:=]?\s*(.{0,300})/g)) {
      const said = /^(?:(?:rootProject\.)?file\s*\(\s*)?(["'])([^"'\n]+)\1/.exec(from)?.[2].replace(/^\$\{?(?:rootDir|rootProject\.projectDir|projectDir)\}?\//, '')
      if (!said || !GRADLE.test(said) || ![path, ''].some(folder => { const to = normalize(join(folder, said)), where = dirname(to) === '.' ? '' : dirname(to); return files.folders.some(item => item.path === where && item.files.includes(to.split('/').at(-1)!)) })) elsewhere = true
    }
    // What is written in code of the project, or only exists in this machine, is not seen here.
    if (/\b(?:includeBuild|mavenLocal|flatDir)\b|\bivy\s*[({]/.test(text)) elsewhere = true
  }
  if (files.folders.some(({ path }) => /(^|\/)buildSrc$/.test(path))) elsewhere = true
  const gradle = process.env.GRADLE_USER_HOME || '.gradle'
  for (const text of [...inHome('.m2/settings.xml', '/etc/maven/settings.xml', ...['init.gradle', 'init.gradle.kts'].map(name => join(gradle, name))), ...folderOf(join(gradle, 'init.d'))]) written.push(without(text, '<!--', '-->'))

  for (const text of written) {
    for (const [, body] of elements(text, ['repository', 'pluginRepository', 'mirror', 'snapshotRepository'])) if (!/<blocked>\s*true/.test(body) && !known(/<url>\s*([^<\s]+)/.exec(body)?.[1])) elsewhere = true
    // A repository whose address is not written there, such as one that comes from a variable, counts as an unknown one.
    for (const { index } of text.matchAll(/\bmaven\s*[({]/g)) if (!known(/["'](https?:[^"']+)/.exec(text.slice(index, index + 1000).split('}', 1)[0])?.[1])) elsewhere = true
    if (/<project[\s>]/.test(text)) {
      const [, parent] = [...elements(text, ['parent'])][0] ?? [], up = /<groupId>\s*([^<\s]+)/.exec(parent ?? '')?.[1], bare = ['parent', 'dependencies', 'dependencyManagement', 'build', 'profiles', 'reporting'].reduce((left, name) => without(left, '<' + name + '>', '</' + name + '>'), text), mine = /<groupId>\s*([^<\s]+)/.exec(bare)?.[1]
      if (mine) groups.add(mine)
      if (up) parents.add(up)
    }
    const group = /^\s*group\s*=\s*['"]([^'"]+)/m.exec(text)?.[1]
    if (group) groups.add(group)
  }
  // A parent that is not in the project brings its own repositories.
  for (const group of parents) if (!MAVEN.test(group)) { if (!groups.has(group)) elsewhere = true; groups.add(group) }
  for (const group of groups) houses.add(MAVEN.test(group) ? group : houseOf(group))
  return (name: string) => { const group = name.split(':')[0]; return ![...houses].some(house => group.toLowerCase() === house.toLowerCase() || group.toLowerCase().startsWith(house.toLowerCase() + '.')) && (!elsewhere || MAVEN.test(name)) && !(builder && /^(com\.(github|gitlab|gitee)|org\.bitbucket)\./.test(group)) }
}
const folderOf = (path: string): string[] => { try { return readdirSync(resolve(homedir(), path)).filter(name => GRADLE.test(name)).slice(0, 50).map(name => fromHome(join(path, name))) } catch { return [] } }

// ---------- Python ----------

/** The other files that a file of requirements brings, and the addresses that it gives. */
const BRINGS = /^\s*(?:-r|-c|--requirement|--constraint)(?:\s+|=|(?=[\w./]))["']?([^\s"'#]+)/gm, INDEX = /^\s*(?:-i|--index-url|--extra-index-url|-f|--find-links|--pypi-url)(?:\s+|=|(?=\w+:))["']?([^\s"']+)/gm

/** Every file of requirements of the project, with the ones they bring. missing: one of them cannot be read. */
export function requirements(files: ProjectFiles): { list: { path: string; name: string; text: string }[]; missing: boolean } {
  const list = new Map<string, { path: string; name: string; text: string }>()
  let missing = false
  const take = (path: string, name: string) => {
    const key = join(path, name)
    if (list.has(key) || list.size >= 200) return
    const text = files.text(path, name)
    if (text === undefined) { missing = true; return }
    list.set(key, { path, name, text })
    for (const [, other] of text.matchAll(BRINGS)) { const to = normalize(join(path, other)); if (/:\/\/|\$|^\//.test(other) || to.startsWith('..')) missing = true; else take(dirname(to) === '.' ? '' : dirname(to), to.split('/').at(-1)!) }
  }
  for (const { path, files: names } of files.folders) for (const name of names) if (/requirements[\w.-]*\.(txt|in)$/.test(name) || (/(^|\/)requirements$/.test(path) && /\.(txt|in)$/.test(name))) take(path, name)
  return { list: [...list.values()], missing }
}

/** pip looks in every address it was given, from any file, and the lock of nobody tells which one answered: one of them being private closes all. */
export function pipOpen(files: ProjectFiles, { list, missing }: ReturnType<typeof requirements>): boolean {
  const urls = list.flatMap(({ text }) => [...text.matchAll(INDEX)].map(match => match[1]))
  for (const name of ['PIP_INDEX_URL', 'PIP_EXTRA_INDEX_URL', 'PIP_FIND_LINKS', 'UV_INDEX', 'UV_INDEX_URL', 'UV_DEFAULT_INDEX', 'UV_EXTRA_INDEX_URL']) if (process.env[name]) urls.push(...process.env[name].trim().split(/\s+/).map(item => item.replace(/^[\w-]+=(?=https?:)/, '')))
  const near = files.folders.flatMap(({ path }) => ['pip.conf', '.venv/pip.conf', 'venv/pip.conf'].flatMap(name => { if (files.sealed(path, name)) missing = true; return files.text(path, name) ?? [] }))
  for (const text of [...near, ...inHome(join(setting(), 'pip/pip.conf'), '.pip/pip.conf', 'Library/Application Support/pip/pip.conf', '/etc/pip.conf', '/etc/xdg/pip/pip.conf', ...(process.env.PIP_CONFIG_FILE ? [process.env.PIP_CONFIG_FILE] : []))]) {
    // The value goes on in the lines below that start with a blank.
    let on = false
    for (const line of text.split('\n')) {
      const [, key, value = ''] = /^\s*([\w-]+)\s*[=:](?!\/\/)\s*(.*)$/.exec(line) ?? []
      if (key) on = /^(extra[-_])?index[-_]url$|^find[-_]links$/.test(key)
      else if (/^\S/.test(line)) on = false
      if (on && !/^\s*[#;]/.test(line)) urls.push(...(key ? value : line).trim().split(/\s+/).filter(Boolean))
    }
  }
  const tables = [...files.folders.flatMap(({ path }) => ['pyproject.toml', 'Pipfile', 'uv.toml'].map(name => [name, files.text(path, name) ?? ''])), ...inHome(join(setting(), 'uv/uv.toml'), '/etc/uv/uv.toml').map(text => ['uv.toml', text])]
  for (const [file, text] of tables) for (const [name, body] of sections(text)) if ((file === 'uv.toml' || /^(tool\.uv(\.(index|pip))?|tool\.(poetry|pdm)\.source|source)$/.test(name)) && !/sources$/.test(name)) {
    for (const [, url] of body.matchAll(/^\s*url\s*=\s*["']([^"'\n]*)/gm)) urls.push(url)
    if (/^\s*(?:(?:extra-|default-)?index(?:-url)?|find-links)\s*=/m.test(body)) urls.push(...[...body.matchAll(/["']([a-z+]+:\/\/[^"'\n]*)/g)].map(match => match[1]))
  }
  return !missing && urls.every(url => open('pypi', url))
}

// ---------- NuGet ----------

/** A source that is not one of the known addresses, such as a folder or one that comes from a variable, counts as private. */
export function nugetOpen(files: ProjectFiles): boolean {
  const outside: string[] = []
  // NuGet also obeys the folders above the project.
  for (let path = dirname(files.root); ; path = dirname(path)) { outside.push(...['nuget.config', 'NuGet.config', 'NuGet.Config'].map(name => join(path, name))); if (path === dirname(path)) break }
  const texts = [...files.folders.flatMap(({ path, files: names }) => names.filter(name => /^nuget\.config$/i.test(name)).map(name => files.text(path, name))), ...inHome('.nuget/NuGet/NuGet.Config', join(setting(), 'NuGet/NuGet.Config'), ...outside)]
  const rules = files.folders.flatMap(({ path, files: names }) => names.filter(name => /\.(cs|fs|vb)proj$|\.(props|targets)$/.test(name)).map(name => files.text(path, name) ?? ''))
  return !rules.some(text => /RestoreSources|RestoreAdditionalProjectSources|RestoreConfigFile/.test(text)) && texts.every(text => text !== undefined
    && [...elements(without(text, '<!--', '-->'), ['packageSources'])].every(([, body]) => [...body.matchAll(/<add\s([^<>]*)/g)].every(([, item]) => open('nuget', /\bvalue\s*=\s*["']([^"']*)/.exec(item)?.[1] ?? ''))))
}
