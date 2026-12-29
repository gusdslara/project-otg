import { agentEnv, claudeSdk } from './agents.ts'
import { HttpError, type Data } from './common.ts'
import type { ContextPart, SessionContext } from '../shared/usage.ts'

/** What Claude Code keeps free to write the summary. Its setting is a window, and it compacts this much before the end of it. */
export const RESERVE = 33_000
/** The smallest window that Claude Code accepts is 100 thousand. */
export const COMPACT_MIN = 100_000 - RESERVE
/** "off", or the tokens at which the conversation is compacted by itself. Null is what the agent does without a choice. */
export type CompactAt = number | 'off' | null
export const compactOf = (value: unknown): CompactAt => value === 'off' ? 'off' : Number(value) > 0 ? Number(value) : null
export const compactSettings = (at: CompactAt | undefined): Data => at === 'off' ? { autoCompactEnabled: false } : at ? { autoCompactEnabled: true, autoCompactWindow: at + RESERVE } : {}

const PARTS: Record<string, ContextPart['id']> = { messages: 'messages', system_prompt: 'system', system_tools: 'system', mcp_tools: 'mcp', mcp_instructions: 'mcp', memory_files: 'memory', skills: 'skills', custom_agents: 'skills' }
const ORDER: ContextPart['id'][] = ['messages', 'system', 'mcp', 'memory', 'skills']
type Item = { name: string; tokens: number }
const biggest = (items: Item[]) => items.filter(item => item.tokens > 0).sort((a, b) => b.tokens - a.tokens).slice(0, 12)

/** What Claude Code answers about its context, in the words of the OTG. */
export function contextOf(raw: Data): Pick<SessionContext, 'total' | 'window' | 'parts' | 'later' | 'auto' | 'compactedAt'> {
  const sums = new Map<ContextPart['id'], number>()
  let later = 0
  for (const row of raw.categories as Data[] ?? []) {
    if (row.kind === 'deferred') later += Number(row.tokens)
    else if (row.kind === 'used') { const id = PARTS[row.id] ?? 'system'; sums.set(id, (sums.get(id) ?? 0) + Number(row.tokens)) }
  }
  const servers = new Map<string, number>()
  for (const tool of raw.mcpTools as Data[] ?? []) if (tool.isLoaded !== false) servers.set(tool.serverName, (servers.get(tool.serverName) ?? 0) + Number(tool.tokens))
  const said: Data = raw.messageBreakdown ?? {}
  const items: Partial<Record<ContextPart['id'], Item[]>> = {
    // What it calls attachments repeats the instructions and the tools, which are counted apart.
    messages: [['user', said.userMessageTokens], ['assistant', said.assistantMessageTokens], ['calls', said.toolCallTokens], ['results', said.toolResultTokens]].map(([name, tokens]) => ({ name: String(name), tokens: Number(tokens) || 0 })),
    mcp: [...servers].map(([name, tokens]) => ({ name, tokens })),
    memory: (raw.memoryFiles as Data[] ?? []).map(file => ({ name: String(file.path), tokens: Number(file.tokens) })),
    skills: (raw.skills?.skillFrontmatter as Data[] ?? []).map(skill => ({ name: String(skill.name), tokens: Number(skill.tokens) })),
  }
  return {
    total: Number(raw.totalTokens) || 0, window: Number(raw.rawMaxTokens ?? raw.maxTokens) || 0,
    parts: ORDER.flatMap(id => sums.get(id) ? [{ id, tokens: sums.get(id)!, ...(items[id] ? { items: biggest(items[id]) } : {}) }] : []),
    ...(later ? { later } : {}), auto: raw.isAutoCompactEnabled ? Number(raw.autoCompactThreshold) || null : 'off',
    ...(Date.parse(raw.lastCompactedAt) ? { compactedAt: Date.parse(raw.lastCompactedAt) } : {}),
  }
}

/** Asks about a conversation that rests. No model answers, and it is opened as a copy that is not kept: opening it for real writes a line in it. */
export async function readContext(cwd: string, session: string, { model, env, apiKey, mode }: { model?: string; env?: NodeJS.ProcessEnv; apiKey?: string; mode?: string }): Promise<Data> {
  const sdk = await claudeSdk()
  let end = () => {}
  const waiting = new Promise<void>(done => { end = done })
  async function* nothing() { await waiting }
  const query = sdk.query({ prompt: nothing(), options: {
    cwd, resume: session, forkSession: true, persistSession: false, ...(model ? { model } : {}), settings: { disableAllHooks: true },
    settingSources: ['user', 'project', 'local'], permissionMode: mode === 'plan' ? 'plan' : 'default', env: { ...(env ?? agentEnv()), ...(apiKey ? { ANTHROPIC_API_KEY: apiKey } : {}), OTG_PROVIDER_MANAGED: '1' },
  } })
  let timer: NodeJS.Timeout | undefined
  try { return await Promise.race([query.getContextUsage(), new Promise<never>((_, no) => { timer = setTimeout(() => no(new HttpError(504, 'O Claude Code demorou demais para contar o contexto.')), 20_000) })]) }
  finally { clearTimeout(timer); end(); query.close() }
}
