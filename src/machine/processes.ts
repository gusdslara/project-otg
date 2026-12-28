import { basename } from 'node:path'
import { mask } from '../kanban/text.ts'
import type { System } from './system.ts'

export type Process = {
  pid: number; parent: number; name: string; start: number
  /** Time of processor since it started, and since the reading before this one. */
  cpuMs: number; spentMs: number
  /** Only its own memory, without what it shares with others: adding them up does not count the same twice. */
  ram: number
  args: string[]; folder?: string; cgroup: string
}
/** Linux counts the time of a process in hundredths of a second in every architecture. */
const TICK_MS = 10
const KEEP_MS = 60_000

export function createProcesses(sys: System) {
  const kept = new Map<string, { args: string[]; folder?: string; cgroup: string; cpuMs: number; at: number }>()
  let page: number | undefined, first = true

  /** Without `count` it only looks: the time spent goes on being counted from the last reading that did count. */
  return async function read(count: boolean): Promise<Process[]> {
    const bytes: number = page ?? await sys.run('getconf', ['PAGESIZE'], { ms: 2000 }).then(({ out }) => Number(out.trim()) || 4096)
    page = bytes
    const now = sys.now(), found: Process[] = [], seen = new Set<string>()
    for (const name of sys.list('/proc')) {
      if (!/^\d+$/.test(name)) continue
      const stat = sys.read('/proc/' + name + '/stat')
      if (!stat) continue
      // The name is between parentheses and may have anything inside, spaces and parentheses included.
      const end = stat.lastIndexOf(')'), fields = stat.slice(end + 2).trim().split(' '), pid = Number(name), parent = Number(fields[1])
      // What belongs to the kernel has no memory of its own.
      if (pid === 2 || parent === 2 || fields[0] === 'Z') continue
      const start = Number(fields[19]), cpuMs = (Number(fields[11]) + Number(fields[12])) * TICK_MS, key = name + ':' + start
      let fixed = kept.get(key)
      if (!fixed || now - fixed.at > KEEP_MS) {
        fixed = { args: (sys.read('/proc/' + name + '/cmdline') ?? '').split('\0').filter(Boolean), folder: sys.link('/proc/' + name + '/cwd'), cgroup: groupOf(sys.read('/proc/' + name + '/cgroup')), cpuMs: fixed?.cpuMs ?? (first ? cpuMs : 0), at: now }
        kept.set(key, fixed)
      }
      const [, resident, shared] = (sys.read('/proc/' + name + '/statm') ?? '').split(' ').map(Number)
      found.push({ pid, parent, name: stat.slice(stat.indexOf('(') + 1, end), start, cpuMs, spentMs: Math.max(0, cpuMs - fixed.cpuMs), ram: Math.max(0, (resident || 0) - (shared || 0)) * bytes, args: fixed.args, folder: fixed.folder, cgroup: fixed.cgroup })
      if (count) fixed.cpuMs = cpuMs
      seen.add(key)
    }
    for (const key of kept.keys()) if (!seen.has(key)) kept.delete(key)
    if (count) first = false
    return found
  }
}

const RUNNER = /^(node(-MainThread)?|nodejs|bun|bunx|deno|python[\d.]*|ruby|php[\d.]*|perl|java|sh|bash|dash|zsh|npx|npm|uv)$/
const plain = (path: string) => basename(path).replace(/\.(m|c)?[jt]sx?$|\.py$|\.jar$/, '')
/** A path, a module or the name of a task: never a piece of code, an assignment or an address with a password. */
const NAME = /^(?=.*[A-Za-z])[\w@~./+:-]+$/, FILE = /\.([mc]?[jt]sx?|py|rb|php|pl|sh|jar)$/
/** Options known to stand alone. After any other, the next word may be its value, and a value may be a password. */
const ALONE = /^(-[uBOIsEvxylqeihnw]+|--(watch|inspect(-brk)?|expose-gc|hot|smol|bun|silent|quiet|verbose|yes|if-present|test|enable-source-maps|preserve-symlinks|(no|trace|experimental|allow)-[\w-]+)?)$/
/** Loaded before the program, and not the program. */
const LOADED = /^(-r|--require|--import|--loader|--experimental-loader)$/
/** What comes with these options is the code itself. */
const codeOf = (program: string) => /sh$/.test(program) ? /^-[a-z]*c$/ : /^python/.test(program) ? /^-[A-Za-z]*c/ : /^(ruby|perl)$/.test(program) ? /^-\w*e/i : /^php/.test(program) ? /^-[rBRE]/ : /^(-\w*[ep]|-c|--eval|--print|--call)(=|$)/

/** The script, the module or the task that a program such as "node" runs, when it is possible to tell it from the rest of the line. */
function scriptOf(program: string, args: string[]): string | undefined {
  const code = codeOf(program), given = (index: number) => NAME.test(args[index] ?? '') ? args[index] : undefined
  for (let index = 1; index < args.length; index++) {
    const arg = args[index], before = args[index - 1]
    if (arg === '-' || code.test(arg) || (program === 'deno' && arg === 'eval')) return
    if (arg === '-m' && /^(python|uv)/.test(program)) return given(index + 1)
    if (arg.startsWith('-') || ['run', 'x', 'exec'].includes(arg)) continue
    if (index > 1 && before.startsWith('-') && !before.includes('=') && !ALONE.test(before) && (LOADED.test(before) || !FILE.test(arg))) continue
    return given(index)
  }
}
function mainOf(args: string[]): string | undefined {
  const jar = args.indexOf('-jar')
  if (jar > 0) return NAME.test(args[jar + 1] ?? '') ? plain(args[jar + 1]) : undefined
  // The main class is the first word that is neither an option nor the value of one; all that follows is for the program.
  const main = args.find((arg, index) => index > 0 && !arg.startsWith('-') && !/^(-cp|-classpath|-p|--(?!enable-preview$)[^=]+)$/.test(args[index - 1]))
  return main && /^[\w$]+([./][\w$]+)+$/.test(main) ? main.split(/[./]/).at(-1) : undefined
}

const LONGEST = 60
/** What a person would call it: "vite" and not "node", "api" and not "java". Who does not see the measures of the machine reads it too, so nothing else of the command line goes in. */
export function titleOf({ name, args }: Pick<Process, 'name' | 'args'>): string {
  // Some programs write a phrase in the place of their command line.
  const words = args.length === 1 && /\s/.test(args[0]) ? args[0].startsWith('/') ? [name] : args[0].split(/\s+/) : args
  const program = (basename(words[0] ?? name).replace(/^-|:$/g, '') || name).split(/\s/)[0], main = !RUNNER.test(program) ? undefined : program === 'java' ? mainOf(words) : scriptOf(program, words), title = main && plain(main)
  const said = !title ? program.replace('-MainThread', '') : /^(index|main|server|cli|start|dev|app)$/.test(title) ? program + ' ' + title : title
  return mask(said).slice(0, LONGEST)
}

/** Version 2 has one line, "0::". Where the first version is still in use there is one for each resource, and a container may be only in some of them. */
export function groupOf(text: string | undefined): string {
  const lines = [...(text ?? '').matchAll(/^\d+:([^:\n]*):(.*)$/gm)].map(([, kinds, path]) => ({ kinds: kinds.split(','), path }))
  const of = (kind: string) => lines.find(({ kinds }) => kinds.includes(kind))?.path
  return lines.find(({ path }) => containerIn(path))?.path ?? of('') ?? of('name=systemd') ?? of('memory') ?? ''
}
export const containerIn = (cgroup: string) => /(?:docker-|libpod-|\/docker\/|cri-containerd-)([a-f0-9]{64})/.exec(cgroup)?.[1]

const AGENTS: Record<string, { id: string; name: string }> = { claude: { id: 'claude', name: 'Claude' }, codex: { id: 'codex', name: 'Codex' }, agy: { id: 'antigravity', name: 'Antigravity' }, antigravity: { id: 'antigravity', name: 'Antigravity' } }
export function agentOf({ name, args }: Pick<Process, 'name' | 'args'>) {
  const program = basename(args[0] ?? name), script = RUNNER.test(program) ? args[1] ?? '' : ''
  return AGENTS[program] ?? AGENTS[plain(script)] ?? (/claude-agent-sdk|claude-code\//.test(script) ? AGENTS.claude : undefined)
}

/** By the image, the service or the command, the id of the mark the console knows. */
const BRANDS: [RegExp, string][] = [
  [/postg(res|is)|pgvector|timescale/, 'postgresql'], [/caddy/, 'caddy'], [/nginx/, 'nginx'], [/apache2|httpd/, 'apache'], [/redis|valkey/, 'redis'], [/mariadb/, 'mariadb'], [/mysql/, 'mysql'], [/mongo/, 'mongodb'], [/rabbitmq/, 'rabbitmq'],
  [/grafana/, 'grafana'], [/prometheus/, 'prometheus'], [/quarkus/, 'quarkus'], [/\bnext(-server|js)?\b/, 'nextdotjs'], [/\bvite\b/, 'vite'], [/\bnuxt/, 'nuxt'], [/\bastro\b/, 'astro'], [/uvicorn|gunicorn|\bpython/, 'python'],
  [/cloudflared/, 'cloudflare'], [/\bbun\b/, 'bun'], [/\bdeno\b/, 'deno'], [/\bnode(js)?\b/, 'nodedotjs'], [/\bjava\b|openjdk|temurin/, 'openjdk'], [/\bphp/, 'php'], [/\bdocker(d)?\b|containerd/, 'docker'],
]
export const brandOf = (...texts: (string | undefined)[]) => { for (const text of texts) { const found = text && BRANDS.find(([pattern]) => pattern.test(text.toLowerCase())); if (found) return found[1] } }
