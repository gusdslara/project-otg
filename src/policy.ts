import { resolve, sep } from 'node:path'
import type { Data } from './common.ts'
import { parseCommand } from './kanban/command.ts'
import { plainCommand } from './messages.ts'

/** What an agent working on a card may do without asking: "build" for the one who programs, "review" for the one who reviews. */
export type Policy = 'build' | 'review'

const BUILD = new Set(['npm', 'npx', 'bun', 'bunx', 'pnpm', 'yarn', 'node', 'deno', 'go', 'gofmt', 'cargo', 'rustc', 'python', 'python3', 'pytest', 'uv', 'pip', 'java', 'javac', 'mvn', './mvnw', 'gradle', './gradlew', 'make',
  'tsc', 'eslint', 'prettier', 'vitest', 'jest', 'playwright', 'mkdir', 'touch', 'true', 'echo', 'pwd'])
const READ = new Set(['ls', 'cat', 'head', 'tail', 'wc', 'pwd', 'file', 'stat', 'tree', 'grep', 'rg', 'diff', 'echo', 'true'])
const GIT_READ = new Set(['status', 'diff', 'log', 'show', 'grep', 'blame', 'rev-parse', 'ls-files', 'merge-base', 'cat-file'])
const GIT_BUILD = new Set([...GIT_READ, 'add', 'restore', 'mv', 'rm'])
// Publishing and options that make a harmless command write or run something else.
const NEVER = /^(publish|deploy|login|adduser|unpublish)$/
const RISKY = /^(--output(=|$)|-o$|--ext-diff|--textconv|--open-files-in-pager|-O|--pre(=|$)|--upload-pack|--exec-path)/

/** A path outside the folder of the card could be a key or another project. */
function inside(cwd: string, text: string): boolean {
  const value = text.startsWith('-') && text.includes('=') ? text.slice(text.indexOf('=') + 1) : text
  if (value.startsWith('~')) return false
  if (!value.startsWith('/') && !value.split('/').includes('..')) return true
  const path = resolve(cwd, value)
  return path === '/dev/null' || path === cwd || path.startsWith(cwd + sep)
}

export function commandAllowed(policy: Policy, command: unknown, cwd = '/'): boolean {
  try {
    // HEAD~1 is a revision, not a home folder.
    const text = typeof command === 'string' ? command.replace(/(?<=[\w^])~(?=\d|\s|$)/g, '^') : command
    return parseCommand(text).every(({ env, file, args }) => {
      if (Object.keys(env).some(name => /^(PATH|LD_|DYLD_|GIT_|SSH_|NODE_OPTIONS|BASH_ENV|ENV$)/.test(name))) return false
      if (args.some(arg => !inside(cwd, arg))) return false
      if (file === 'git') return (policy === 'build' ? GIT_BUILD : GIT_READ).has(args[0]) && !args.some(arg => RISKY.test(arg))
      if (READ.has(file)) return !args.some(arg => RISKY.test(arg))
      return policy === 'build' && BUILD.has(file) && !args.some(arg => NEVER.test(arg))
    })
  } catch { return false }
}

/** An answer the automation can give by itself, or undefined to leave the question to the owner. */
export function decide(policy: Policy, data: Data, mcp?: string, cwd = '/'): Data | undefined {
  if (data.kind !== 'permission') return policy === 'review' ? { cancelled: true } : undefined
  const options = (data.options ?? []) as Data[]
  const pick = (kind: string) => { const option = options.find(item => item.kind === kind); return option && { option: option.id } }
  const tool = String(data.tool ?? '')
  if (mcp && tool.startsWith('mcp__' + mcp + '__')) return pick('once')
  let input: Data = {}
  try { input = JSON.parse(data.detail) } catch { /* Shortened text. */ }
  // Claude and Codex send the command itself; Antigravity puts it in "rawInput", under a name of its own.
  const command = input.command ?? input.rawInput?.command ?? input.rawInput?.CommandLine
  // Antigravity names the server of the tool here. The tools of the card already limit themselves by role.
  if (mcp && tool === 'execute' && command === undefined && input.rawInput?.ServerName === mcp && typeof input.rawInput.ToolName === 'string') return pick('once')
  if (command !== undefined && ['Bash', 'execute', 'Comando'].includes(tool) && [input.cwd, input.rawInput?.Cwd].every(folder => folder == null || inside(cwd, String(folder)))
    && commandAllowed(policy, typeof command === 'string' ? plainCommand(command) : command, cwd)) return pick('once')
  // Codex asks before writing when its isolation did not allow it; inside the folder of the card that is the job.
  const changes = tool === 'Editar arquivos' && Array.isArray(input.changes) ? input.changes as Data[] : []
  if (policy === 'build' && changes.length && !input.grantRoot && changes.every(change => inside(cwd, String(change?.path ?? '~')) && (!change.kind?.move_path || inside(cwd, String(change.kind.move_path))))) return pick('once')
  const paths = [...Object.values(input.rawInput ?? {}), ...(input.locations ?? []).map((item: Data) => item?.path)].filter(value => typeof value === 'string')
  if (['read', 'search'].includes(tool) && paths.length && paths.every(path => inside(cwd, path))) return pick('once')
  // The reviewer never waits for a person: what it may not do is simply refused.
  if (policy !== 'review') return undefined
  const deny = pick('deny')
  return deny ? { ...deny, message: 'Esta review é somente leitura; o motor já rodou os testes. Continue sem este comando.' } : { cancelled: true }
}
