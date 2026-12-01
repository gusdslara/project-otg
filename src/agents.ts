import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { HttpError, type Data } from './common.ts'

const exec = promisify(execFile)
const sdkName = '@anthropic-ai/claude-agent-sdk'
export const claudeSdk = () => import(sdkName).catch(() => {
  throw new HttpError(503, 'Instale o Claude Agent SDK no PC para iniciar ou retomar Claude Code pelo OTG.')
})

export type Project = { id: string; name: string; cwd: string }
export type Ask = (data: Data) => Promise<Data>
export type Event = (role: string, text: string) => void
export type Draft = (text: string | null) => void
export type Activity = (phase: 'thinking' | 'tool' | 'writing' | 'starting', label?: string) => void
// Approvals remembered for one OTG conversation. Each agent turn starts a new process, so the host keeps them.
export type Grants = { has: (key: string) => boolean; add: (key: string) => void; list: () => string[] }
export type Extra = { draft?: Draft; fork?: boolean; activity?: Activity; grants?: Grants }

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
  return env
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
  return rows.flatMap((row: Data) => {
    const content = row.message?.content
    const text = typeof content === 'string' ? content
      : Array.isArray(content) ? content.filter(item => item.type === 'text').map(item => item.text).join('\n') : ''
    const tools = row.type === 'assistant' && Array.isArray(content)
      ? content.filter(item => item.type === 'tool_use').map(item => ({ role: 'tool', text: toolSummary(String(item.name), item.input ?? {}) })) : []
    return [...(text ? [{ role: row.type as string, text }] : []), ...tools]
  })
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
    yield { type: 'user', session_id: '', message: { role: 'user', content: input }, parent_tool_use_id: null }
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
      ...(allowedTools.length ? { allowedTools } : {}),
      ...(directories.length ? { additionalDirectories: directories } : {}),
      env: { ...agentEnv(), ...(apiKey ? { ANTHROPIC_API_KEY: apiKey } : {}), OTG_PROVIDER_MANAGED: '1' },
      permissionMode: granted.includes('mode:acceptEdits') ? 'acceptEdits' : 'default', settingSources: ['user', 'project', 'local'],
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
        if (!String(decision.option ?? '').startsWith('allow')) return { behavior: 'deny', message: 'Permissão negada pelo usuário.' }
        const updatedPermissions = context.suppressAlwaysAllowRule === true ? [] : claudeUpdates(name, args, context.suggestions, decision.option)
        if (decision.option === 'allow_session') remember(extra.grants, updatedPermissions)
        return { behavior: 'allow', updatedInput: args, ...(updatedPermissions.length ? { updatedPermissions } : {}) }
      },
    },
  })
  let draft = ''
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
        for (const block of message.message.content) {
          if (block.type === 'text') event('assistant', block.text)
          else if (block.type === 'tool_use') {
            const summary = toolSummary(block.name, block.input)
            event('tool', summary)
            extra.activity?.('tool', summary)
          }
        }
      }
      if (message.type === 'user' && !message.parent_tool_use_id) extra.activity?.('thinking')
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

  constructor(cwd: string, ask: Ask, onUpdate: (message: Data) => void, grants?: Grants) {
    this.grants = grants
    this.ask = ask
    this.onUpdate = onUpdate
    this.child = spawn('agy', ['acp'], { cwd, env: agentEnv(), stdio: ['pipe', 'pipe', 'pipe'] })
    this.child.stderr.resume()
    const lines = createInterface({ input: this.child.stdout })
    lines.on('line', line => {
      try {
        void this.receive(JSON.parse(line)).catch(() => this.close())
      } catch {
        this.close()
      }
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

export async function antigravityHistory(cwd: string) {
  const acp = new Acp(cwd, async () => ({ cancelled: true }), () => {})
  const signal = AbortSignal.timeout(4000)
  try {
    await acp.initialize(signal)
    if (!acp.capabilities.sessionCapabilities?.list) return []
    const result = await acp.call('session/list', { cwd }, signal)
    return Array.isArray(result.sessions) ? result.sessions : []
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
