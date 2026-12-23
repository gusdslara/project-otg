import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { HttpError, type Data } from './common.ts'
import { claudeTool, finishTool, TodoTracker, type Todo, type Tool } from './messages.ts'

const exec = promisify(execFile)
const sdkName = '@anthropic-ai/claude-agent-sdk'
export const claudeSdk = () => import(sdkName).catch(() => {
  throw new HttpError(503, 'Instale o Claude Agent SDK no PC para iniciar ou retomar Claude Code pelo OTG.')
})

export type Project = { id: string; name: string; cwd: string }
export type Ask = (data: Data) => Promise<Data>
export type Event = (role: string, text: string, data?: Data) => void | number
export type Draft = (text: string | null) => void
export type Activity = (phase: 'thinking' | 'tool' | 'writing' | 'starting', label?: string) => void
// Approvals remembered for one OTG conversation. Each agent turn starts a new process, so the host keeps them.
export type Grants = { has: (key: string) => boolean; add: (key: string) => void; list: () => string[] }
export type Extra = {
  draft?: Draft
  fork?: boolean
  activity?: Activity
  grants?: Grants
  model?: string
  effort?: string
  onToolUse?: (toolUseId: string, sequence: number | undefined) => void
  onToolDone?: (toolUseId: string) => void
  /** Prompt blocks used instead of the plain text when the message has attachments. */
  content?: string | Data[]
  mode?: string
  onMode?: (mode: string) => void
  onToolUpdate?: (sequence: number, tool: Tool) => void
  todos?: (todos: Todo[]) => void
  usage?: (usage: Data) => void
  mcpServers?: Record<string, Data>
  env?: NodeJS.ProcessEnv
  disallowedTools?: string[]
  /** Leaves out the personal settings, hooks and MCP servers of the owner. */
  isolated?: boolean
}

export type AgentModelOption = { id: string; label: string }
export type AgentCapability = {
  id: 'claude' | 'antigravity' | 'codex'
  name: string
  available: boolean
  version: string | null
  models: AgentModelOption[]
  efforts: string[]
}

export type SubagentInfo = {
  id: string
  role: string
  status: 'running' | 'done'
  prompt?: string
  summary?: string
}

const ruleText = (rule: Data) => String(rule.toolName) + (rule.ruleContent ? '(' + rule.ruleContent + ')' : '')

/** The three approval scopes every agent offers, plus the refusal. */
export function claudeOptions(persistent = true) {
  return [
    { id: 'allow', kind: 'once', label: 'Permitir desta vez' },
    ...(persistent ? [
      { id: 'allow_session', kind: 'session', label: 'Permitir nesta conversa' },
      { id: 'allow_always', kind: 'always', label: 'Permitir sempre' },
    ] : []),
    { id: 'deny', kind: 'deny', label: 'Negar' },
  ]
}

/** Permission updates for a Claude approval that lasts longer than one call. */
export function claudeUpdates(name: string, args: Data, suggestions: unknown, option: string): Data[] {
  if (option !== 'allow_session' && option !== 'allow_always') return []
  const destination = option === 'allow_session' ? 'session' : 'localSettings'
  const offered = (Array.isArray(suggestions) ? suggestions : []).filter(item => item && typeof item === 'object'
    && ['addRules', 'setMode', 'addDirectories'].includes(item.type) && item.behavior !== 'deny')
  if (offered.length) return offered.map(item => ({ ...item, destination }))
  const command = typeof args.command === 'string' ? args.command : undefined
  return [{ type: 'addRules', behavior: 'allow', destination, rules: [{ toolName: name, ...(command ? { ruleContent: command } : {}) }] }]
}

function remember(grants: Grants | undefined, updates: Data[]) {
  for (const update of updates) {
    if (update.type === 'addRules') for (const rule of update.rules ?? []) grants?.add('rule:' + ruleText(rule))
    else if (update.type === 'setMode' && update.mode === 'acceptEdits') grants?.add('mode:acceptEdits')
    else if (update.type === 'addDirectories') for (const directory of update.directories ?? []) grants?.add('dir:' + directory)
  }
}

export function toolSummary(name: string, input: Data = {}): string {
  if (/^(invoke_subagent|subagent|agent|task)$/i.test(name)) {
    const role = input.Role ?? input.role ?? input.subagent_type ?? input.name
    const prompt = input.description ?? input.prompt ?? input.Prompt
    const roleText = typeof role === 'string' ? role.replace(/\s+/g, ' ').trim() : ''
    const promptText = typeof prompt === 'string' ? prompt.replace(/\s+/g, ' ').trim() : ''
    if (roleText && promptText) return `${name}: (${roleText}) ${promptText}`.slice(0, 220)
    if (roleText) return `${name}: ${roleText}`.slice(0, 220)
    if (promptText) return `${name}: ${promptText}`.slice(0, 220)
  }
  const detail = input.command ?? input.file_path ?? input.path ?? input.pattern ?? input.url ?? input.query ?? input.description ?? input.prompt
  const text = typeof detail === 'string' ? detail.replace(/\s+/g, ' ').trim() : ''
  return (name + (text ? ': ' + text : '')).slice(0, 220)
}

export function agentEnv(): NodeJS.ProcessEnv {
  // Supply provider login and ordinary CLI settings while removing OTG and interpreter credentials.
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (key.startsWith('OTG_') || key === 'CLAUDECODE') delete env[key]
  }
  const extraBins = [
    join(homedir(), '.local', 'bin'),
    join(homedir(), '.npm-global', 'bin'),
    join(homedir(), '.bun', 'bin'),
    ...(env.PREFIX ? [join(env.PREFIX, 'bin')] : []),
  ]
  const parts = (env.PATH ?? '').split(delimiter).filter(Boolean)
  for (const bin of extraBins) {
    if (!parts.includes(bin)) parts.push(bin)
  }
  env.PATH = parts.join(delimiter)
  return env
}

const AGENT_SPECS: Array<{
  id: AgentCapability['id']
  name: string
  binary: string
  models: AgentModelOption[]
  efforts: string[]
}> = [
  {
    id: 'claude',
    name: 'Claude Code',
    binary: 'claude',
    models: [
      { id: 'default', label: 'Padrão' },
      // Aliases follow the newest release of each family; the full IDs pin one version.
      { id: 'opus', label: 'Opus (mais recente)' },
      { id: 'sonnet', label: 'Sonnet (mais recente)' },
      { id: 'haiku', label: 'Haiku (mais recente)' },
      { id: 'claude-opus-5-6', label: 'Opus 5.6' },
      { id: 'claude-opus-5-5', label: 'Opus 5.5' },
      { id: 'claude-sonnet-5-6', label: 'Sonnet 5.6' },
      { id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
      { id: 'claude-fable-5-2', label: 'Fable 5.2' },
    ],
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  },
  {
    id: 'antigravity',
    name: 'Antigravity (AGY)',
    binary: 'agy',
    models: [
      { id: 'default', label: 'Padrão' },
      { id: 'neon', label: 'Neon (Pro)' },
      { id: 'carbon', label: 'Carbon' },
      { id: 'helium', label: 'Helium' },
      { id: 'hydrogen', label: 'Hydrogen (Rápido)' },
    ],
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'codex',
    name: 'Codex',
    binary: 'codex',
    models: [
      { id: 'default', label: 'Padrão' },
      { id: 'gpt-5.4', label: 'GPT-5.4' },
      { id: 'gpt-5.3-codex', label: 'GPT-5.3 Codex' },
      { id: 'o3', label: 'o3' },
    ],
    efforts: ['low', 'medium', 'high'],
  },
]

const AGENT_CACHE_TTL_MS = 60_000
const AGENT_PROBE_TIMEOUT_MS = 5_000
let agentCache: { at: number; pathKey: string; result: AgentCapability[] } | null = null
let agentProbe: { pathKey: string; promise: Promise<AgentCapability[]> } | null = null

async function probeCliVersion(binary: string, env: NodeJS.ProcessEnv): Promise<{ available: boolean; version: string | null }> {
  try {
    const { stdout, stderr } = await exec(binary, ['--version'], { env, timeout: AGENT_PROBE_TIMEOUT_MS, maxBuffer: 256 * 1024 })
    const raw = (stdout || stderr || '').trim()
    const firstLine = raw.split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? ''
    return { available: true, version: firstLine ? firstLine.slice(0, 120) : null }
  } catch {
    return { available: false, version: null }
  }
}

export function clearAgentCache() {
  agentCache = null
  agyModels = { at: 0, models: [] }
}

// What the installed agents report wins over the built-in lists, which only cover the first use.
let agyModels: { at: number; models: AgentModelOption[]; pending?: Promise<void> } = { at: 0, models: [] }

/** Lines are "id<TAB>Label (Effort)"; effort is a separate choice in OTG, so variants collapse into one model. */
export function parseAgyModels(output: string): AgentModelOption[] {
  const models = new Map<string, string>()
  for (const line of output.split(/\r?\n/)) {
    const match = /^([a-z0-9][a-z0-9._-]{2,79})\t(.+)$/i.exec(line.trim())
    if (!match) continue
    const variant = /^(.+)-(low|medium|high|xhigh|max)$/i.exec(match[1])
    const base = variant ? variant[1] : match[1]
    const label = variant ? match[2].replace(/\s*\([^)]*\)\s*$/, '') : match[2]
    if (!models.has(base)) models.set(base, label.trim().slice(0, 80))
  }
  return [...models].map(([id, label]) => ({ id, label }))
}

function refreshAgyModels(env: NodeJS.ProcessEnv) {
  if (agyModels.pending || Date.now() - agyModels.at < 3_600_000) return
  agyModels.pending = exec('agy', ['models'], { env, timeout: 20_000, maxBuffer: 256 * 1024 })
    .then(({ stdout }) => { agyModels = { at: Date.now(), models: parseAgyModels(stdout) } })
    .catch(() => { agyModels = { at: Date.now(), models: agyModels.models } })
}

function modelsFor(spec: (typeof AGENT_SPECS)[number]): AgentModelOption[] {
  if (spec.id === 'antigravity' && agyModels.models.length) return [spec.models[0], ...agyModels.models]
  return spec.models.map(model => ({ ...model }))
}

/** Detect locally installed agent CLIs (Claude Code, Antigravity, Codex) with a 60s cache. */
export async function detectAgents(force = false): Promise<AgentCapability[]> {
  const env = agentEnv()
  const pathKey = env.PATH ?? ''
  if (!force && agentCache && agentCache.pathKey === pathKey && Date.now() - agentCache.at < AGENT_CACHE_TTL_MS) {
    return agentCache.result.map(item => ({ ...item, models: modelsFor(AGENT_SPECS.find(spec => spec.id === item.id)!), efforts: [...item.efforts] }))
  }
  if (!force && agentProbe && agentProbe.pathKey === pathKey) {
    return agentProbe.promise
  }
  const promise = Promise.all(AGENT_SPECS.map(async spec => {
    const probe = await probeCliVersion(spec.binary, env)
    if (spec.id === 'antigravity' && probe.available) refreshAgyModels(env)
    return {
      id: spec.id,
      name: spec.name,
      available: probe.available,
      version: probe.version,
      models: modelsFor(spec),
      efforts: [...spec.efforts],
    }
  })).then(result => {
    agentCache = { at: Date.now(), pathKey, result }
    return result.map(item => ({ ...item, models: item.models.map(m => ({ ...m })), efforts: [...item.efforts] }))
  }).finally(() => {
    if (agentProbe?.promise === promise) agentProbe = null
  })
  agentProbe = { pathKey, promise }
  return promise
}

const SUBAGENT_TOOL_RE = /^(invoke_subagent|subagent|agent|task)(?:\s*[:\-–]\s*|\s+|(?=\()|$)(.*)$/i

function parseSubagentDetail(toolName: string, rawDetail: string): { role: string; prompt?: string; summary?: string } {
  const detail = rawDetail.replace(/\s+/g, ' ').trim()
  if (!detail) return { role: toolName }

  if (detail.startsWith('{') && detail.endsWith('}')) {
    try {
      const parsed = JSON.parse(detail) as Data
      const roleVal = parsed.Role ?? parsed.role ?? parsed.subagent_type ?? parsed.name
      const promptVal = parsed.Prompt ?? parsed.prompt ?? parsed.description
      const role = typeof roleVal === 'string' && roleVal.trim() ? roleVal.trim().slice(0, 80) : toolName
      const prompt = typeof promptVal === 'string' && promptVal.trim() ? promptVal.trim().slice(0, 300) : undefined
      return { role, ...(prompt ? { prompt } : {}), summary: (prompt ? `${role}: ${prompt}` : role).slice(0, 220) }
    } catch { /* fall through to text parsing */ }
  }

  const paren = /^\(([^)]{1,80})\)\s*(.*)$/.exec(detail)
  if (paren) {
    const role = paren[1].trim() || toolName
    const rest = paren[2].trim()
    return { role, ...(rest ? { prompt: rest.slice(0, 300) } : {}), summary: detail.slice(0, 220) }
  }

  const kv = /^role\s*[:=]\s*([^,;|]+?)(?:\s*[,;|]\s*prompt\s*[:=]\s*(.+))?$/i.exec(detail)
  if (kv) {
    const role = kv[1].trim().slice(0, 80) || toolName
    const rest = kv[2]?.trim()
    return { role, ...(rest ? { prompt: rest.slice(0, 300) } : {}), summary: detail.slice(0, 220) }
  }

  const split = /^([^:\-–]{2,60}?)\s*(?::|—|–|\s-\s)\s+(.+)$/.exec(detail)
  if (split) {
    const role = split[1].trim()
    const rest = split[2].trim()
    return { role, ...(rest ? { prompt: rest.slice(0, 300) } : {}), summary: detail.slice(0, 220) }
  }

  return { role: detail.slice(0, 80), prompt: detail.slice(0, 300), summary: detail.slice(0, 220) }
}

/** Extract subagent invocations from session messages/tool calls. */
export function extractSubagents(
  messages: Array<{ sequence?: number; role: string; text: string }>,
  isRunning: boolean,
): SubagentInfo[] {
  const result: SubagentInfo[] = []
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]
    if (msg.role !== 'tool') continue
    const trimmed = String(msg.text ?? '').trim()
    const match = SUBAGENT_TOOL_RE.exec(trimmed)
    if (!match) continue
    const toolName = match[1]
    const rawDetail = match[2] ?? ''
    const { role, prompt, summary } = parseSubagentDetail(toolName, rawDetail)
    let done = !isRunning
    if (!done) {
      for (let j = i + 1; j < messages.length; j++) {
        const next = messages[j]
        if (next.role !== 'tool' || !SUBAGENT_TOOL_RE.test(String(next.text ?? '').trim())) {
          done = true
          break
        }
      }
    }
    result.push({
      id: 'sub-' + (msg.sequence ?? i + 1),
      role,
      status: done ? 'done' : 'running',
      ...(prompt ? { prompt } : {}),
      ...(summary ? { summary } : {}),
    })
  }
  return result
}

export async function activeClaude(): Promise<Data[]> {
  // One global call is cheap (~1 s); per-project calls scaled linearly with the project list.
  const { stdout } = await exec('claude', ['agents', '--json'], { env: agentEnv(), timeout: 10_000, maxBuffer: 8 * 1024 * 1024 })
  const rows = JSON.parse(stdout)
  if (!Array.isArray(rows)) throw new Error('Inventário do Claude inválido.')
  return rows
}

export async function claudeMessages(cwd: string, session: string) {
  const sdk = await claudeSdk()
  const rows = await sdk.getSessionMessages(session, { dir: cwd })
  const messages: Data[] = [], open = new Map<string, Data>()
  for (const row of rows as Data[]) {
    const content = row.message?.content
    const at = new Date(row.timestamp ?? NaN).getTime() || undefined
    const text = typeof content === 'string' ? content
      : Array.isArray(content) ? content.filter(item => item.type === 'text').map(item => item.text).join('\n') : ''
    if (text) messages.push({ role: row.type as string, text, ...(at ? { at } : {}) })
    if (!Array.isArray(content)) continue
    for (const block of content) {
      if (row.type === 'assistant' && block.type === 'tool_use') {
        const title = toolSummary(String(block.name), block.input ?? {})
        const tool = claudeTool(block, title)
        const entry: Data = { role: 'tool', text: title, ...(at ? { at } : {}), tool: { ...tool, startedAt: at ?? 0 } }
        messages.push(entry)
        open.set(String(block.id), entry)
      } else if (block.type === 'tool_result') {
        const entry = open.get(String(block.tool_use_id))
        if (entry) entry.tool = { ...finishTool(entry.tool, block, row.tool_use_result), endedAt: at ?? 0 }
      }
    }
  }
  // Without a result the turn was cut, so nothing here is still running.
  for (const entry of messages) if (entry.tool?.state === 'running') entry.tool = { ...entry.tool, state: 'done' }
  return messages
}

export async function claudeTurn(
  cwd: string,
  input: string,
  resume: string | null,
  signal: AbortController,
  ask: Ask,
  event: Event,
  provider: (id: string) => void,
  apiKey?: string,
  extra: Extra = {},
) {
  const sdk = await claudeSdk()
  async function* messages() {
    yield { type: 'user', session_id: '', message: { role: 'user', content: extra.content ?? input }, parent_tool_use_id: null }
  }
  const granted = extra.grants?.list() ?? []
  const allowedTools = granted.filter(key => key.startsWith('rule:')).map(key => key.slice(5))
  const directories = granted.filter(key => key.startsWith('dir:')).map(key => key.slice(4))
  extra.activity?.('starting')
  const query = sdk.query({
    prompt: messages(),
    options: {
      cwd, resume: resume || undefined, forkSession: Boolean(resume && extra.fork), abortController: signal,
      includePartialMessages: Boolean(extra.draft || extra.activity),
      ...(extra.model ? { model: extra.model } : {}),
      ...(extra.effort ? { effort: extra.effort } : {}),
      ...(allowedTools.length ? { allowedTools } : {}),
      ...(directories.length ? { additionalDirectories: directories } : {}),
      ...(extra.mcpServers ? { mcpServers: extra.mcpServers } : {}),
      ...(extra.disallowedTools ? { disallowedTools: extra.disallowedTools } : {}),
      env: { ...(extra.env ?? agentEnv()), ...(apiKey ? { ANTHROPIC_API_KEY: apiKey } : {}), OTG_PROVIDER_MANAGED: '1' },
      permissionMode: extra.mode && extra.mode !== 'default' ? extra.mode : granted.includes('mode:acceptEdits') ? 'acceptEdits' : 'default', settingSources: extra.isolated ? ['project'] : ['user', 'project', 'local'],
      ...(extra.isolated ? { strictMcpConfig: true } : {}),
      canUseTool: async (name: string, args: Data, context: Data = {}) => {
        if (name === 'AskUserQuestion') {
          const result = await ask({ kind: 'question', title: 'Pergunta do Claude', questions: args.questions ?? [] })
          if (result.cancelled) return { behavior: 'deny', message: 'Pergunta cancelada.' }
          return { behavior: 'allow', updatedInput: { ...args, answers: result.answers } }
        }
        const decision = await ask({
          kind: 'permission', title: 'Claude quer usar ' + name,
          tool: name, summary: toolSummary(name, args), detail: JSON.stringify(args, null, 2),
          options: claudeOptions(context.suppressAlwaysAllowRule !== true),
        })
        if (!String(decision.option ?? '').startsWith('allow')) return { behavior: 'deny', message: decision.message ?? 'Permissão negada pelo usuário.' }
        const updatedPermissions = context.suppressAlwaysAllowRule === true ? [] : claudeUpdates(name, args, context.suggestions, decision.option)
        if (name === 'ExitPlanMode') extra.onMode?.('default')
        if (decision.option === 'allow_session') remember(extra.grants, updatedPermissions)
        return { behavior: 'allow', updatedInput: args, ...(updatedPermissions.length ? { updatedPermissions } : {}) }
      },
    },
  })
  let draft = ''
  let contextTokens = 0
  const tracker = new TodoTracker()
  const tools = new Map<string, { sequence: number; tool: Tool }>()
  try {
    for await (const message of query) {
      if (message.session_id) provider(message.session_id)
      if (message.type === 'stream_event') {
        const delta = message.event?.delta
        const block = message.event?.content_block
        if (message.parent_tool_use_id) continue
        if (message.event?.type === 'content_block_delta' && delta?.type === 'text_delta' && typeof delta.text === 'string') {
          draft += delta.text
          extra.draft?.(draft)
        } else if (message.event?.type === 'message_start') { draft = ''; extra.activity?.('thinking') }
        else if (message.event?.type === 'content_block_start' && block?.type === 'thinking') extra.activity?.('thinking')
        else if (message.event?.type === 'content_block_start' && block?.type === 'text') extra.activity?.('writing')
        else if (message.event?.type === 'content_block_start' && block?.type === 'tool_use') extra.activity?.('tool', String(block.name))
      }
      if (message.type === 'assistant' && !message.parent_tool_use_id) {
        draft = ''
        extra.draft?.(null)
        const used = message.message.usage
        if (used) {
          contextTokens = (used.input_tokens ?? 0) + (used.cache_read_input_tokens ?? 0) + (used.cache_creation_input_tokens ?? 0) + (used.output_tokens ?? 0)
          extra.usage?.({ contextTokens })
        }
        for (const block of message.message.content) {
          if (block.type === 'text') event('assistant', block.text)
          else if (block.type === 'tool_use') {
            const summary = toolSummary(block.name, block.input)
            const tool = claudeTool(block, summary)
            const todos = tracker.use(block.name, block.input)
            if (todos) { tool.todos = todos; extra.todos?.(todos) }
            const seq = event('tool', summary, { tool })
            if (typeof seq === 'number' && tool.id) tools.set(tool.id, { sequence: seq, tool })
            if (typeof block.id === 'string') extra.onToolUse?.(block.id, typeof seq === 'number' ? seq : undefined)
            extra.activity?.('tool', summary)
          }
        }
      }
      if (message.type === 'user' && !message.parent_tool_use_id) {
        if (Array.isArray(message.message?.content)) {
          for (const block of message.message.content) {
            if (block?.type === 'tool_result' && typeof block.tool_use_id === 'string') {
              extra.onToolDone?.(block.tool_use_id)
              const open = tools.get(block.tool_use_id)
              if (open) {
                tools.delete(block.tool_use_id)
                extra.onToolUpdate?.(open.sequence, finishTool(open.tool, block, message.tool_use_result))
              }
            }
          }
        }
        extra.activity?.('thinking')
      }
      if (message.type === 'result') {
        const models = Object.values(message.modelUsage ?? {}) as Data[]
        extra.usage?.({
          ...(contextTokens ? { contextTokens } : {}),
          ...(models.length ? { contextWindow: Math.max(...models.map(item => item.contextWindow ?? 0)) } : {}),
          inputTokens: models.reduce((sum, item) => sum + (item.inputTokens ?? 0) + (item.cacheReadInputTokens ?? 0) + (item.cacheCreationInputTokens ?? 0), 0),
          outputTokens: models.reduce((sum, item) => sum + (item.outputTokens ?? 0), 0),
          ...(typeof message.total_cost_usd === 'number' ? { costUsd: message.total_cost_usd } : {}),
          turn: true,
        })
      }
      if (message.type === 'result' && message.is_error) throw new Error('O Claude Code retornou um erro. Verifique a autenticação e as configurações do SDK no PC.')
    }
  } finally {
    extra.draft?.(null)
    query.close()
  }
}

export class Acp {
  private child: ChildProcessWithoutNullStreams
  private next = 0
  private requests = new Map<number, { resolve: (data: Data) => void; reject: (error: Error) => void }>()
  private running = true
  private ask: Ask
  private onUpdate: (message: Data) => void
  capabilities: Data = {}
  private grants?: Grants

  constructor(cwd: string, ask: Ask, onUpdate: (message: Data) => void, grants?: Grants, env: NodeJS.ProcessEnv = agentEnv()) {
    this.grants = grants
    this.ask = ask
    this.onUpdate = onUpdate
    this.child = spawn('agy', ['acp'], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] })
    this.child.stderr.resume()
    const lines = createInterface({ input: this.child.stdout })
    lines.on('line', line => {
      let message: Data
      // A stray log line on stdout is not a protocol failure.
      try { message = JSON.parse(line) } catch { return }
      void this.receive(message).catch(() => this.close())
    })
    this.child.on('error', () => this.end('Não foi possível abrir o Antigravity CLI.'))
    this.child.on('exit', () => this.end('O processo do Antigravity foi encerrado.'))
    this.child.stdin.on('error', () => this.end('O canal do Antigravity foi encerrado.'))
  }

  private end(message: string) {
    this.running = false
    for (const { reject } of this.requests.values()) reject(new Error(message))
    this.requests.clear()
  }

  private write(data: Data) {
    if (this.running) this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n')
  }

  async initialize(signal: AbortSignal, interaction = false) {
    const result = await this.call('initialize', {
      protocolVersion: 1,
      clientInfo: { name: 'project-otg', version: '0.1.0' },
      clientCapabilities: interaction ? { elicitation: { form: {} } } : {},
    }, signal)
    if (result.protocolVersion !== 1) throw new Error('Versão ACP incompatível.')
    this.capabilities = result.agentCapabilities ?? {}
  }

  call(method: string, params: Data, signal: AbortSignal): Promise<Data> {
    if (!this.running) return Promise.reject(new Error('O Antigravity está desconectado.'))
    if (signal.aborted) return Promise.reject(signal.reason)
    const id = ++this.next
    return new Promise((resolve, reject) => {
      const abort = () => {
        this.requests.delete(id)
        reject(signal.reason)
      }
      signal.addEventListener('abort', abort, { once: true })
      this.requests.set(id, {
        resolve: data => {
          signal.removeEventListener('abort', abort)
          resolve(data)
        },
        reject: error => {
          signal.removeEventListener('abort', abort)
          reject(error)
        },
      })
      this.write({ id, method, params })
    })
  }

  notify(method: string, params: Data) {
    this.write({ method, params })
  }

  private async receive(message: Data) {
    const { id, method, params } = message
    if (!method && typeof id === 'number') {
      const request = this.requests.get(id)
      this.requests.delete(id)
      if (message.error) {
        const code = message.error.code
        request?.reject(new Error(`Antigravity ACP: ${typeof code === 'number' ? code : 'erro'}. Verifique a autenticação e a sessão no PC.`))
      } else {
        request?.resolve(message.result ?? {})
      }
      return
    }
    if (method === 'session/update') {
      this.onUpdate(params.update)
      return
    }
    if (id === undefined) return
    if (method === 'session/request_permission') {
      // Offer every scope the agent itself offers. When it has no conversation scope, the host remembers the approval.
      const offered = (Array.isArray(params.options) ? params.options : []).filter((item: Data) => typeof item.optionId === 'string' && item.optionId !== 'otg_session')
      const scope = (item: Data) => String(item.kind).startsWith('reject') ? 'deny'
        : /conversa|conversation|sess(ion|ão)|thread/i.test(String(item.name)) ? 'session'
        : item.kind === 'allow_always' ? 'always' : 'once'
      const options: Data[] = offered.map((item: Data) => ({ id: item.optionId, kind: scope(item), label: String(item.name ?? item.optionId).slice(0, 80) }))
      // One option per scope gets the same wording as the other agents; anything more specific keeps the agent's own text.
      const wording: Data = { once: 'Permitir desta vez', session: 'Permitir nesta conversa', always: 'Permitir sempre', deny: 'Negar' }
      for (const option of options) if (options.filter(item => item.kind === option.kind).length === 1) option.label = wording[option.kind]
      const once = options.find(item => item.kind === 'once')
      const title = String(params.toolCall?.title ?? 'Permissão do Antigravity').slice(0, 220)
      const signature = 'acp:' + String(params.toolCall?.kind ?? '') + ':' + title
      if (once && this.grants?.has(signature)) {
        this.write({ id, result: { outcome: { outcome: 'selected', optionId: once.id } } })
        return
      }
      if (once && this.grants && !options.some(item => item.kind === 'session')) {
        options.splice(options.indexOf(once) + 1, 0, { id: 'otg_session', kind: 'session', label: 'Permitir nesta conversa' })
      }
      const order = ['once', 'session', 'always', 'deny']
      options.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
      const raw = params.toolCall?.rawInput
      const result = await this.ask({
        kind: 'permission', title: 'Antigravity pede permissão', tool: String(params.toolCall?.kind ?? ''),
        summary: typeof raw?.command === 'string' ? raw.command.slice(0, 400) : title,
        detail: JSON.stringify(params.toolCall ?? {}, null, 2), options,
      })
      if (result.option === 'otg_session' && once) {
        this.grants?.add(signature)
        result.option = once.id
      }
      this.write({ id, result: { outcome: result.option
        ? { outcome: 'selected', optionId: result.option }
        : { outcome: 'cancelled' } } })
      return
    }
    if (method === 'elicitation/create' && params.mode === 'form') {
      const schema = params.requestedSchema ?? {}
      const result = await this.ask({ kind: 'form', title: params.message, schema })
      this.write({ id, result: result.cancelled ? { action: 'cancel' } : { action: 'accept', content: result.answers } })
      return
    }
    this.write({ id, error: { code: -32601, message: 'Método não suportado pelo OTG' } })
  }

  close() {
    this.end('ACP encerrado.')
    this.child.kill()
  }
}

/** Every saved conversation, whatever its folder, from a single process. */
export async function antigravityHistory(): Promise<Data[]> {
  const acp = new Acp(homedir(), async () => ({ cancelled: true }), () => {})
  const signal = AbortSignal.timeout(30_000)
  try {
    await acp.initialize(signal)
    if (!acp.capabilities.sessionCapabilities?.list) return []
    const rows: Data[] = []
    for (let cursor: string | undefined, page = 0; page < 20; page++) {
      const result = await acp.call('session/list', cursor ? { cursor } : {}, signal)
      if (Array.isArray(result.sessions)) rows.push(...result.sessions)
      cursor = typeof result.nextCursor === 'string' && result.nextCursor ? result.nextCursor : undefined
      if (!cursor) break
    }
    return rows
  } finally {
    acp.close()
  }
}

export async function antigravityMessages(cwd:string, session:string) {
  const messages:{role:string,text:string}[]=[]
  let lastId: string | undefined
  const acp=new Acp(cwd,async()=>({cancelled:true}),update=>{
    if(!['agent_message_chunk','user_message_chunk'].includes(update.sessionUpdate) || update.content?.type!=='text')return
    const role=update.sessionUpdate==='agent_message_chunk'?'assistant':'user'
    const previous=messages.at(-1)
    if(previous?.role===role && lastId===update.messageId)previous.text+=update.content.text
    else messages.push({role,text:update.content.text})
    lastId=update.messageId
  })
  try{
    const signal=AbortSignal.timeout(10000)
    await acp.initialize(signal)
    if(!acp.capabilities.loadSession)throw new HttpError(409,'A versão local do Antigravity não oferece leitura deste histórico.')
    await acp.call('session/load',{cwd,sessionId:session,mcpServers:[]},signal)
    return messages
  }finally{acp.close()}
}

/** Safely apply requested model and effort on an ACP session, falling back if unsupported. */
export async function configureAcpSession(
  acp: Acp,
  sessionId: string,
  sessionInfo: Data | undefined,
  model: string | undefined,
  effort: string | undefined,
  signal: AbortSignal,
) {
  if (!model && !effort) return
  const callSignal = AbortSignal.any([signal, AbortSignal.timeout(2500)])
  const configOptions = Array.isArray(sessionInfo?.configOptions) ? sessionInfo.configOptions as Data[] : []

  const pickOption = (options: Data[], target: string): string | undefined => {
    const lower = target.toLowerCase()
    const exact = options.find(opt => String(opt.value ?? '').toLowerCase() === lower)
    if (exact) return String(exact.value)
    const partial = options.find(opt => {
      const val = String(opt.value ?? '').toLowerCase()
      const name = String(opt.name ?? '').toLowerCase()
      return val.includes(lower) || name.includes(lower)
    })
    return partial ? String(partial.value) : undefined
  }

  let appliedModel = false
  if (model) {
    const modelOpt = configOptions.find(opt => opt.id === 'model' || opt.category === 'model')
    if (modelOpt) {
      const resolved = Array.isArray(modelOpt.options) ? (pickOption(modelOpt.options, model) ?? model) : model
      try {
        await acp.call('session/set_config_option', { sessionId, configId: String(modelOpt.id), value: resolved }, callSignal)
        appliedModel = true
      } catch { /* fallback to session/set_model */ }
    }
    if (!appliedModel) {
      const available = Array.isArray(sessionInfo?.models?.availableModels) ? sessionInfo.models.availableModels as Data[] : []
      const effortLower = effort?.toLowerCase()
      const lower = model.toLowerCase()
      const matched = available.find(m => String(m.modelId ?? '').toLowerCase() === lower)
        ?? (effortLower ? available.find(m => {
          const modelId = String(m.modelId ?? '').toLowerCase()
          return modelId.includes(lower) && modelId.endsWith('-' + effortLower)
        }) : undefined)
        ?? available.find(m => String(m.modelId ?? '').toLowerCase().includes(lower) || String(m.name ?? '').toLowerCase().includes(lower))
      const modelId = matched ? String(matched.modelId) : model
      try {
        await acp.call('session/set_model', { sessionId, modelId }, callSignal)
      } catch { /* ignore when server does not support model selection */ }
    }
  }

  if (effort) {
    const thoughtOpt = configOptions.find(opt => ['thought_level', 'reasoning_effort', 'effort'].includes(String(opt.id)) || opt.category === 'thought_level')
    if (thoughtOpt) {
      const options = Array.isArray(thoughtOpt.options) ? thoughtOpt.options as Data[] : []
      const fallbackEffort = effort === 'max' && !options.some(o => o.value === 'max') && options.some(o => o.value === 'xhigh') ? 'xhigh' : effort
      const resolved = options.length ? (pickOption(options, fallbackEffort) ?? fallbackEffort) : fallbackEffort
      try {
        await acp.call('session/set_config_option', { sessionId, configId: String(thoughtOpt.id), value: resolved }, callSignal)
      } catch { /* ignore when server does not support effort selection */ }
    }
  }
}

/** Picks the agent's own mode that matches the one chosen in OTG. */
export async function configureAcpMode(acp: Acp, sessionId: string, info: Data | undefined, mode: string | undefined, signal: AbortSignal) {
  const modes: Data[] = Array.isArray(info?.modes?.availableModes) ? info.modes.availableModes : []
  const pattern = mode === 'plan' ? /plan/i : mode === 'acceptEdits' ? /accept.*edit|auto.*edit|edits/i : mode === 'auto' ? /^auto$|automatic/i : undefined
  if (!pattern) return
  const found = modes.find(item => pattern.test(String(item.id)) || pattern.test(String(item.name)))
  if (!found) throw new HttpError(409, 'Este agente não oferece o modo escolhido.')
  await acp.call('session/set_mode', { sessionId, modeId: String(found.id) }, AbortSignal.any([signal, AbortSignal.timeout(2500)]))
}
