import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { agentEnv, conclude, formQuestions, isCompact, limitText, SKIP, toolSummary, usableTitle, type AgentModelOption, type Ask, type Draft, type Event, type Extra } from './agents.ts'
import type { Data } from './common.ts'
import type { Outcome } from './contract.ts'
import { CODEX_TOOLS, closeTool, codexImages, codexTool, plainCommand, todosFrom, unsharpened, type Tool } from './messages.ts'
import { brief, offline } from './situation.ts'

export function codexHistory(cwd: string): Data[] {
  // The local index belongs to Codex. Open it read-only and scope every query to this project.
  const file = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'state_5.sqlite')
  const db = new DatabaseSync(file, {readOnly:true})
  try {
    return db.prepare('SELECT id,title,approval_mode AS approval, updated_at * 1000 AS updatedAt FROM threads WHERE cwd=? AND archived=0 ORDER BY updated_at DESC LIMIT 100').all(cwd)
  } finally { db.close() }
}

/** One `codex app-server` process: JSON-RPC over stdio, in both directions. */
class AppServer {
  private child
  private calls = new Map<number, ReturnType<typeof Promise.withResolvers<Data>>>()
  private next = 0
  private stopped = Promise.withResolvers<never>()
  onNotice: (method: string, params: Data) => void = () => {}
  /** Undefined means that the OTG does not know the request. */
  onRequest: (method: string, params: Data) => Promise<Data | undefined> = async () => undefined

  constructor(cwd: string, env: NodeJS.ProcessEnv) {
    this.stopped.promise.catch(() => {})
    this.child = spawn('codex', ['app-server', '--listen', 'stdio://'], { cwd, env, stdio: 'pipe' })
    this.child.stderr.resume()
    this.child.once('error', () => this.fail('Não foi possível abrir o Codex.'))
    this.child.once('exit', () => this.fail('O Codex parou antes de terminar.'))
    this.child.stdin.on('error', () => this.fail('O Codex parou antes de terminar.'))
    createInterface({ input: this.child.stdout }).on('line', line => {
      let message: Data
      // A stray log line is not a protocol failure.
      try { message = JSON.parse(line) } catch { return }
      void this.receive(message).catch(error => this.fail(error instanceof Error ? error.message : 'Falha ao ler a resposta do Codex.'))
    })
  }

  private send(message: Data) { this.child.stdin.write(JSON.stringify(message) + '\n') }

  private async receive({ id, method, params = {}, result, error }: Data) {
    if (method && id != null) {
      const answer = await this.onRequest(method, params)
      this.send(answer ? { id, result: answer } : { id, error: { code: -32601, message: 'Solicitação não suportada' } })
    } else if (method) this.onNotice(method, params)
    else {
      const call = this.calls.get(id)
      this.calls.delete(id)
      if (error) call?.reject(new Error('O Codex recusou a operação: ' + brief(error.message, 300)))
      else call?.resolve(result ?? {})
    }
  }

  async open() {
    await this.call('initialize', { clientInfo: { name: 'project_otg', version: '0.1.0' }, capabilities: { experimentalApi: true } })
    this.send({ method: 'initialized' })
  }

  call(method: string, params: Data): Promise<Data> {
    const id = ++this.next, waiting = Promise.withResolvers<Data>()
    this.calls.set(id, waiting)
    this.send({ id, method, params })
    return this.until(waiting.promise)
  }

  /** The promise, unless the process ends first. */
  until<T>(work: Promise<T>): Promise<T> { return Promise.race([work, this.stopped.promise]) }
  fail(reason: string) { this.stopped.reject(new Error(reason)) }
  close() { this.child.kill() }
}

export type CodexProbe = { /** It did not answer, which says nothing about the account. */ silent?: true; signedIn: boolean; reason: string | null; sandbox: boolean; models: AgentModelOption[]; efforts: string[]; /** What a conversation without a choice gets: the settings of the person win over the list. */ standard?: Partial<AgentModelOption> }

const LOGIN = 'Login vencido ou ausente no Codex. Conecte a conta em Ajustes, Contas e Drive.'
const SIGN_IN = 'Conecte o Codex desta máquina em Ajustes, Contas e Drive.'
const PROBE_TTL = 600_000
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
let probed: { at: number; key: string; value: CodexProbe } | undefined

/** The model of a folder without a choice: the one of the settings that are valid there, or the one Codex recommends. */
async function standardOf(server: AppServer, cwd: string, models: Data[]): Promise<{ model?: string; effort?: string }> {
  const { config } = await server.call('config/read', { cwd, excludeOrigins: true }).catch((): Data => ({}))
  const usual = models.find(item => item.isDefault === true)
  return { model: typeof config?.model === 'string' && config.model ? config.model : usual && String(usual.model ?? usual.id), effort: config?.model_reasoning_effort }
}

/** The same, asked for one folder. Undefined when Codex does not say. */
export async function codexDefault(cwd: string, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  const server = new AppServer(cwd, env)
  const timer = setTimeout(() => server.fail('O Codex demorou demais para responder.'), 8000)
  try {
    await server.open()
    const { data } = await server.call('model/list', { includeHidden: false })
    return (await standardOf(server, cwd, Array.isArray(data) ? data : [])).model
  } catch { return undefined } finally { clearTimeout(timer); server.close() }
}

/** Asks the installed Codex who is signed in, which models it has and whether its isolation really works on this machine. */
export async function probeCodex(env: NodeJS.ProcessEnv, force = false): Promise<CodexProbe> {
  const key = env.PATH + '\n' + (env.CODEX_HOME ?? env.HOME)
  if (!force && probed?.key === key && probed.value.signedIn && probed.value.models.length && Date.now() - probed.at < PROBE_TTL) return probed.value
  const folder = mkdtempSync(join(tmpdir(), 'otg-codex-'))
  const server = new AppServer(folder, env)
  const timer = setTimeout(() => server.fail('O Codex demorou demais para responder.'), 8000)
  let value: CodexProbe
  try {
    await server.open()
    const [account, list] = await Promise.all([server.call('account/read', { refreshToken: false }), server.call('model/list', { includeHidden: false })])
    const signedIn = Boolean(account.account) || account.requiresOpenaiAuth === false
    const effortsOf = (item: Data): string[] => (Array.isArray(item.supportedReasoningEfforts) ? item.supportedReasoningEfforts as Data[] : []).map(option => String(option.reasoningEffort)).filter(effort => EFFORTS.includes(effort))
    const models: Data[] = Array.isArray(list.data) ? list.data : []
    value = {
      signedIn, reason: signedIn ? null : SIGN_IN, sandbox: await isolated(server, folder),
      models: models.filter(item => !item.hidden).map(item => ({ id: String(item.model ?? item.id), label: String(item.displayName ?? item.id).slice(0, 80), efforts: effortsOf(item),
        ...(EFFORTS.includes(item.defaultReasoningEffort) ? { defaultEffort: item.defaultReasoningEffort } : {}), ...(item.isDefault === true ? { default: true } : {}) })),
      efforts: EFFORTS.filter(effort => models.some(item => effortsOf(item).includes(effort))),
    }
    // An older Codex may not answer this, and the list does not depend on it.
    const { model, effort } = await Promise.race([standardOf(server, folder, models), new Promise<{ model?: string; effort?: string }>(resolve => setTimeout(resolve, 2000, {}).unref())])
    const known = value.models.find(item => item.id === model), usual = EFFORTS.includes(String(effort)) ? effort : known?.defaultEffort
    if (model) value.standard = { resolved: model, ...(known?.efforts ? { efforts: known.efforts } : {}), ...(usual ? { defaultEffort: usual } : {}) }
  } catch (error) {
    // Silence is not an answer: a full machine does not sign anybody out nor take the models away. Asks again in a minute.
    if (!force && probed?.key === key && probed.value.signedIn) {
      probed = { ...probed, at: Date.now() - PROBE_TTL + 60_000 }
      return probed.value
    }
    value = { silent: true, signedIn: false, reason: error instanceof Error ? error.message : 'O Codex não respondeu.', sandbox: false, models: [], efforts: [] }
  } finally {
    clearTimeout(timer)
    server.close()
    rmSync(folder, { recursive: true, force: true })
  }
  probed = { at: Date.now(), key, value }
  return value
}

/** The windows of the plan, as Codex answers. Apart from the probe, because it waits for the network. */
export async function codexRateLimits(env: NodeJS.ProcessEnv): Promise<Data> {
  const server = new AppServer(tmpdir(), env)
  const timer = setTimeout(() => server.fail('O Codex demorou demais para responder.'), 10_000)
  try {
    await server.open()
    return await server.call('account/rateLimits/read', {})
  } finally { clearTimeout(timer); server.close() }
}

/** The skills Codex finds in a folder. The person calls them by "$name". */
export async function codexSkills(cwd: string, env: NodeJS.ProcessEnv): Promise<{ name: string; description?: string; own: true }[]> {
  const server = new AppServer(cwd, env)
  const timer = setTimeout(() => server.fail('O Codex demorou demais para responder.'), 10_000)
  try {
    await server.open()
    const { data } = await server.call('skills/list', { cwds: [cwd] })
    return (Array.isArray(data) ? data as Data[] : []).flatMap(row => Array.isArray(row.skills) ? row.skills as Data[] : []).filter(skill => skill.enabled !== false && typeof skill.name === 'string')
      .map(skill => ({ name: String(skill.name), ...(skill.description ? { description: brief(skill.shortDescription || skill.description, 300) } : {}), own: true as const }))
  } finally { clearTimeout(timer); server.close() }
}

/** A question to a copy of the thread that Codex does not keep, which may only read. */
export async function codexAside(cwd: string, thread: string, text: string, env: NodeJS.ProcessEnv, timeout: number): Promise<{ text: string }> {
  const server = new AppServer(cwd, env), done = Promise.withResolvers<Data>()
  const timer = setTimeout(() => server.fail('A IA demorou demais para responder.'), timeout)
  let answer = '', copy = ''
  server.onRequest = async method => /requestApproval$/.test(method) ? { decision: 'decline' } : undefined
  server.onNotice = (method, p) => {
    if (p.threadId && p.threadId !== copy) return
    if (method === 'item/completed' && p.item?.type === 'agentMessage') answer = String(p.item.text ?? '')
    else if (method === 'turn/completed') done.resolve(p.turn ?? {})
  }
  try {
    await server.open()
    const made = await server.call('thread/fork', { threadId: thread, cwd, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never' })
    copy = String(made.thread?.id ?? '')
    await server.call('turn/start', { threadId: copy, input: inputOf(text) })
    const outcome = codexOutcome(await server.until(done.promise))
    if (outcome.situation !== 'done') throw new Error(outcome.reason)
    if (!answer.trim()) throw new Error('A IA não respondeu.')
    return { text: answer.trim() }
  } finally { clearTimeout(timer); server.close() }
}

/** One request in a thread that Codex does not keep, which may only read, with no network and nobody to ask for more. */
export async function codexReads(cwd: string, text: string, { env, signal, model, effort }: { env: NodeJS.ProcessEnv; signal: AbortSignal; model?: string | null; effort?: string | null }): Promise<string> {
  const server = new AppServer(cwd, env), done = Promise.withResolvers<Data>(), cut = () => server.fail('A análise parou.')
  signal.addEventListener('abort', cut, { once: true })
  let answer = '', thread = ''
  server.onRequest = async method => /requestApproval$/.test(method) ? { decision: 'decline' } : undefined
  server.onNotice = (method, p) => {
    if (p.threadId && p.threadId !== thread) return
    if (method === 'item/completed' && p.item?.type === 'agentMessage') answer = String(p.item.text ?? '')
    else if (method === 'turn/completed') done.resolve(p.turn ?? {})
  }
  try {
    if (signal.aborted) cut()
    await server.open()
    thread = String((await server.call('thread/start', { cwd, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never', ...(model ? { model } : {}), config: { mcp_servers: {}, ...(effort ? { model_reasoning_effort: effort } : {}) } })).thread?.id ?? '')
    await server.call('turn/start', { threadId: thread, input: inputOf(text) })
    const outcome = codexOutcome(await server.until(done.promise))
    if (outcome.situation !== 'done') throw new Error(outcome.reason)
    return answer.trim()
  } finally { signal.removeEventListener('abort', cut); server.close() }
}

/** What "/review" asks for: what was not committed yet, a branch, a commit or, in words, anything. */
export function reviewTarget(text: string): Data | undefined {
  const found = /^\/review(?:\s+([\s\S]*))?$/.exec(text.trim())
  if (!found) return undefined
  const asked = (found[1] ?? '').trim(), [, kind, value] = /^(base|branch|commit)\s+(\S+)$/i.exec(asked) ?? []
  return !asked ? { type: 'uncommittedChanges' } : !kind ? { type: 'custom', instructions: asked } : kind.toLowerCase() === 'commit' ? { type: 'commit', sha: value } : { type: 'baseBranch', branch: value }
}

/** The proof: a command that runs, writes where it may, and is stopped where it may not. */
async function isolated(server: AppServer, folder: string): Promise<boolean> {
  const inside = join(folder, 'dentro'), outside = join(folder, 'fora')
  mkdirSync(inside)
  const attempt = async (policy: Data) => {
    const result = await server.call('command/exec', { command: ['/bin/sh', '-c', 'touch prova; touch ../fora; echo ok'], cwd: inside, sandboxPolicy: { networkAccess: false, ...policy }, timeoutMs: 4000 })
    return String(result.stdout).trim() === 'ok' && !existsSync(outside)
  }
  try {
    if (!await attempt({ type: 'readOnly' }) || existsSync(join(inside, 'prova'))) return false
    return await attempt({ type: 'workspaceWrite', writableRoots: [], excludeTmpdirEnvVar: true, excludeSlashTmp: true }) && existsSync(join(inside, 'prova'))
  } catch { return false }
}

/** How a turn of Codex ended, from its own error names. */
export function codexOutcome(turn: Data, limits: Data = {}): Outcome {
  if (turn.status === 'completed') return { situation: 'done' }
  if (turn.status === 'interrupted') return { situation: 'interrupted', reason: 'O turno foi interrompido antes do fim.', by: 'agent' }
  const blocked = (reason: string): Outcome => ({ situation: 'blocked', reason })
  const info = turn.error?.codexErrorInfo, name = typeof info === 'string' ? info : Object.keys(info ?? {})[0] ?? ''
  const status = typeof info === 'object' ? info?.[name]?.httpStatusCode : undefined
  if (name === 'unauthorized' || status === 401) return blocked(LOGIN)
  if (/^(usageLimitExceeded|rateLimitExceeded|sessionBudgetExceeded|\w*SpendLimitExceeded)$/.test(name) || status === 429) {
    const full = [limits.primary, limits.secondary].filter(window => window?.usedPercent >= 100).map(window => Number(window.resetsAt))
    return blocked(limitText(full.length ? Math.max(...full) : undefined))
  }
  if (name === 'contextWindowExceeded') return blocked('A conversa passou do limite de tokens. Comece outra.')
  if (/Policy/.test(name)) return blocked('A IA recusou o pedido.')
  if (name === 'tooManyDenials') return blocked('O Codex parou porque muitos pedidos dele foram negados.')
  if (name === 'modelNotFound') return { situation: 'error', reason: 'O modelo escolhido não está disponível nesta conta.' }
  if (name === 'serverOverloaded') return { situation: 'error', reason: 'O Codex está sobrecarregado. Tente de novo em instantes.', network: true }
  if (name === 'sandboxError') return { situation: 'error', reason: 'O isolamento do Codex falhou nesta máquina.' }
  const message = String(turn.error?.message || 'O Codex parou com um erro.')
  // Without a status there was no answer at all: the connection never opened, or fell in the middle.
  const network = /^(httpConnectionFailed|responseStreamConnectionFailed|responseStreamDisconnected|responseTooManyFailedAttempts)$/.test(name) || status >= 500 || offline(message)
  return { situation: 'error', reason: brief(message), ...(network ? { network } : {}) }
}

const label = (item: Data) => item.type === 'commandExecution' ? toolSummary('Comando', { command: plainCommand(item.command) })
  : item.type === 'fileChange' ? toolSummary('Editar', { path: (item.changes ?? []).map((change: Data) => change.path).join(', ') })
  : item.type === 'webSearch' ? toolSummary('Busca na web', { query: item.query })
  : item.type === 'imageView' ? toolSummary('Ver imagem', { path: item.path })
  : item.type === 'imageGeneration' ? 'Criar imagem' : toolSummary(String(item.tool ?? 'Ferramenta'))

const inputOf = (text: string): Data[] => [{ type: 'text', text, text_elements: [] }]

/** Servers of the OTG in the form Codex expects. In a card, the personal ones of the owner stay out. */
async function mcpConfig(server: AppServer, cwd: string, extra: Extra): Promise<Data> {
  const own = Object.fromEntries(Object.entries(extra.mcpServers ?? {}).map(([name, item]) => [name, { url: item.url, http_headers: item.headers ?? {}, default_tools_approval_mode: 'approve' }]))
  if (!extra.policy) return own
  const { config } = await server.call('config/read', { cwd, excludeOrigins: true })
  // Codex merges tables, so a server is only left out when it is turned off by name.
  return { ...Object.fromEntries(Object.keys(config?.mcp_servers ?? {}).map(name => [name, { enabled: false }])), ...own }
}

export async function codexTurn(cwd: string, text: string, thread: string | null, signal: AbortSignal,
  ask: Ask, event: Event, provider: (id: string) => void, policy: string, draft?: Draft, extra: Extra = {}) {
  const server = new AppServer(cwd, extra.env ?? agentEnv())
  const { grants } = extra
  const tools = new Map<string, { sequence: number | undefined; tool: Tool }>()
  const changes = new Map<string, Data[]>()
  /** Questions that do not hold the turn: the agent goes on and receives the answer as a new message. */
  const questions = new Set<Promise<void>>()
  const answers: string[] = []
  let turn = Promise.withResolvers<Data>()
  let threadId = '', turnId = '', writing = '', limits: Data = {}

  async function answerLater(list: Data[]) {
    const asked = list.map(item => ({ question: String(item.title), header: '', options: (item.options ?? []).map((option: string) => ({ label: option, description: '' })) }))
    const result = await ask({ kind: 'question', title: 'Pergunta do Codex', questions: asked })
    if (result.cancelled) return
    const reply = asked.map(({ question }) => question + '\n' + [result.answers?.[question] ?? []].flat().join(', ')).join('\n\n')
    // Without a turn to receive it, the answer opens the next one.
    if (!turnId || !await server.call('turn/steer', { threadId, expectedTurnId: turnId, input: inputOf(reply) }).then(() => true, () => false)) answers.push(reply)
  }

  server.onRequest = async (method, p) => {
    extra.alive?.()
    if (method === 'item/commandExecution/requestApproval' || method === 'item/fileChange/requestApproval') {
      const command = method === 'item/commandExecution/requestApproval', line = plainCommand(p.command)
      const files = (changes.get(p.itemId) ?? []).map(change => String(change.path))
      // Leaving the isolation is another permission: Codex asks for it with a reason, or again after the same command failed inside.
      const typing = p.kind === 'writeStdin', again = String(p.approvalId ?? '').startsWith('sandbox-retry'), outside = again || Boolean(p.reason || p.networkApprovalContext)
      const signature = command ? (outside ? 'codex:fora:' : 'codex:cmd:') + line : 'codex:file:' + [p.grantRoot, ...files].filter(Boolean).sort().join('\n')
      // An edit whose files are unknown is asked every time.
      const lasting = command ? Boolean(line) && !typing : signature !== 'codex:file:'
      if (lasting && grants?.has(signature)) return { decision: 'accept' }
      const amendment = command && !typing && Array.isArray(p.proposedExecpolicyAmendment) && p.proposedExecpolicyAmendment.length
        && p.proposedExecpolicyAmendment.every((part: unknown) => typeof part === 'string') ? p.proposedExecpolicyAmendment as string[] : null
      const answer = await ask({ kind: 'permission', toolUse: p.itemId, tool: typing ? 'Terminal' : command ? 'Comando' : 'Editar arquivos',
        title: typing ? 'Codex quer digitar em um comando aberto' : again ? 'O comando falhou no isolamento. Codex quer repetir fora dele' : command && outside ? 'Codex quer executar um comando fora do isolamento'
          : command ? 'Codex quer executar um comando' : 'Codex quer alterar arquivos',
        summary: (command ? line : files.join(', ') || String(p.grantRoot ?? p.reason ?? '')).slice(0, 400),
        detail: JSON.stringify({ ...p, ...(command ? { command: line } : { changes: changes.get(p.itemId) }) }, null, 2),
        options: [{ id: 'accept', kind: 'once', label: 'Permitir desta vez' }, ...(lasting ? [{ id: 'acceptForSession', kind: 'session', label: 'Permitir nesta conversa' }] : []),
          ...(amendment ? [{ id: 'always', kind: 'always', label: ('Permitir sempre, fora do isolamento: ' + amendment.join(' ')).slice(0, 80) }] : []),
          { id: 'decline', kind: 'deny', label: 'Negar' }] })
      if (answer.option === 'acceptForSession') grants?.add(signature)
      return { decision: answer.option === 'always' && amendment ? { acceptWithExecpolicyAmendment: { execpolicy_amendment: amendment } }
        : answer.option === 'accept' || answer.option === 'acceptForSession' ? 'accept' : 'decline' }
    }
    if (method === 'item/permissions/requestApproval') {
      const answer = await ask({ kind: 'permission', tool: 'Acesso', title: 'Codex pede mais acesso', summary: String(p.reason ?? '').slice(0, 400), detail: JSON.stringify(p.permissions, null, 2),
        options: [{ id: 'turn', kind: 'once', label: 'Permitir neste turno' }, { id: 'decline', kind: 'deny', label: 'Negar' }] })
      const { network, fileSystem } = answer.option === 'turn' ? p.permissions ?? {} : {}
      return { permissions: { ...(network ? { network } : {}), ...(fileSystem ? { fileSystem } : {}) }, scope: 'turn' }
    }
    if (method === 'item/tool/requestUserInput') {
      const answer = await ask({ kind: 'question', title: 'Pergunta do Codex', questions: p.questions.map((item: Data) => ({ ...item, options: item.options ?? [] })) })
      return { answers: Object.fromEntries(p.questions.map((item: Data) => [item.id, { answers: [answer.answers?.[item.question] ?? []].flat() }])) }
    }
    if (method === 'mcpServer/elicitation/request') {
      const refused = { action: 'cancel', content: null, _meta: null }
      if (p._meta?.codex_approval_kind === 'mcp_tool_call') {
        const answer = await ask({ kind: 'permission', tool: 'mcp__' + p.serverName, title: 'Codex quer usar ' + p.serverName, summary: brief(p.message, 400), detail: JSON.stringify(p._meta, null, 2),
          options: [{ id: 'accept', kind: 'once', label: 'Permitir desta vez' }, { id: 'decline', kind: 'deny', label: 'Negar' }] })
        return answer.option === 'accept' ? { action: 'accept', content: {}, _meta: null } : { ...refused, action: 'decline' }
      }
      const form = p.requestedSchema ? formQuestions(p.requestedSchema) : undefined
      if (!form) return refused
      const answer = await ask({ kind: 'question', title: brief(p.message || 'Pergunta do Codex'), questions: form.questions })
      return answer.cancelled ? refused : { action: 'accept', content: form.content(answer.answers ?? {}), _meta: null }
    }
    return undefined
  }

  server.onNotice = (method, p) => {
    // An error here is Codex trying again by itself, which says nothing about the work.
    if (method !== 'error') extra.alive?.()
    // A helper of the agent has its own thread; its steps are not part of this conversation.
    if (p.threadId && threadId && p.threadId !== threadId) return
    const item: Data = p.item ?? {}
    if (method === 'item/agentMessage/delta' && typeof p.delta === 'string') {
      if (!writing) extra.activity?.('writing')
      writing += p.delta
      draft?.(writing)
    } else if (method === 'turn/started') { turnId = String(p.turn?.id ?? ''); extra.activity?.('thinking') }
    else if (method === 'turn/plan/updated') { const todos = todosFrom(p.plan); if (todos) extra.todos?.(todos) }
    else if (method === 'thread/name/updated') { const title = usableTitle(p.threadName, text); if (title) extra.onTitle?.(title) }
    else if (method === 'thread/tokenUsage/updated') {
      const { total, last, modelContextWindow } = p.tokenUsage ?? {}
      extra.usage?.({ ...(last ? { contextTokens: last.totalTokens } : {}), ...(modelContextWindow ? { contextWindow: modelContextWindow } : {}),
        ...(total ? { inputTokens: total.inputTokens, outputTokens: total.outputTokens } : {}), ...(total?.cachedInputTokens >= 0 ? { cacheReadTokens: total.cachedInputTokens } : {}) })
    } else if (method === 'account/rateLimits/updated') limits = { ...limits, ...Object.fromEntries(Object.entries(p.rateLimits ?? {}).filter(([, value]) => value != null)) }
    else if (method === 'item/started' && item.type === 'contextCompaction') extra.activity?.('compacting')
    else if (method === 'item/completed' && item.type === 'contextCompaction') extra.onCompact?.({ auto: !isCompact(text), before: 0 })
    else if (method === 'item/started' && item.type === 'reasoning') extra.activity?.('thinking')
    else if (method === 'item/started' && CODEX_TOOLS.includes(item.type)) {
      const title = label(item)
      if (item.type === 'fileChange') changes.set(item.id, item.changes ?? [])
      openTool(item, title, false)
      extra.activity?.('tool', title)
    } else if (method === 'item/completed' && CODEX_TOOLS.includes(item.type)) {
      const open = tools.get(item.id)
      if (!open) openTool(item, label(item), true)
      else if (open.sequence !== undefined) extra.onToolUpdate?.(open.sequence, codexTool(item, open.tool.title, true, open.tool))
      tools.delete(item.id)
      changes.delete(item.id)
      const images = codexImages(item)
      if (images.length) extra.onImages?.(item.id, images)
      extra.onToolDone?.(item.id)
      extra.activity?.('thinking')
    } else if (method === 'item/completed' && item.type === 'exitedReviewMode' && item.review) event('assistant', String(item.review))
    else if (method === 'item/completed' && (item.type === 'agentMessage' || item.type === 'plan')) {
      writing = ''
      draft?.(null)
      event('assistant', item.text ?? '')
      if (item.delivery === 'async' && item.questions?.length) {
        const question: Promise<void> = answerLater(item.questions).finally(() => questions.delete(question))
        questions.add(question)
      }
    } else if (method === 'turn/completed') { turnId = ''; turn.resolve(p.turn) }
  }

  function openTool(item: Data, title: string, ended: boolean) {
    const tool = codexTool(item, title, ended), sequence = event('tool', title, { tool })
    const known = typeof sequence === 'number' ? sequence : undefined
    if (!ended) tools.set(item.id, { sequence: known, tool })
    extra.onToolUse?.(item.id, known)
  }

  // Codex records the interruption when it is told about it; a process that does not answer is ended anyway.
  const stop = () => {
    if (threadId && turnId) void server.call('turn/interrupt', { threadId, turnId }).catch(() => {})
    setTimeout(() => server.fail('O turno foi interrompido.'), threadId && turnId ? 2000 : 0).unref()
  }
  if (signal.aborted) stop()
  else signal.addEventListener('abort', stop, { once: true })
  extra.activity?.('starting')
  try {
    await server.open()
    // Without a login Codex would spend a long time trying; this answer comes first.
    void server.call('account/read', { refreshToken: false }).then(({ account, requiresOpenaiAuth }) => {
      if (!account && requiresOpenaiAuth) turn.resolve({ status: 'failed', error: { codexErrorInfo: 'unauthorized' } })
    }).catch(() => {})
    const servers = await mcpConfig(server, cwd, extra)
    const options = {
      cwd, ...(extra.model ? { model: extra.model } : {}),
      // In a card the policy of the card answers each request.
      approvalPolicy: extra.policy ? 'on-request' : extra.mode === 'auto' || extra.mode === SKIP ? 'never' : policy === 'review' ? 'untrusted' : 'on-request',
      sandbox: extra.policy === 'review' ? 'read-only' : !extra.policy && extra.mode === SKIP ? 'danger-full-access' : 'workspace-write',
      config: { ...(typeof extra.compactAt === 'number' ? { model_auto_compact_token_limit: extra.compactAt } : {}), ...(extra.effort ? { model_reasoning_effort: extra.effort } : {}), ...(Object.keys(servers).length ? { mcp_servers: servers } : {}),
        ...(extra.helpers?.most() === undefined ? {} : { agents: { max_concurrent_threads_per_session: Math.max(1, extra.helpers.most()!) } }) },
    }
    const opened = thread ? await server.call('thread/resume', { ...options, threadId: thread }) : await server.call('thread/start', options)
    threadId = String(opened.thread.id)
    provider(threadId)
    const model = extra.model ?? opened.model, effort = extra.effort ?? opened.reasoningEffort ?? null
    const settings = {
      ...(extra.model ? { model } : {}), ...(extra.effort ? { effort } : {}),
      // Said on every turn, because the thread keeps the mode of the previous one.
      ...(model ? { collaborationMode: { mode: extra.mode === 'plan' ? 'plan' : 'default', settings: { model, reasoning_effort: effort, developer_instructions: null } } } : {}),
    }
    let input = Array.isArray(extra.content) ? extra.content : inputOf(text)
    for (;;) {
      // Compacting is a turn of its own, which says nothing.
      const target = extra.policy ? undefined : reviewTarget(text)
      const begun = isCompact(text) ? server.call('thread/compact/start', { threadId }) : target ? server.call('review/start', { threadId, target, delivery: 'inline' }) : server.call('turn/start', { threadId, input, ...settings })
      const ended = await server.until(Promise.race([turn.promise, begun.then(() => turn.promise)]))
      // While it waits for the owner the turn is over for Codex, but not for the conversation.
      if (ended.status === 'completed') await server.until(Promise.all(questions))
      if (ended.status !== 'completed' || !answers.length || signal.aborted) {
        conclude(extra, signal.aborted ? { situation: 'interrupted', reason: 'O turno foi interrompido.' } : codexOutcome(ended, limits))
        return
      }
      input = inputOf(answers.splice(0).join('\n\n'))
      turn = Promise.withResolvers<Data>()
    }
  } catch (error) {
    conclude(extra, signal.aborted ? { situation: 'interrupted', reason: 'O turno foi interrompido.' }
      : { situation: 'error', reason: error instanceof Error ? error.message : 'O Codex parou com um erro.', ...(error instanceof Error && offline(error.message) ? { network: true } : {}) })
  } finally {
    // What was written before the cut belongs to the conversation.
    if (writing.trim()) event('assistant', writing, { interrupted: true })
    draft?.(null)
    for (const { sequence, tool } of tools.values()) if (sequence !== undefined) extra.onToolUpdate?.(sequence, closeTool(tool))
    signal.removeEventListener('abort', stop)
    server.close()
  }
}

export async function codexMessages(cwd: string, thread: string) {
  const root = process.env.CODEX_HOME || join(homedir(), '.codex')
  const index = new DatabaseSync(join(root,'state_5.sqlite'),{readOnly:true})
  let rollout: string
  try {
    const entry = index.prepare('SELECT rollout_path FROM threads WHERE id=? AND cwd=?').get(thread,cwd)
    if (!entry) throw Error('Sessão fora do projeto.')
    rollout = String(entry.rollout_path)
  } finally { index.close() }
  const messages: {role:string,text:string}[] = []
  const {existsSync,createReadStream} = await import('node:fs')
  if (existsSync(join(root,'thread_history_1.sqlite'))) {
    const db = new DatabaseSync(join(root,'thread_history_1.sqlite'),{readOnly:true})
    try {
      for (const row of db.prepare("SELECT item_json FROM thread_items WHERE thread_id=? AND item_type IN ('userMessage','agentMessage') ORDER BY rollout_ordinal").iterate(thread)) {
        const item=JSON.parse(String(row.item_json))
        const text=item.type==='agentMessage' ? item.text : item.content?.filter((c:Data)=>c.type==='text').map((c:Data)=>c.text).join('\n')
        if(text)messages.push(item.type==='agentMessage'?{role:'assistant',text}:{role:'user',text:unsharpened(text)})
      }
    } finally { db.close() }
    if(messages.length)return messages
  }
  const {createZstdDecompress}=await import('node:zlib')
  const stream=existsSync(rollout)?createReadStream(rollout):createReadStream(rollout+'.zst')
  const input=existsSync(rollout)?stream:stream.pipe(createZstdDecompress())
  if(input!==stream)stream.on('error',err=>input.destroy(err))
  for await(const line of createInterface({input})){
    if(!line.trim())continue
    const {type,payload}=JSON.parse(line)
    if(type==='event_msg' && ['user_message','agent_message'].includes(payload?.type) && typeof payload.message==='string')
      messages.push({role:payload.type==='user_message'?'user':'assistant',text:payload.type==='user_message'?unsharpened(payload.message):payload.message})
  }
  return messages
}
