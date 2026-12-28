import { createHash } from 'node:crypto'
import { chmodSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Dependency, Severity } from '../../shared/contract.ts'
import { OpError, run, which } from '../system/exec.ts'
import { web } from '../tools/latest.ts'
import type { Ecosystem, Package } from './packages.ts'

/**
 * What the machine uses to know about failures of security. It is only downloaded when somebody asks for the first check, and only runs
 * with the sum written here, the one that Google published with this version. The tests change the sums and the kind.
 */
export const scanner = {
  version: '2.8.1', kind: process.platform + '-' + process.arch,
  sums: {
    'linux-x64': '57f5f728d1d2e5fe74c38e9e900d3ce707316b206360cfc3a798eb997d183b1f', 'linux-arm64': '883a9bd165b837e92a745ec87d7a307d663420009f553d1a78415a399a7d63fc',
    'darwin-x64': 'a4c9f489224ef5e0696fb7bb4d85bacdf24b668107af0c072f91298d68662c45', 'darwin-arm64': '93c32a5854767fe0d99a5065ee082d9d9f62a20499b3dae2d0d7d21e62d84fe5',
  } as Record<string, string>,
}
const FILES: Record<string, string> = { 'linux-x64': 'linux_amd64', 'linux-arm64': 'linux_arm64', 'darwin-x64': 'darwin_amd64', 'darwin-arm64': 'darwin_arm64' }
export const canScan = () => Boolean(scanner.sums[scanner.kind] && FILES[scanner.kind])

const DOWNLOAD_MS = 10 * 60_000, SCAN_MS = 5 * 60_000, DAY = 86_400_000, TOGETHER = 6, ASKED = 400
const sumOf = (file: string) => new Promise<string>((done, fail) => { const hash = createHash('sha256'); createReadStream(file).on('data', part => hash.update(part)).on('error', fail).on('end', () => done(hash.digest('hex'))) })

let checked: string | undefined
/** The program, downloaded if it is not there yet. Its sum is checked at the first use of each start, and at each download before anything runs. */
async function program(): Promise<string> {
  const folder = join(homedir(), '.local/share/otg/bin'), file = join(folder, 'osv-scanner-' + scanner.version), sum = scanner.sums[scanner.kind]
  if (!canScan()) throw new OpError('Não há verificador de dependências para o processador desta máquina.')
  if (existsSync(file)) {
    if (checked === file + sum || await sumOf(file) === sum) { checked = file + sum; return file }
    rmSync(file, { force: true })
  }
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const part = file + '.' + process.pid + '.parte'
  try {
    const { code } = await run('curl', ['-fsSL', '--proto', '=https', '--retry', '2', '-o', part, 'https://github.com/google/osv-scanner/releases/download/v' + scanner.version + '/osv-scanner_' + FILES[scanner.kind]], { timeout: DOWNLOAD_MS })
    if (code !== 0) throw new OpError('Não consegui baixar o verificador de dependências. Confira a internet desta máquina.')
    if (await sumOf(part) !== sum) throw new OpError('O arquivo baixado não é o que foi publicado. Nada foi instalado.')
    chmodSync(part, 0o700)
    renameSync(part, file)
  } finally { rmSync(part, { force: true }) }
  for (const old of readdirSync(folder)) if (old.startsWith('osv-scanner-') && old !== 'osv-scanner-' + scanner.version) rmSync(join(folder, old), { force: true })
  checked = file + sum
  return file
}

const pieces = (version: string) => version.replace(/^v/, '').split('+')[0].split(/[.-]/)
/** Negative when "a" is older. A version with a word after the numbers, such as "2.0.0-rc.1", comes before the one without it. */
export function compare(a: string, b: string): number {
  const one = pieces(a), two = pieces(b)
  for (let i = 0; i < Math.max(one.length, two.length); i++) {
    const x = one[i], y = two[i]
    if (x === y) continue
    if (x === undefined) return /^\d/.test(y) ? -1 : 1
    if (y === undefined) return /^\d/.test(x) ? 1 : -1
    const p = /^\d+$/.test(x), q = /^\d+$/.test(y)
    if (p && q) { if (Number(x) !== Number(y)) return Number(x) - Number(y) } else if (p !== q) return p ? 1 : -1
    else return x.localeCompare(y, 'en', { numeric: true })
  }
  return 0
}
/** The size of the step from one version to another, or nothing when it is not a step forward. */
export function jumpOf(current: string, latest: string): Dependency['jump'] {
  if (compare(current, latest) >= 0) return
  const a = pieces(current), b = pieces(latest)
  return a[0] !== b[0] ? 'major' : (a[1] ?? '0') !== (b[1] ?? '0') ? 'minor' : 'patch'
}

type Issue = NonNullable<Dependency['issues']>[number]
const WORDS: Record<string, Severity> = { LOW: 'low', MODERATE: 'medium', MEDIUM: 'medium', HIGH: 'high', CRITICAL: 'critical' }
/** By the number of CVSS; without it, by the word of who told about it; without any, the middle. */
const severityOf = (score: string | undefined, word: unknown): Severity => { const value = Number(score); return value >= 9 ? 'critical' : value >= 7 ? 'high' : value >= 4 ? 'medium' : value > 0 ? 'low' : WORDS[String(word).toUpperCase()] ?? 'medium' }

/** The first version without the failure, in the same line of versions as the one in use. */
function fixOf(entry: any, name: string, current: string): string | undefined {
  for (const { package: about, ranges = [] } of entry.affected ?? []) if (String(about?.name).toLowerCase() === name.toLowerCase()) for (const { type, events = [] } of ranges) {
    if (type === 'GIT') continue
    let from: string | undefined
    for (const event of events) {
      if (event.introduced !== undefined) from = String(event.introduced)
      else if (event.fixed !== undefined && from !== undefined) { if (compare(current, from) >= 0 && compare(current, String(event.fixed)) < 0) return String(event.fixed); from = undefined }
    }
  }
}
/** What osv-scanner answered, by package: "name version". */
export function parseScan(text: string): Map<string, Issue[]> {
  const found = new Map<string, Issue[]>()
  for (const { packages = [] } of JSON.parse(text).results ?? []) for (const { package: about, groups = [], vulnerabilities = [] } of packages) {
    const key = about.ecosystem + ' ' + about.name + ' ' + about.version
    found.set(key, groups.map((group: any): Issue => {
      const ids: string[] = group.ids ?? [], entries = vulnerabilities.filter((item: any) => ids.includes(item.id)), id = ids.find(item => item.startsWith('GHSA-')) ?? ids[0], fixedIn = entries.map((item: any) => fixOf(item, about.name, about.version)).find(Boolean)
      return { id, severity: severityOf(group.max_severity, entries.map((item: any) => item.database_specific?.severity).find(Boolean)), ...(fixedIn ? { fixedIn } : {}), url: id.startsWith('GHSA-') ? 'https://github.com/advisories/' + id : 'https://osv.dev/vulnerability/' + encodeURIComponent(id) }
    }))
  }
  return found
}

/** Asks about these packages, and only these: the scanner gets a list made here and never sees the folder of the project. */
async function failures(packages: Package[]): Promise<Map<string, Issue[]>> {
  if (!packages.length) return new Map()
  const file = await program(), folder = mkdtempSync(join(tmpdir(), 'otg-dependencias-'))
  try {
    const list = join(folder, 'osv-scanner.json'), out = join(folder, 'resposta.json')
    writeFileSync(list, JSON.stringify({ results: [{ packages: packages.map(({ name, version, ecosystem }) => ({ package: { name, version, ecosystem } })) }] }), { mode: 0o600 })
    const args = ['scan', 'source', '--format', 'json', '--output-file', out, '--lockfile', 'osv-scanner:' + list], nice = which('nice')
    // 1 is "found something"; anything above it is that it could not look.
    const { code } = nice ? await run(nice, ['-n', '19', file, ...args], { timeout: SCAN_MS, cwd: folder }) : await run(file, args, { timeout: SCAN_MS, cwd: folder })
    if (code !== 0 && code !== 1) throw new OpError('O verificador de dependências não conseguiu consultar a base de falhas. Confira a internet desta máquina.')
    return parseScan(readFileSync(out, 'utf8'))
  } finally { rmSync(folder, { recursive: true, force: true }) }
}

const SYSTEMS: Partial<Record<Ecosystem, string>> = { npm: 'npm', Go: 'go', Maven: 'maven', 'crates.io': 'cargo', PyPI: 'pypi', RubyGems: 'rubygems', NuGet: 'nuget' }
type Newest = Record<string, { at: number; version: string | null }>
type Listed = { versionKey: { version: string }; isDefault?: boolean; isDeprecated?: boolean }
const EARLY = /[-.]?(?:alpha|beta|rc|cr|m|dev|pre|preview|snapshot|canary|next|nightly|eap|a|b)[-.]?\d*(?:[-.+]|$)/i
/** Maven has no mark for the ones that are still being tested, and nobody should be told to go to one of them. */
export function newestOf(versions: Listed[]): string | null {
  const plain = (item: Listed) => item.versionKey.version.replace(/^v/, ''), early = (version: string) => EARLY.test(version.replace(/^[\d.]+/, '')), chosen = versions.find(item => item.isDefault), said = chosen && plain(chosen)
  return said === undefined ? null : !early(said) ? said : versions.filter(item => !item.isDeprecated).map(plain).filter(version => !early(version)).sort(compare).at(-1) ?? null
}

/** The newest version of each package, asked once a day to deps.dev, which is told nothing but the name. */
export function createNewest(db: DatabaseSync, stop: AbortSignal) {
  let known: Newest = {}
  try { known = JSON.parse(String(db.prepare("SELECT data FROM project_facts WHERE project = '' AND what = 'newest'").get()?.data ?? '{}')) } catch { /* It is asked again. */ }
  return async (packages: Package[]): Promise<{ of(item: Package): string | undefined; failed: number }> => {
    const now = Date.now(), key = (item: Package) => item.ecosystem + ' ' + item.name, waiting = [...new Map(packages.filter(item => SYSTEMS[item.ecosystem] && !(now - (known[key(item)]?.at ?? -Infinity) < DAY)).map(item => [key(item), item])).values()].slice(0, ASKED)
    let failed = 0
    await Promise.all(Array.from({ length: TOGETHER }, async () => {
      for (let item = waiting.shift(); item; item = waiting.shift()) try {
        const answer = await web.fetch('https://api.deps.dev/v3/systems/' + SYSTEMS[item.ecosystem] + '/packages/' + encodeURIComponent(item.name), AbortSignal.any([stop, AbortSignal.timeout(15_000)]))
        if (!answer.ok && answer.status !== 404) throw new Error('HTTP ' + answer.status)
        const { versions = [] } = answer.ok ? await answer.json() as { versions?: Listed[] } : {}, version = newestOf(versions)
        known[key(item)] = { at: now, version: version && /^\d[\w.+-]*$/.test(version) ? version : null }
      } catch { failed++ }
    }))
    known = Object.fromEntries(Object.entries(known).filter(([, item]) => now - item.at < 7 * DAY))
    if (!stop.aborted) db.prepare("INSERT OR REPLACE INTO project_facts VALUES ('', 'newest', ?, ?)").run(JSON.stringify(known), now)
    return { of: item => known[key(item)]?.version ?? undefined, failed }
  }
}

export interface Report { items: Dependency[]; from: string[]; locked: boolean; /** How many packages were looked at, and how many were not asked about. */ total: number; withheld: number; /** Some newest versions are not known now. */ partial?: true }
const RANK: Severity[] = ['low', 'medium', 'high', 'critical'], JUMP = ['patch', 'minor', 'major']
export const worstOf = (issues: Issue[] | undefined): Severity | undefined => issues?.map(item => item.severity).sort((a, b) => RANK.indexOf(b) - RANK.indexOf(a))[0]

/** What the project asks for, with what is new, and everything it uses that has a known failure. The vulnerable ones come first. */
export async function checkDependencies({ packages, from, locked }: { packages: Package[]; from: string[]; locked: boolean }, newest: ReturnType<typeof createNewest>): Promise<Report> {
  const mine = packages.filter(item => item.open), found = await failures(mine), latest = await newest(mine.filter(item => item.direct))
  const items = packages.flatMap((item): Dependency[] => {
    const issues = item.open ? found.get(item.ecosystem + ' ' + item.name + ' ' + item.version) : undefined, next = item.open && item.direct ? latest.of(item) : undefined, jump = next && jumpOf(item.version, next)
    if (!item.direct && !issues?.length) return []
    return [{ name: item.name, ecosystem: item.ecosystem, current: item.version, ...(next && jump ? { latest: next, jump } : {}), ...(issues?.length ? { issues: issues.sort((a, b) => RANK.indexOf(b.severity) - RANK.indexOf(a.severity)) } : {}), ...(item.open ? {} : { withheld: true as const }) }]
  })
  const weight = (item: Dependency) => (item.issues ? 100 + 10 * RANK.indexOf(worstOf(item.issues)!) : 0) + JUMP.indexOf(item.jump ?? '') + 1
  return { items: items.sort((a, b) => weight(b) - weight(a) || a.name.localeCompare(b.name)), from, locked, total: packages.length, withheld: packages.length - mine.length, ...(latest.failed ? { partial: true as const } : {}) }
}
