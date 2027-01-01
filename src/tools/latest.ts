import { arch } from 'node:os'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { newer } from './managers.ts'
import { SPECS, type Spec } from './catalog.ts'

export interface Line { cycle: string; latest: string; lts: boolean; ended: boolean }
interface Known { at: number; lines: Record<string, Line[]>; single: Record<string, string> }
const DAY = 86_400_000
/** What goes out to the internet; the tests change it. Only fixed addresses are asked, without anything about this machine. */
export const web = { fetch: (url: string, signal: AbortSignal, headers: Record<string, string> = {}): Promise<Response> => fetch(url, { signal, headers: { 'User-Agent': 'project-otg', ...headers } }) }

const NPM: Record<string, string> = { claude: '@anthropic-ai/claude-code', codex: '@openai/codex' }

/** The newest version of each tool, asked once a day to who publishes it. Without internet the rest of the screen goes on the same. */
export function createLatest(stateDir: string, told: () => void) {
  const file = join(stateDir, 'versoes.json'), stop = new AbortController()
  let known: Known = { at: 0, lines: {}, single: {} }, asking: Promise<void> | undefined, tried = 0
  try { const saved = JSON.parse(readFileSync(file, 'utf8')); if (typeof saved?.at === 'number' && saved.lines && saved.single) known = saved } catch { /* First time. */ }

  async function json(url: string): Promise<any> {
    const answer = await web.fetch(url, AbortSignal.any([stop.signal, AbortSignal.timeout(10_000)]))
    if (!answer.ok) throw new Error('HTTP ' + answer.status)
    return answer.json()
  }
  async function refresh() {
    const next: Known = { at: Date.now(), lines: { ...known.lines }, single: { ...known.single } }
    const results = await Promise.allSettled([
      ...SPECS.flatMap(({ id, runtime }) => runtime ? [(async () => {
        const rows = await json('https://endoflife.date/api/' + runtime.versions + '.json')
        next.lines[id] = (rows as any[]).filter(row => /^\d[\w.+-]*$/.test(String(row.latest))).slice(0, 12).map(row => ({
          cycle: String(row.cycle), latest: String(row.latest), lts: row.lts === true || (typeof row.lts === 'string' && Date.parse(row.lts) <= Date.now()), ended: row.eol === true || (typeof row.eol === 'string' && Date.parse(row.eol) < Date.now()),
        }))
      })()] : []),
      ...Object.entries(NPM).map(async ([id, name]) => { next.single[id] = String((await json('https://registry.npmjs.org/' + name + '/latest')).version) }),
      (async () => { next.single.github = String((await json('https://api.github.com/repos/cli/cli/releases/latest')).tag_name).replace(/^v/, '') })(),
      (async () => { next.single.gitlab = String((await json('https://gitlab.com/api/v4/projects/gitlab-org%2Fcli/releases?per_page=1'))[0].tag_name).replace(/^v/, '') })(),
    ])
    if (stop.signal.aborted || !results.some(result => result.status === 'fulfilled')) return
    known = next
    try { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(known), { mode: 0o600 }) } catch { /* It is asked again after a restart. */ }
    told()
  }
  /** Never makes anybody wait: what is known now is answered, and the rest is told when it comes. */
  function look(): Promise<void> {
    if (Date.now() - known.at < DAY || Date.now() - tried < DAY / 24) return asking ?? Promise.resolve()
    tried = Date.now()
    return asking ??= refresh().catch(() => {}).finally(() => { asking = undefined })
  }
  const linesOf = ({ id }: Spec) => known.lines[id] ?? []
  /** The line of versions a number belongs to: 24.4.0 is of 24, and 3.14.1 is of 3.14. */
  const lineFor = (spec: Spec, version: string) => linesOf(spec).find(line => version === line.cycle || version.startsWith(line.cycle + '.') || version.startsWith(line.cycle + '-'))
  return {
    look, close: () => stop.abort(), lineFor, single: (id: string): string | undefined => /^\d[\w.+-]*$/.test(known.single[id] ?? '') ? known.single[id] : undefined,
    /** The newest one that whoever starts now should have: with long support when that language has it. */
    best: (spec: Spec): string | undefined => {
      const alive = linesOf(spec).filter(line => !line.ended).sort((a, b) => newer(a.cycle, b.cycle))
      return (alive.find(line => line.lts) ?? alive[0])?.latest
    },
    /** The newest within the line that is in use. */
    within: (spec: Spec, version: string): string | undefined => lineFor(spec, version)?.latest,
  }
}
export type LatestVersions = ReturnType<typeof createLatest>

/** The identifiers of SDKMAN for this machine, such as "21.0.9-tem". */
export async function sdkmanVersions(): Promise<string[]> {
  const kind = arch() === 'arm64' ? 'linuxarm64' : 'linuxx64'
  const answer = await web.fetch('https://api.sdkman.io/2/candidates/java/' + kind + '/versions/all', AbortSignal.timeout(10_000))
  if (!answer.ok) throw new Error('HTTP ' + answer.status)
  return (await answer.text()).split(',').map(item => item.trim()).filter(item => /^\d[\w.+-]*$/.test(item))
}
