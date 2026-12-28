// Escreve o package-lock.json a partir do bun.lock: quem não tem Bun instala com "npm ci" exatamente as mesmas versões, com a
// soma de cada pacote conferida. O bun.lock continua sendo o único arquivo de versões do repositório.
//   node scripts/npm-lock.ts [pasta]
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

type Meta = { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string>; peerDependencies?: Record<string, string>; optionalPeers?: string[]; os?: string | string[]; cpu?: string | string[]; libc?: string | string[]; bin?: string | Record<string, string> }
type Row = Record<string, unknown>
type Tree = Record<string, [spec: string, registry: string, meta: Meta, sum: string]>

/** bun.lock aceita vírgula no fim da lista; nenhum nome, versão ou soma tem ",}" ou ",]" dentro. */
const relaxed = (text: string) => JSON.parse(text.replace(/,(\s*[}\]])/g, '$1'))
const list = (value?: string | string[]) => value === undefined || value === 'none' ? undefined : Array.isArray(value) ? value : [value]
/** "type-is/content-type" é content-type dentro de type-is; "@a/b" é um nome só. */
const names = (key: string) => key.match(/@[^/]+\/[^/]+|[^/]+/g)!
const place = (parts: string[]) => parts.map(name => 'node_modules/' + name).join('/')

export function npmLock(manifest: Row & { name?: string; version?: string }, bunLock: string): Row {
  const lock = relaxed(bunLock) as { workspaces: Record<string, Meta & { devDependencies?: Record<string, string> }>; packages: Tree }
  const root = lock.workspaces[''], { packages } = lock
  for (const group of ['dependencies', 'devDependencies', 'optionalDependencies'] as const) {
    if (JSON.stringify(Object.entries(manifest[group] ?? {}).sort()) !== JSON.stringify(Object.entries(root[group] ?? {}).sort())) throw new Error('O bun.lock não é deste package.json. Rode bun install.')
  }
  /** Where Node finds a package from inside another: the closest one. */
  const from = (parts: string[], name: string): string | undefined => { for (let depth = parts.length; depth >= 0; depth--) { const key = [...parts.slice(0, depth), name].join('/'); if (packages[key]) return key } }
  const reached = { always: new Set<string>(), prod: new Set<string>(), dev: new Set<string>() }
  function walk(key: string | undefined, seen: Set<string>, optional: boolean) {
    if (!key || seen.has(key)) return
    seen.add(key)
    const [, , meta] = packages[key], parts = names(key)
    for (const name of Object.keys({ ...meta.dependencies, ...meta.peerDependencies })) if (!meta.optionalPeers?.includes(name)) walk(from(parts, name), seen, optional)
    if (optional) for (const name of Object.keys(meta.optionalDependencies ?? {})) walk(from(parts, name), seen, optional)
  }
  for (const name of Object.keys(root.dependencies ?? {})) { walk(name, reached.always, false); walk(name, reached.prod, true) }
  for (const name of Object.keys(root.optionalDependencies ?? {})) walk(name, reached.prod, true)
  for (const name of Object.keys(root.devDependencies ?? {})) walk(name, reached.dev, true)

  const rows: Record<string, Row> = { '': { name: manifest.name, version: manifest.version, ...pick(manifest, ['dependencies', 'devDependencies', 'optionalDependencies', 'engines']) } }
  for (const [key, [spec, , meta, integrity]] of Object.entries(packages).sort(([a], [b]) => a < b ? -1 : 1)) {
    const at = spec.lastIndexOf('@'), name = spec.slice(0, at), version = spec.slice(at + 1)
    if (!/^\d/.test(version) || !/^sha512-/.test(integrity ?? '')) throw new Error('Só sei levar para o npm o que vem do registro, com soma: ' + spec)
    const optional = list(meta.optionalPeers)
    rows[place(names(key))] = {
      ...(names(key).at(-1) === name ? {} : { name }), version, resolved: `https://registry.npmjs.org/${name}/-/${name.split('/').at(-1)}-${version}.tgz`, integrity,
      ...(reached.always.has(key) ? {} : reached.prod.has(key) ? { optional: true } : { dev: true }),
      ...pick(meta, ['dependencies', 'optionalDependencies', 'peerDependencies']), ...(optional ? { peerDependenciesMeta: Object.fromEntries(optional.map(item => [item, { optional: true }])) } : {}),
      ...Object.fromEntries((['os', 'cpu', 'libc'] as const).flatMap(item => list(meta[item]) ? [[item, list(meta[item])]] : [])),
    }
  }
  return { name: manifest.name, version: manifest.version, lockfileVersion: 3, requires: true, packages: rows }
}
const pick = (from: object, keys: string[]): Row => Object.fromEntries(keys.flatMap(key => (from as Row)[key] ? [[key, (from as Row)[key]]] : []))

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const folder = resolve(process.argv[2] ?? '.'), read = (name: string) => readFileSync(join(folder, name), 'utf8')
  writeFileSync(join(folder, 'package-lock.json'), JSON.stringify(npmLock(JSON.parse(read('package.json')), read('bun.lock')), null, 2) + '\n')
}
