import { agentEnv, claudeSdk } from './agents.ts'
import { codexSkills } from './codex.ts'
import type { Data } from './common.ts'
import type { SlashCommand } from '../shared/slash.ts'

/** What each program offers when it cannot be asked. The ones of Antigravity come from a conversation, and asking would create an empty one. */
export const KNOWN: Record<string, SlashCommand[]> = {
  claude: ['code-review', 'ultrareview', 'security-review', 'big-bets', 'simplify', 'verify', 'deep-research', 'goal', 'loop', 'schedule', 'batch', 'compact', 'recap', 'init', 'mcp'].map(name => ({ name })),
  antigravity: ['goal', 'grill-me', 'teamwork', 'swarm', 'boost', 'run-workflow', 'browser', 'schedule', 'learn', 'compact', 'plan', 'usage', 'skills'].map(name => ({ name })),
  codex: ['review', 'compact'].map(name => ({ name })),
}
const text = (value: unknown, max: number) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined

export function commandsFrom(rows: unknown): SlashCommand[] {
  if (!Array.isArray(rows)) return []
  // Claude Code marks the ones it brings; the rest is of the person, of the project or of a plugin.
  const marked = rows.some(row => row?.builtin === true)
  return (rows as Data[]).flatMap(row => {
    const name = text(row?.name, 80)?.replace(/^\//, '')
    if (!name) return []
    const description = text(row.menuDescription, 300) ?? text(row.description, 300), hint = text(row.argumentHint ?? row.input?.hint, 160)
    const aliases = Array.isArray(row.aliases) ? row.aliases.filter((item: unknown) => typeof item === 'string') : []
    return [{ name, ...(description ? { description } : {}), ...(hint ? { hint } : {}), ...(aliases.length ? { aliases } : {}), ...(row.own || (marked && row.builtin !== true) ? { own: true } : {}) }]
  })
}

async function ofClaude(cwd: string, apiKey?: string): Promise<SlashCommand[]> {
  const sdk = await claudeSdk()
  let end = () => {}
  const waiting = new Promise<void>(done => { end = done })
  async function* nothing() { await waiting }
  // No message is sent, so no model answers and no conversation is written.
  const query = sdk.query({ prompt: nothing(), options: {
    cwd, persistSession: false, settings: { disableAllHooks: true }, settingSources: ['user', 'project', 'local'],
    env: { ...agentEnv(), ...(apiKey ? { ANTHROPIC_API_KEY: apiKey } : {}), OTG_PROVIDER_MANAGED: '1' },
  } })
  let timer: NodeJS.Timeout | undefined
  try { return commandsFrom(await Promise.race([query.supportedCommands(), new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('demorou')), 12_000) })])) }
  finally { clearTimeout(timer); end(); query.close() }
}

const TTL = 300_000
/** The commands of each agent in each folder, because a project has its own ones. */
export function createSlash() {
  const kept = new Map<string, { at: number; items: SlashCommand[] }>(), asking = new Map<string, Promise<SlashCommand[]>>()
  const learn = (agent: string, cwd: string, rows: unknown) => { const items = commandsFrom(rows); if (items.length) kept.set(agent + ':' + cwd, { at: Date.now(), items }) }
  return {
    /** Told by a program that is open for another reason. */
    learn,
    async of(agent: string, cwd: string, apiKey?: string): Promise<{ known: boolean; items: SlashCommand[] }> {
      const key = agent + ':' + cwd, found = kept.get(key)
      if (found && (agent === 'antigravity' || Date.now() - found.at < TTL)) return { known: true, items: found.items }
      if (agent === 'antigravity') return { known: false, items: KNOWN[agent]! }
      let going = asking.get(key)
      if (!going) {
        going = (agent === 'claude' ? ofClaude(cwd, apiKey) : codexSkills(cwd, agentEnv()).then(items => [...KNOWN.codex!, ...items])).finally(() => asking.delete(key))
        asking.set(key, going)
      }
      try {
        const items = await going
        if (!items.length) throw new Error('vazio')
        kept.set(key, { at: Date.now(), items })
        return { known: true, items }
      } catch { return found ? { known: true, items: found.items } : { known: false, items: KNOWN[agent] ?? [] } }
    },
  }
}
