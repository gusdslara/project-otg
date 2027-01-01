import { lstatSync, readdirSync, readFileSync, realpathSync, type Dirent } from 'node:fs'
import { basename, dirname, join, sep } from 'node:path'
import type { ProjectKind } from '../../shared/published.ts'

/**
 * What the files of a project say of what it is and of where it is published. Only text is read: nothing of a project is run, no link leads
 * outside of it, and it happens in the worker of reader.ts, with its limits of time and memory.
 */

/** An app of Android, by its manifest. hub: how the app is called in the place its updates come from; base: where that is. */
export interface App { for: 'phone' | 'watch' | 'tv'; id?: string; version?: string; hub?: string; base?: string }
export interface Clues {
  kinds: ProjectKind[]
  version?: string; /** Of the app for computers, when it has one. */ desktop?: string
  apps: App[]
  /** Addresses of where the app for computers looks for updates. */
  updates: string[]
  /** Domains the project itself says it is published in. */
  domains: string[]
  /** Domains written in its presentation. strong: as its own address, and not only mentioned. */
  links: { host: string; strong: boolean }[]
  stores: { name: string; url: string; for: ProjectKind[] }[]
  /** Names of its packages, to know whether an address of a store is of it. */
  names: string[]
  /** It is a repository, so the ones inside of it are there as a part. */
  git: boolean
}

const SKIP = new Set(['node_modules', 'bower_components', 'dist', 'build', 'out', 'target', 'vendor', 'venv', '__pycache__', 'coverage', 'Pods', 'worktrees', 'testdata', 'fixtures', 'test', 'tests', 'androidTest',
  // copies of the code of others, and what only shows how something is used
  'external', 'externals', 'third_party', 'third-party', '3rdparty', 'deps', 'submodules', 'ref', 'refs', 'example', 'examples', 'demo', 'samples',
  // inside an app: big, and with nothing to say here
  'res', 'java', 'kotlin', 'cpp', 'jni', 'jniLibs', 'assets'])
const DEPTH = 7, FOLDERS = 4000, SMALL = 256 * 1024, HOST = /^(?=.{4,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/
const WEB = ['next', 'nuxt', '@sveltejs/kit', 'astro', '@angular/core', 'react-dom', 'vue', 'svelte', 'solid-js', 'gatsby', '@remix-run/react', 'vite', 'express', 'fastify', 'hono', '@nestjs/core']
const json = (text: string | undefined): any => { try { return JSON.parse(text ?? '') } catch { return undefined } }
const number = (text: string | undefined) => /^v?\d+(?:\.\d+)*(?:[-+][\w.-]+)?$/.test(text ?? '') ? text!.replace(/^v/, '') : undefined
const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '')
const isHost = (value: unknown): value is string => typeof value === 'string' && HOST.test(value.toLowerCase())

/** The stores whose address says what it is of. slug: the part that has to be this project, and not another one that the text mentions. */
const STORES: { name: string; find: RegExp; for: ProjectKind[] }[] = [
  { name: 'Google Play', find: /https:\/\/play\.google\.com\/store\/apps\/details\?id=([\w.]+)/g, for: ['phone'] },
  { name: 'F-Droid', find: /https:\/\/(?:www\.)?f-droid\.org\/(?:\w+\/)?packages\/([\w.]+)/g, for: ['phone'] },
  { name: 'App Store', find: /https:\/\/apps\.apple\.com\/(?:\w\w\/)?app\/([\w-]+)\/id\d+/g, for: ['phone'] },
  { name: 'Microsoft Store', find: /https:\/\/apps\.microsoft\.com\/(?:store\/)?detail\/([\w-]+)/g, for: ['desktop'] },
  { name: 'Flathub', find: /https:\/\/flathub\.org\/(?:\w\w\/)?apps\/(?:details\/)?([\w.-]+)/g, for: ['desktop'] },
  { name: 'Snap Store', find: /https:\/\/snapcraft\.io\/([\w-]+)/g, for: ['desktop'] },
  { name: 'itch.io', find: /https:\/\/[\w-]+\.itch\.io\/([\w-]+)/g, for: ['game'] },
  { name: 'npm', find: /https:\/\/(?:www\.)?npmjs\.com\/package\/((?:@[\w.-]+\/)?[\w.-]+)/g, for: ['library'] },
  { name: 'crates.io', find: /https:\/\/crates\.io\/crates\/([\w-]+)/g, for: ['library'] },
  { name: 'PyPI', find: /https:\/\/pypi\.org\/project\/([\w.-]+)/g, for: ['library'] },
]

function domainsOf(manifest: any): string[] {
  const one = (item: any): unknown[] => [item?.domain, ...Array.isArray(item?.aliases) ? item.aliases : []]
  const all = [...one(manifest), ...(Array.isArray(manifest?.domains) ? manifest.domains : []).flatMap((item: any) => typeof item === 'string' ? [item]
    // A name that only sends to another one is not where the project is.
    : item?.skip || /^\s*redir\b/.test(String(item?.extra ?? '')) && !item?.proxy ? [] : one(item))]
  return all.filter(isHost).map(host => host.toLowerCase())
}

export function cluesOf(root: string): Clues {
  const folders = new Map<string, string[]>(), kinds = new Set<ProjectKind>(), links = new Map<string, boolean>(), names = new Set<string>([basename(root)])
  const clues: Clues = { kinds: [], apps: [], updates: [], domains: [], links: [], stores: [], names: [], git: false }
  let level = ['']
  for (let depth = 0; depth <= DEPTH && level.length; depth++) {
    const next: string[] = []
    for (const path of level) {
      if (folders.size >= FOLDERS) break
      let items: Dirent[]
      try { items = readdirSync(join(root, path), { withFileTypes: true }) } catch { continue }
      if (items.some(item => item.name === '.git')) { if (path) continue; clues.git = true }
      folders.set(path, items.filter(item => item.isFile()).map(item => item.name))
      next.push(...items.filter(item => item.isDirectory() && !item.name.startsWith('.') && !SKIP.has(item.name)).map(item => join(path, item.name)))
    }
    level = next
  }
  let real = root
  try { real = realpathSync(root) } catch { /* It is told by the empty list. */ }
  const kept = new Map<string, string | undefined>()
  function text(folder: string, name: string): string | undefined {
    const file = join(root, folder, name)
    if (!kept.has(file)) kept.set(file, (() => {
      try { const { size } = lstatSync(file); return lstatSync(file).isFile() && size <= SMALL && realpathSync(file).startsWith(real + sep) ? readFileSync(file, 'utf8') : undefined } catch { return undefined }
    })())
    return kept.get(file)
  }
  const near = (depth: number) => [...folders].filter(([path]) => !path || path.split(sep).length <= depth)

  // ---------- apps of Android ----------
  const gradle = (folder: string) => (text(folder, 'build.gradle.kts') ?? text(folder, 'build.gradle') ?? '').replace(/^\s*\/\/.*$/gm, '')
  const above = (folder: string) => dirname(folder) === '.' ? '' : dirname(folder)
  /** A value of Gradle: written there, as the usual one of an option, or by the name of a constant or of a property. */
  function valueIn(folder: string, name: string): string | undefined {
    const line = new RegExp('^.*\\b' + name + '(?:\\s*=\\s*|\\s+)(.+)$', 'm').exec(gradle(folder))?.[1] ?? ''
    const quoted = /^["']([^"'\n]+)["']/.exec(line)?.[1] ?? /\?:\s*["']([^"'\n]+)["']/.exec(line)?.[1], word = /^(?:[\w]+\.)*(\w+)\s*$/.exec(line)?.[1]
    if (quoted) return quoted.includes('$') ? undefined : quoted
    if (!word) return
    for (let at = folder; ; at = above(at)) {
      const said = new RegExp('\\b' + word + '\\s*=\\s*["\']([^"\'\\n]+)["\']').exec(gradle(at))?.[1] ?? new RegExp('^' + word + '\\s*=\\s*(\\S+)', 'm').exec(text(at, 'gradle.properties') ?? '')?.[1]
      if (said || !at) return said
    }
  }
  const tauri = [...folders].filter(([path, files]) => files.includes('tauri.conf.json') && !path.includes(sep + 'gen' + sep)).map(([path]) => ({ path, data: json(text(path, 'tauri.conf.json')) })).filter(item => item.data)
  const cargo = (folder: string) => /^\[package\]([^[]*)/m.exec(text(folder, 'Cargo.toml') ?? '')?.[1] ?? ''
  const tauriVersion = ({ path, data }: typeof tauri[number]) => {
    const said = String(data.version ?? data.package?.version ?? '')
    return number(said) ?? (said.endsWith('.json') ? number(json(text(join(path, dirname(said)), basename(said)))?.version) : undefined) ?? number(/^version\s*=\s*"([^"]+)"/m.exec(cargo(path))?.[1])
  }
  // The manifests of one module are one app, with a part for each device it is made for.
  const modules = new Map<string, string[]>()
  for (const [path, files] of folders) if (files.includes('AndroidManifest.xml') && !/[\\/]src[\\/](debug|test\w*|androidTest\w*)$/.test(sep + path)) {
    const module = basename(above(path)) === 'src' ? above(above(path)) : path
    modules.set(module, [...modules.get(module) ?? [], (text(path, 'AndroidManifest.xml') ?? '').replace(/<!--[\s\S]*?-->/g, '')])
  }
  for (const [module, parts] of modules) {
    const manifest = parts.join('\n'), script = gradle(module)
    // Without a screen to open it is a part of another app.
    if (!/android\.intent\.category\.(LEANBACK_)?LAUNCHER/.test(manifest) && !/com\.android\.application|applicationId/.test(script)) continue
    const meta = (end: string) => [...manifest.matchAll(/<meta-data\b[^>]*>/g)].filter(([tag]) => new RegExp('android:name\\s*=\\s*"[\\w.]+\\.' + end + '"').test(tag)).map(([tag]) => /android:value\s*=\s*"([^"]+)"/.exec(tag)?.[1]).find(Boolean)
    const filled = (value: string | undefined) => { const name = /^\$\{(\w+)\}$/.exec(value ?? '')?.[1]; return name ? new RegExp(name + '["\'\\]\\s]*(?:=|:|,|to)\\s*["\']([\\w.-]+)["\']').exec(script)?.[1] : value }
    const touch = /android\.intent\.category\.LAUNCHER/.test(manifest), id = valueIn(module, 'applicationId') ?? /<manifest\b[^>]*\bpackage\s*=\s*"([\w.]+)"/.exec(manifest)?.[1]
    const inside = tauri.find(item => module.startsWith(item.path)), version = inside ? tauriVersion(inside) : number(valueIn(module, 'versionName') ?? /android:versionName\s*=\s*"([^"]+)"/.exec(manifest)?.[1]), hub = filled(meta('APP_ID')), base = filled(meta('BASE_URL'))
    const app = { ...(id ? { id } : {}), ...(version ? { version } : {}), ...(hub && /^[\w.-]{1,80}$/.test(hub) ? { hub } : {}), ...(base?.startsWith('https://') ? { base } : {}) }
    const watch = (part: string) => [...part.matchAll(/<uses-feature\b[^>]*>/g)].some(([tag]) => tag.includes('android.hardware.type.watch') && !/required\s*=\s*"false"/.test(tag))
    // A watch part beside a phone part: the same app, in both.
    const uses: App['for'][] = parts.some(watch) ? parts.some(part => !watch(part) && /android\.intent\.category\.LAUNCHER/.test(part)) ? ['phone', 'watch'] : ['watch'] : [...(/LEANBACK_LAUNCHER/.test(manifest) ? ['tv' as const] : []), ...(touch || !/LEANBACK_LAUNCHER/.test(manifest) ? ['phone' as const] : [])]
    for (const use of uses) { clues.apps.push({ for: use, ...app }); kinds.add(use) }
    if (id) names.add(id)
    if (/android:appCategory\s*=\s*"game"|android:isGame\s*=\s*"true"/.test(manifest)) kinds.add('game')
  }

  // ---------- computers, engines and libraries ----------
  for (const item of tauri) {
    kinds.add('desktop')
    clues.desktop ??= tauriVersion(item)
    if (typeof item.data.identifier === 'string') names.add(item.data.identifier)
    for (const address of item.data.plugins?.updater?.endpoints ?? []) if (/^https:\/\/[^\s{}]+$/.test(String(address))) clues.updates.push(String(address))
  }
  const manifests = near(1).flatMap(([path, files]) => files.includes('package.json') ? [{ path, data: json(text(path, 'package.json')) }] : []).filter(item => item.data && typeof item.data === 'object')
  const uses = (list: string[]) => manifests.some(({ data }) => list.some(name => data.dependencies?.[name] || data.devDependencies?.[name]))
  if (uses(['electron'])) { kinds.add('desktop'); clues.desktop ??= number(manifests[0]?.data.version) }
  if (near(1).some(([, files]) => files.includes('project.godot')) || folders.has('ProjectSettings') || uses(['phaser', '@babylonjs/core', 'babylonjs', 'pixi.js', 'kaplay', 'excalibur'])) kinds.add('game')
  const own = manifests.find(item => !item.path)?.data
  for (const name of [own?.name, /^name\s*=\s*"([^"]+)"/m.exec(cargo(''))?.[1], /^name\s*=\s*"([^"]+)"/m.exec(text('', 'pyproject.toml') ?? '')?.[1]]) if (typeof name === 'string') names.add(name)
  clues.version = number(own?.version) ?? number(/^version\s*=\s*"([^"]+)"/m.exec(cargo(''))?.[1]) ?? number(/^version\s*=\s*"([^"]+)"/m.exec(text('', 'pyproject.toml') ?? '')?.[1]) ?? number(/^version:\s*['"]?([^\s'"+]+)/m.exec(text('', 'pubspec.yaml') ?? '')?.[1])
  const files = folders.get('') ?? []

  // ---------- where it says it is ----------
  const mention = (address: string | undefined, strong: boolean) => { try { const host = new URL(address ?? '').hostname.toLowerCase(); if (isHost(host) && links.size < 80) links.set(host, strong || links.get(host) === true) } catch { /* Not an address. */ } }
  const declared = new Set<string>()
  for (const [path, list] of near(2)) {
    if (list.includes('vps-deploy.json')) for (const host of domainsOf(json(text(path, 'vps-deploy.json')))) declared.add(host)
    // A copy of a project brings the name of the first one with it: this one has to be proved, like any other mention.
    if (list.includes('CNAME') && ['', 'public', 'static', 'docs', 'src'].includes(path)) { mention('https://' + text(path, 'CNAME')?.trim(), true) }
    for (const name of list.filter(item => /^(docker-)?compose(\.[\w-]+)?\.ya?ml$/.test(item) && !/\b(dev|local|test)\b/.test(item))) for (const [, rule] of (text(path, name) ?? '').matchAll(/traefik\.http\.routers\.[\w-]+\.rule\s*[=:]\s*(.+)/g)) for (const [, host] of rule.matchAll(/Host\([`'"]([a-z0-9.-]+)[`'"]\)/gi)) if (isHost(host)) declared.add(host.toLowerCase())
  }
  clues.domains = [...declared].slice(0, 20)
  mention(own?.homepage, true)
  for (const [path, list] of near(2)) for (const name of ['index.html', 'app.html'].filter(item => list.includes(item))) for (const [tag] of (text(path, name) ?? '').matchAll(/<(?:link|meta)\b[^>]*>/g)) if (/rel=["']canonical["']|property=["']og:url["']/.test(tag)) mention(/(?:href|content)=["'](https?:\/\/[^"']+)["']/.exec(tag)?.[1], true)
  for (const [path, list] of near(2)) if (/^(public|static|src)?$/.test(path.split(sep).at(-1)!)) {
    if (list.includes('robots.txt')) mention(/^\s*sitemap:\s*(https?:\/\/\S+)/im.exec(text(path, 'robots.txt') ?? '')?.[1], true)
    if (list.includes('sitemap.xml')) mention(/<loc>\s*(https?:\/\/[^<\s]+)/.exec(text(path, 'sitemap.xml') ?? '')?.[1], true)
  }
  const presentation = files.filter(name => /^(readme|agents|claude)(\.[\w-]+)?\.(md|txt|rst)$|^readme$/i.test(name)).slice(0, 8).map(name => text('', name) ?? '').join('\n')
  for (const [address] of presentation.matchAll(/https?:\/\/[a-z0-9.-]+/gi)) mention(address, false)
  clues.links = [...links].map(([host, strong]) => ({ host, strong }))
  const mine = new Set([...names].map(plain))
  for (const store of STORES) for (const [url, id] of presentation.matchAll(store.find)) if (mine.has(plain(id!)) && !clues.stores.some(item => item.url === url)) { clues.stores.push({ name: store.name, url, for: store.for }); for (const kind of store.for) kinds.add(kind) }

  // A page inside an app is not a site, unless it is published as one.
  const app = kinds.has('phone') || kinds.has('watch') || kinds.has('tv') || kinds.has('desktop'), served = files.some(name => /^(Dockerfile|(docker-)?compose(\.[\w-]+)?\.ya?ml)$/.test(name))
  if (clues.domains.length || (!app && (uses(WEB) || served || files.includes('index.html')))) kinds.add('web')
  const library = own && !own.private && (own.exports || own.main || own.module || own.types) || /^\[lib\]/m.test(text('', 'Cargo.toml') ?? '')
  if (library && !app && !kinds.has('web')) kinds.add('library')
  clues.kinds = [...kinds]
  clues.names = [...names]
  return clues
}
