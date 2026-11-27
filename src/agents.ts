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
    return text ? [{ role: row.type as string, text }] : []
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
  extra: { draft?: Draft; fork?: boolean } = {},
) {
  const sdk = await claudeSdk()
  async function* messages() {
    yield { type: 'user', session_id: '', message: { role: 'user', content: input }, parent_tool_use_id: null }
  }
  const query = sdk.query({
    prompt: messages(),
    options: {
      cwd, resume: resume || undefined, forkSession: Boolean(resume && extra.fork), abortController: signal,
      includePartialMessages: Boolean(extra.draft),
      env: { ...agentEnv(), ...(apiKey ? { ANTHROPIC_API_KEY: apiKey } : {}), OTG_PROVIDER_MANAGED: '1' },
      permissionMode: 'default', settingSources: ['user', 'project', 'local'],
      canUseTool: async (name: string, args: Data) => {
        if (name === 'AskUserQuestion') {
          const result = await ask({ kind: 'question', questions: args.questions ?? [] })
          if (result.cancelled) return { behavior: 'deny', message: 'Pergunta cancelada.' }
          return { behavior: 'allow', updatedInput: { ...args, answers: result.answers } }
        }
        const decision = await ask({ kind: 'permission', title: name, detail: JSON.stringify(args), options: [
          { id: 'allow', label: 'Aprovar uma vez' }, { id: 'deny', label: 'Negar' },
        ] })
        return decision.option === 'allow'
          ? { behavior: 'allow', updatedInput: args }
          : { behavior: 'deny', message: 'Permissão negada pelo usuário.' }
      },
    },
  })
  let draft = ''
  try {
    for await (const message of query) {
      if (message.session_id) provider(message.session_id)
      if (message.type === 'stream_event') {
        const delta = message.event?.delta
        if (message.event?.type === 'content_block_delta' && delta?.type === 'text_delta' && typeof delta.text === 'string') {
          draft += delta.text
          extra.draft?.(draft)
        } else if (message.event?.type === 'message_start') draft = ''
      }
      if (message.type === 'assistant' && !message.parent_tool_use_id) {
        draft = ''
        extra.draft?.(null)
        for (const block of message.message.content) {
          if (block.type === 'text') event('assistant', block.text)
          else if (block.type === 'tool_use') event('tool', toolSummary(block.name, block.input))
        }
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

  constructor(cwd: string, ask: Ask, onUpdate: (message: Data) => void) {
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
      const options = (params.options ?? []).filter((item: Data) => ['allow_once', 'reject_once'].includes(item.kind))
        .map((item: Data) => ({ id: item.optionId, label: item.name }))
      const result = await this.ask({
        kind: 'permission', title: params.toolCall?.title ?? 'Permissão do Antigravity',
        detail: JSON.stringify(params.toolCall ?? {}), options,
      })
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
