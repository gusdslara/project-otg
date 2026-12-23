import { codexHistory, codexMessages, codexTurn } from './codex.ts'
import { github, repositories } from './integrations.ts'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { realpathSync, statSync } from 'node:fs'
import { sep } from 'node:path'
import {
  Acp, activeClaude, antigravityMessages, antigravityHistory, claudeMessages, claudeSdk, claudeTurn,
  configureAcpSession, detectAgents, extractSubagents, toolSummary, type Grants, type Project, type SubagentInfo,
} from './agents.ts'
import { digest, errorReply, HttpError, id, object, reply, string, type Data, type Request, type Reply } from './common.ts'
import { Store } from './store.ts'
import { interpret } from './voice.ts'
import { createRuntime } from './runtime.ts'
import { createDns } from './dns.ts'

type Pending = { data: Data; finish: (result: Data) => void }
type Active = { cancel: AbortController; acp?: Acp }

const PENDING_HOURS = 12
const INVENTORY_LIMIT = 500
const DETAIL_LIMIT = 120_000

const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max'])
const MODEL_RE = /^[a-z0-9._:/ -]{1,80}$/i

function parseExecutionOptions(data: Data): {
  model?: string
  effort?: string
  hasModel: boolean
  hasEffort: boolean
} {
  let hasModel = false
  let model: string | undefined
  if (Object.hasOwn(data, 'model')) {
    hasModel = true
    if (data.model !== null && data.model !== undefined) {
      if (typeof data.model !== 'string') throw new HttpError(400, 'Modelo inválido.')
      const trimmed = data.model.trim()
      if (!trimmed || trimmed.startsWith('-') || !MODEL_RE.test(trimmed)) {
        throw new HttpError(400, 'Modelo inválido.')
      }
      model = trimmed.toLowerCase() === 'default' ? undefined : trimmed
    }
  }
  let hasEffort = false
  let effort: string | undefined
  if (Object.hasOwn(data, 'effort')) {
    hasEffort = true
    if (data.effort !== null && data.effort !== undefined) {
      if (typeof data.effort !== 'string' || !EFFORTS.has(data.effort)) {
        throw new HttpError(400, 'Esforço inválido.')
      }
      effort = data.effort
    }
  }
  return { model, effort, hasModel, hasEffort }
}

function sessionState(status: string, isRunning: boolean): string {
  if (status === 'aguardando') return 'waiting_input'
  if (status === 'em execução' || isRunning) return 'running'
  if (status === 'erro') return 'error'
  if (status === 'interrompida') return 'interrupted'
  if (status === 'pronta') return 'completed'
  return 'idle'
}

export function createHost(config: Data, store: Store) {
  const projects = new Map<string, Project>()
  if (!Array.isArray(config.projects)) throw new Error('Configure a lista projects.')
  for (const entry of config.projects) {
    const projectId = id(entry.id, 'Projeto')
    const cwd = realpathSync(string(entry.cwd, 'Pasta', 4096))
    if (!statSync(cwd).isDirectory() || projects.has(projectId)) throw new Error('Projeto inválido ou duplicado.')
    projects.set(projectId, { id: projectId, name: string(entry.name, 'Nome'), cwd })
  }
  if (config.voice && (!['gemini', 'openai'].includes(config.voice.kind) || !/^[a-z0-9._-]+$/i.test(config.voice.model))) {
    throw new Error('Configure o provedor e o modelo de comandos.')
  }
  const pendingHours = Number(config.pendingHours ?? PENDING_HOURS)
  if (!(pendingHours > 0 && pendingHours <= 168)) throw new Error('pendingHours deve ficar entre 0 e 168.')
  const machine = { id: id(config.id, 'Máquina'), name: string(config.name, 'Nome') }
  const runtime = createRuntime(projects, config)
  const dns = createDns(store)
  const running = new Map<string, Active>()
  const pending = new Map<string, Pending>()
  let external = new Map<string, Data>()
  const drafts = new Map<string, string>()
  const activity = new Map<string, Data>()
  const completedTools = new Map<string, Set<string>>()
  const repos = new Map<string, string[]>()
  for (const project of projects.values()) {
    void repositories(project.cwd).then(found => repos.set(project.id, found)).catch(() => {})
  }

  // Approvals given "for this conversation" survive between turns and host restarts.
  function grantsFor(sessionId: string): Grants {
    const name = 'grants:' + sessionId
    const read = (): string[] => { try { return JSON.parse(store.setting(name) || '[]') } catch { return [] } }
    return {
      has: key => read().includes(key),
      list: read,
      add: key => { const keys = read(); if (!keys.includes(key) && keys.length < 200) store.configure(name, JSON.stringify([...keys, key.slice(0, 2000)])) },
    }
  }
  let discoveryAt = 0
  let discovery: Promise<void> | undefined

  store.recover()

  function projectFor(projectId: unknown): Project {
    const project = projects.get(id(projectId, 'Projeto'))
    if (!project) throw new HttpError(404, 'Projeto não cadastrado.')
    return project
  }

  async function transcript(session: Data) {
    if (!session.external) return store.messages(session.id)
    const cwd=session.cwd||projectFor(session.project).cwd
    if(session.agent==='codex')return codexMessages(cwd,session.providerId)
    if(session.agent==='claude')return claudeMessages(cwd,session.providerId)
    return antigravityMessages(cwd,session.providerId)
  }

  function activeId(row: Data) {
    return row.sessionId ?? row.session_id ?? row.id
  }

  function record(target: Map<string, Data>, project: Project, agent: string, row: Data, status: string) {
    const providerId = activeId(row)
    if (typeof providerId !== 'string' || !providerId || providerId.length > 512) return
    const entryId = externalId(project.id, agent, providerId)
    const previous = target.get(entryId)
    if (previous && status !== 'ativa fora do OTG') return
    const cwd = realDirectory(row.cwd) ?? previous?.cwd ?? project.cwd
    const title = previous?.title ?? (row.title || row.name || row.summary || row.customTitle)
    target.set(entryId, {
      id: entryId, project: project.id, agent, providerId, title: typeof title === 'string' ? title.slice(0, 240) : 'Sessão local',
      approval: row.approval ?? previous?.approval, status, external: true, cwd,
      updated: Math.max(previous?.updated ?? 0, new Date(row.updatedAt || row.lastModified || row.startedAt || 0).getTime() || 0),
      ...(status === 'ativa fora do OTG' ? { live: row.status === 'busy' ? 'busy' : ['waiting', 'blocked'].includes(row.status) ? 'waiting' : 'idle' } : {}),
    })
  }

  const directories = new Map<string, { at: number; real?: string }>()
  function realDirectory(cwd: unknown): string | undefined {
    if (typeof cwd !== 'string' || !cwd) return
    const cached = directories.get(cwd)
    if (cached && Date.now() - cached.at < 60_000) return cached.real
    let real: string | undefined
    try { real = realpathSync(cwd) } catch { /* The folder was removed. */ }
    if (directories.size > 5000) directories.clear()
    directories.set(cwd, { at: Date.now(), real })
    return real
  }

  // A session belongs to the deepest registered project that contains its folder.
  function projectAt(cwd: unknown): Project | undefined {
    const real = realDirectory(cwd)
    if (!real) return
    let best: Project | undefined
    for (const project of projects.values()) {
      if (project.cwd !== real && !real.startsWith(project.cwd === '/' ? '/' : project.cwd + sep)) continue
      if (!best || project.cwd.length > best.cwd.length) best = project
    }
    return best
  }

  // Live Claude processes: one global `claude agents --json` call, cached briefly.
  let live: { at: number; rows: Data[] | null; pending?: Promise<Data[] | null> } = { at: 0, rows: null }
  function liveClaude(maxAge = 15_000): Promise<Data[] | null> {
    if (live.pending) return live.pending
    if (live.at && Date.now() - live.at < maxAge) return Promise.resolve(live.rows)
    const pending = activeClaude().catch(() => null).then(rows => {
      live = { at: Date.now(), rows }
      return rows
    })
    live = { ...live, pending }
    return pending
  }

  // Local history indexes are fast to read; Antigravity needs a process per project, so it refreshes rarely in the background.
  let history = new Map<string, Data>()
  let historyAt = 0
  let agy = new Map<string, Data>()
  let agyAt = 0
  let agyRunning = false
  let closed = false

  async function loadHistory() {
    const next = new Map<string, Data>()
    const sdk = await claudeSdk().catch(() => undefined)
    await Promise.all([...projects.values()].map(async project => {
      try {
        for (const row of codexHistory(project.cwd)) record(next, project, 'codex', row, 'atividade desconhecida')
      } catch { /* The local Codex index is optional. */ }
    }))
    // One listing covers every folder, including subfolders and worktrees of the registered projects.
    const saved = await sdk?.listSessions({ limit: 2000 }).catch(() => [])
    for (const row of saved ?? []) {
      const project = projectAt(row.cwd)
      if (project) record(next, project, 'claude', row, 'atividade desconhecida')
    }
    return next
  }

  function refreshAntigravity() {
    if (agyRunning) return
    agyRunning = true
    void (async () => {
      const next = new Map<string, Data>()
      const queue = [...projects.values()]
      let missing = false
      await Promise.all(Array.from({ length: 3 }, async () => {
        for (let project = queue.shift(); project && !missing; project = queue.shift()) {
          try {
            for (const row of await antigravityHistory(project.cwd)) {
              if (projectAt(row.cwd) === project) record(next, project, 'antigravity', row, 'atividade desconhecida')
            }
          } catch (error) {
            if (error instanceof Error && /abrir o Antigravity/.test(error.message)) missing = true
          }
        }
      }))
      agy = next
      agyAt = Date.now()
      if (!closed) publish(live.rows)
    })().catch(() => {}).finally(() => { agyRunning = false })
  }

  function publish(rows: Data[] | null) {
    const next = new Map<string, Data>()
    for (const [key, row] of history) {
      next.set(key, row.agent === 'claude' ? { ...row, status: rows ? 'histórico local' : 'atividade desconhecida' } : { ...row })
    }
    for (const [key, row] of agy) if (!next.has(key)) next.set(key, row)
    for (const row of rows ?? []) {
      const project = projectAt(row.cwd)
      if (project) record(next, project, 'claude', row, 'ativa fora do OTG')
    }
    const owned = new Set(store.list().map(row => row.agent + ':' + row.providerId))
    external = new Map([...next].filter(([, row]) => !owned.has(row.agent + ':' + row.providerId)))
  }

  function discover(force = false) {
    if (discovery) return discovery
    if (!force && Date.now() - discoveryAt < 15_000) return Promise.resolve()
    discovery = (async () => {
      if (force || Date.now() - historyAt > 60_000) {
        history = await loadHistory()
        historyAt = Date.now()
      }
      publish(await liveClaude(force ? 0 : 15_000))
      discoveryAt = Date.now()
      if (!closed && Date.now() - agyAt > 300_000) refreshAntigravity()
    })().finally(() => { discovery = undefined })
    return discovery
  }

  function constrain(data: Data) {
    if (data.kind !== 'permission' || data.detail?.length <= DETAIL_LIMIT) return data
    return { ...data, detail: 'Conteúdo muito longo para revisar pelo OTG. Este pedido só pode ser negado aqui.', options: [] }
  }

  function externalId(project: string, agent: string, providerId: string) {
    return 'external-' + digest([project, agent, providerId].join('\u0000')).slice(0, 32)
  }

  function hooks() {
    const sessions = new Map<string, Data>()
    const requests = new Map<string, Pending>()
    if (!config.claudeHooks) return { sessions, requests }
    for (const row of store.hooks()) {
      if (!projects.has(row.project)) continue
      const session = externalId(row.project, 'claude', row.providerId)
      const existing = external.get(session)
      sessions.set(session, { id: session, project: row.project, agent: 'claude', providerId: row.providerId,
        title: existing?.title ?? 'Claude Code no terminal', status: 'aguardando', external: true, hook: true, updated: existing?.updated ?? Date.now() })
      requests.set(row.id, { data: { ...constrain(row.data), session, id: row.id, expiry: row.expiry },
        finish: result => store.resolveHook(row.id, result) })
    }
    return { sessions, requests }
  }

  function allPending() {
    return [...pending.values(), ...hooks().requests.values()]
  }

  function ask(sessionId: string, cancel: AbortSignal, data: Data): Promise<Data> {
    if (cancel.aborted) return Promise.resolve({ cancelled: true })
    const requestId = randomUUID()
    const expiry = Date.now() + pendingHours * 3_600_000
    data = constrain(data)
    store.update(sessionId, 'aguardando')
    return new Promise(resolve => {
      const timer = setTimeout(() => finish({ cancelled: true }), expiry - Date.now())
      const abort = () => finish({ cancelled: true })
      function finish(result: Data) {
        clearTimeout(timer)
        cancel.removeEventListener('abort', abort)
        pending.delete(requestId)
        if (![...pending.values()].some(item => item.data.session === sessionId)) store.update(sessionId, 'em execução')
        resolve(result)
      }
      cancel.addEventListener('abort', abort, { once: true })
      pending.set(requestId, { data: { ...data, id: requestId, session: sessionId, expiry }, finish })
    })
  }

  function decision(data: Data) {
    const pendingId = id(data.pending, 'Pendência')
    const entry = pending.get(pendingId) ?? hooks().requests.get(pendingId)
    if (!entry || entry.data.expiry <= Date.now()) throw new HttpError(409, 'Pendência expirada ou já resolvida.')
    if (data.cancelled === true) {
      entry.finish({ cancelled: true })
      return
    }
    if (entry.data.kind === 'permission') {
      const option = entry.data.options.find((option: Data) => option.id === data.option)
      if (!option) throw new HttpError(400, 'Selecione uma opção de permissão.')
      entry.finish({ option: option.id })
      return
    }
    const answers = object(data.answers)
    const clean = Object.create(null)
    if (entry.data.kind === 'question') {
      for (const question of entry.data.questions) {
        const answer = answers[question.question]
        if (!Object.hasOwn(answers, question.question)) throw new HttpError(400, 'Responda a todas as perguntas.')
        if (Array.isArray(answer) && question.multiSelect && answer.length > 0 && answer.length <= 8) {
          clean[question.question] = answer.map(value => string(value, 'Resposta', 2000))
        } else {
          clean[question.question] = string(answer, 'Resposta', 2000)
        }
      }
    } else {
      const schema = entry.data.schema
      for (const [name, field] of Object.entries<Data>(schema.properties ?? {})) {
        if (!Object.hasOwn(answers, name)) {
          if (schema.required?.includes(name)) throw new HttpError(400, 'Preencha os campos obrigatórios.')
          continue
        }
        const value = answers[name]
        const typeOk = field.type === 'integer' ? Number.isInteger(value)
          : ['number', 'boolean', 'string'].includes(field.type) && typeof value === field.type
        if (!typeOk || (field.enum && !field.enum.includes(value)) || (typeof value === 'string' && value.length > 2000)) {
          throw new HttpError(400, 'Resposta incompatível com a pergunta.')
        }
        clean[name] = value
      }
    }
    entry.finish({ answers: clean })
  }

  async function run(session: Data, input: string, mode: 'normal' | 'resume' | 'fork') {
    const project = projectFor(session.project)
    if (running.has(session.id)) throw new HttpError(409, 'Já há uma execução em andamento. Aguarde a resposta ou interrompa.')
    const cwd = session.cwd ? realDirectory(session.cwd) : project.cwd
    if (!cwd || projectAt(cwd) === undefined) throw new HttpError(409, 'A pasta desta sessão não existe mais no PC.')
    if (session.agent === 'claude') {
      await claudeSdk()
      if (session.providerId && mode !== 'fork') {
        const active = await liveClaude(0)
        if (!active) throw new HttpError(503, 'Não foi possível conferir se este Claude Code já está rodando.')
        if (active.some(row => activeId(row) === session.providerId)) {
          throw new HttpError(409, 'Esta conversa está aberta no terminal do PC. Use “Continuar em cópia” para seguir daqui.')
        }
      }
    }
    if (running.has(session.id)) throw new HttpError(409, 'Já há uma execução em andamento.')
    if (input) store.append(session.id, 'user', input)
    const active: Active = { cancel: new AbortController() }
    running.set(session.id, active)
    store.update(session.id, 'em execução')
    const signal = active.cancel.signal
    const working = (phase: string, label = '') => {
      const current = activity.get(session.id)
      if (current?.phase !== phase || current.label !== label) activity.set(session.id, { phase, label: label.slice(0, 220), since: Date.now() })
    }
    working('starting')
    const grants = grantsFor(session.id)
    const event = (role: string, text: string): number | undefined => {
      if (role === 'assistant') drafts.delete(session.id)
      const seq = store.append(session.id, role, text)
      store.update(session.id, store.get(session.id).status)
      return seq
    }
    const draft = (text: string | null) => {
      if (text) drafts.set(session.id, text.slice(-16_000))
      else drafts.delete(session.id)
    }
    const prompt: Parameters<typeof claudeTurn>[4] = data => ask(session.id, signal, data)
    const provider = (providerId: string) => {
      if (store.get(session.id).providerId !== providerId) store.update(session.id, store.get(session.id).status, providerId)
    }
    const model = typeof session.model === 'string' && session.model ? session.model : undefined
    const effort = typeof session.effort === 'string' && session.effort ? session.effort : undefined
    const toolCallIds = new Map<string, string>()
    const markToolDone = (toolUseId: string) => {
      const subId = toolCallIds.get(toolUseId)
      if (!subId) return
      const doneSet = completedTools.get(session.id) ?? new Set<string>()
      doneSet.add(subId)
      completedTools.set(session.id, doneSet)
    }

    void (async () => {
      let status = 'pronta'
      try {
        if (session.agent === 'codex') {
          store.setApproval(session.id, store.setting('codexPolicy') === 'review' ? 'untrusted' : 'on-request')
          if (input) await codexTurn(cwd, input, session.providerId, signal, prompt, event, provider, store.setting('codexPolicy') || 'default', draft, { activity: working, grants, model, effort })
        } else if (session.agent === 'claude') {
          store.setApproval(session.id,'default')
          if (input) await claudeTurn(cwd, input, session.providerId, active.cancel, prompt, event, provider, store.setting('claudeKey'), {
            draft,
            fork: mode === 'fork',
            activity: working,
            grants,
            model,
            effort,
            onToolUse: (toolUseId, seq) => { if (seq) toolCallIds.set(toolUseId, 'sub-' + seq) },
            onToolDone: markToolDone,
          })
        } else {
          let buffer = ''
          let role = 'assistant'
          const flush = () => { draft(null); event(role, buffer); buffer = '' }
          active.acp = new Acp(cwd, data => { flush(); return prompt(data) }, update => {
            if (['agent_message_chunk', 'user_message_chunk'].includes(update.sessionUpdate) && update.content?.type === 'text') {
              const nextRole = update.sessionUpdate === 'user_message_chunk' ? 'user' : 'assistant'
              if (nextRole !== role) flush()
              role = nextRole
              buffer += update.content.text
              if (role === 'assistant') { draft(buffer); working('writing') }
              if (buffer.length >= 8000) flush()
            } else if (update.sessionUpdate === 'tool_call') {
              const rawTitle = typeof update.title === 'string' ? update.title : typeof update.kind === 'string' ? update.kind : ''
              const rawInput = update.rawInput && typeof update.rawInput === 'object' ? update.rawInput as Data : undefined
              const toolText = rawInput && /^(invoke_subagent|subagent|agent|task)$/i.test(rawTitle.trim())
                ? toolSummary(rawTitle.trim(), rawInput)
                : rawTitle
              if (toolText) {
                flush()
                const seq = event('tool', toolText.slice(0, 220))
                if (typeof update.toolCallId === 'string' && seq) toolCallIds.set(update.toolCallId, 'sub-' + seq)
                working('tool', toolText)
              }
            } else if (update.sessionUpdate === 'agent_thought_chunk' || (update.sessionUpdate === 'tool_call_update' && ['completed', 'failed'].includes(update.status))) {
              if (update.sessionUpdate === 'tool_call_update' && typeof update.toolCallId === 'string') markToolDone(update.toolCallId)
              working('thinking')
            }
          }, grants)
          try {
            const setup = AbortSignal.any([signal, AbortSignal.timeout(10_000)])
            await active.acp.initialize(setup, true)
            const params = { cwd, mcpServers: [] }
            if (session.providerId) {
              const method = mode === 'resume' && active.acp.capabilities.loadSession ? 'session/load' : 'session/resume'
              const resumed = await active.acp.call(method, { ...params, sessionId: session.providerId }, setup)
              if (resumed?.modes?.currentModeId) store.setApproval(session.id,resumed.modes.currentModeId)
              await configureAcpSession(active.acp, session.providerId, resumed, model, effort, setup)
            } else {
              const created = await active.acp.call('session/new', params, setup)
              if (created.modes?.currentModeId) store.setApproval(session.id,created.modes.currentModeId)
              session.providerId = string(created.sessionId, 'ID de sessão ACP', 512)
              provider(session.providerId)
              await configureAcpSession(active.acp, session.providerId, created, model, effort, setup)
            }
            working('thinking')
            if (input) await active.acp.call('session/prompt', {
              sessionId: session.providerId, prompt: [{ type: 'text', text: input }],
            }, signal)
          } finally {
            flush()
            active.acp.close()
          }
        }
      } catch (error) {
        status = signal.aborted ? 'interrompida' : 'erro'
        if (!signal.aborted) event('system', error instanceof Error ? error.message.slice(0, 500) : 'Falha na execução.')
      } finally {
        if (signal.aborted) status = 'interrompida'
        for (const entry of pending.values()) if (entry.data.session === session.id) entry.finish({ cancelled: true })
        drafts.delete(session.id)
        activity.delete(session.id)
        completedTools.delete(session.id)
        running.delete(session.id)
        store.finish(session.id, status)
      }
    })()
  }

  // Boards belong to the GitHub account, so they work without a project; issues need the project's repositories.
  function githubCall(data: Data) {
    return github(data.project === undefined ? homedir() : projectFor(data.project).cwd, data, store.setting('githubToken'), data.project === undefined)
  }

  const subagentCounts = new Map<string, { updated: number; count: number }>()
  function subagentCount(row: Data): number {
    if (running.has(row.id)) return subagentsFor(row.id).length
    const cached = subagentCounts.get(row.id)
    if (cached?.updated === row.updated) return cached!.count
    const count = extractSubagents(store.toolMessages(row.id) as any, false).length
    subagentCounts.set(row.id, { updated: row.updated, count })
    return count
  }

  function subagentsFor(sessionId: string, messages?: Data[]): SubagentInfo[] {
    const isRunning = running.has(sessionId)
    const rows = messages ?? (store.hasToolMessages(sessionId) ? store.messages(sessionId) : [])
    const extracted = extractSubagents(rows, isRunning)
    const doneIds = completedTools.get(sessionId)
    if (!isRunning || !doneIds?.size) return extracted
    return extracted.map(item => doneIds.has(item.id) ? { ...item, status: 'done' } : item)
  }

  function decorate(row: Data, includeSubagents = false, messages?: Data[]) {
    const isRunning = running.has(row.id)
    const state = activity.get(row.id) ?? (isRunning ? { phase: 'starting', label: '', since: row.updated || Date.now() } : undefined)
    const subagents = includeSubagents ? subagentsFor(row.id, messages) : []
    return {
      ...row,
      model: row.model ?? null,
      effort: row.effort ?? null,
      state: sessionState(String(row.status), isRunning),
      subagentsCount: includeSubagents ? subagents.length : subagentCount(row),
      ...(includeSubagents ? { subagents } : {}),
      ...(state ? { activity: state } : {}),
    }
  }

  function pendingView(data: Data, brief: boolean) {
    const title = String(data.title ?? data.questions?.[0]?.question ?? 'Pergunta')
    if (!brief || data.kind !== 'permission' || typeof data.detail !== 'string' || data.detail.length <= 1200) return { ...data, title }
    return { ...data, title, detail: data.detail.slice(0, 1200) + '\n…' }
  }

  function serialized(body: Data, request: Request) {
    return digest(JSON.stringify([request.path, body]))
  }

  const inFlight = new Map<string, { fingerprint: string; result: Promise<Reply> }>()

  async function mutate(request: Request): Promise<Reply> {
    const data = object(request.body)
    if (request.path === '/v1/settings') {
      const key = String(data.key)
      if (!['geminiKey','openaiKey','claudeKey','githubToken','voiceKind','voiceModel','codexPolicy'].includes(key) || typeof data.value !== 'string' || data.value.length > 4096) throw new HttpError(400,'Configuração inválida.')
      if (key === 'voiceKind' && !['gemini','openai'].includes(data.value)) throw new HttpError(400,'Provedor inválido.')
      if (key === 'codexPolicy' && !['review','default'].includes(data.value)) throw new HttpError(400,'Política inválida.')
      store.configure(key, data.value.trim())
      return reply({ ok: true })
    }
    if (request.path === '/v1/github') return reply(await githubCall(data))
    if (request.path === '/v1/start') {
      const project = projectFor(data.project)
      const agent = string(data.agent, 'Agente')
      if (!['claude', 'codex', 'antigravity'].includes(agent)) throw new HttpError(400, 'Agente desconhecido.')
      const input = data.text ? string(data.text, 'Mensagem', 32_000) : ''
      const { model, effort } = parseExecutionOptions(data)
      if (agent === 'claude') await claudeSdk()
      const session = store.create(project.id, agent, input.slice(0, 100) || (agent === 'claude' ? 'Claude Code' : agent === 'codex' ? 'Codex' : 'Antigravity'))
      if (model !== undefined || effort !== undefined) store.setExecutionOptions(session.id, model ?? null, effort ?? null)
      await run(store.get(session.id), input, 'normal')
      return reply({ session: decorate(store.get(session.id)) }, 201)
    }
    if (request.path === '/v1/resume') {
      const sessionId = id(data.session, 'Sessão')
      const { model, effort, hasModel, hasEffort } = parseExecutionOptions(data)
      await discover()
      let original = external.get(sessionId) ?? hooks().sessions.get(sessionId)
      if (!original) {
        await discover(true)
        original = external.get(sessionId) ?? hooks().sessions.get(sessionId)
      }
      if (!original) throw new HttpError(404, 'Histórico local não encontrado.')
      const fork = data.fork === true && original.agent === 'claude'
      const liveHere = hooks().sessions.has(original.id) || original.status === 'ativa fora do OTG'
      if (liveHere && !fork) {
        throw new HttpError(409, original.agent === 'claude'
          ? 'Esta conversa está aberta no terminal do PC. Use “Continuar em cópia” para seguir daqui.'
          : 'Esta sessão já está rodando fora do OTG.')
      }
      if (!fork && original.status === 'atividade desconhecida') {
        if (data.closedOnPc !== true) throw new HttpError(409, 'Confirme que a sessão original foi encerrada no PC.')
        if (original.agent === 'claude' && !(await liveClaude(0))) throw new HttpError(503, 'O Claude Code não conseguiu verificar o estado da sessão.')
      }
      const input = data.text ? string(data.text, 'Mensagem', 32_000) : ''
      const history = original.agent === 'antigravity' ? [] : await transcript(original)
      const existing = fork ? undefined : store.list().find(row => row.agent === original.agent && row.providerId === original.providerId)
      const session = existing || store.create(original.project, original.agent, (fork ? 'Cópia · ' : '') + original.title, original.providerId, original.cwd ?? null)
      if (!existing) for (const entry of history) store.append(session.id, String(entry.role), String(entry.text), null)
      if (hasModel || hasEffort) {
        store.setExecutionOptions(
          session.id,
          hasModel ? (model ?? null) : (session.model ?? null),
          hasEffort ? (effort ?? null) : (session.effort ?? null),
        )
      }
      const fresh = store.get(session.id)
      if (!existing || input) await run(fresh, input, fork ? 'fork' : 'resume')
      publish(live.rows)
      return reply({ session: decorate(store.get(session.id)) })
    }
    if (request.path === '/v1/message') {
      const session = store.get(id(data.session, 'Sessão'))
      const text = string(data.text, 'Mensagem', 32_000)
      const { model, effort, hasModel, hasEffort } = parseExecutionOptions(data)
      if (hasModel || hasEffort) {
        store.setExecutionOptions(
          session.id,
          hasModel ? (model ?? null) : (session.model ?? null),
          hasEffort ? (effort ?? null) : (session.effort ?? null),
        )
      }
      await run(store.get(session.id), text, 'normal')
      return reply({ session: decorate(store.get(session.id)) }, 202)
    }
    if (request.path === '/v1/decision') {
      decision(data)
      return reply({ ok: true })
    }
    if (request.path === '/v1/interrupt') {
      const session = store.get(id(data.session, 'Sessão'))
      const active = running.get(session.id)
      if (!active) throw new HttpError(409, 'A sessão não está em execução.')
      if (session.providerId) active.acp?.notify('session/cancel', { sessionId: session.providerId })
      active.cancel.abort()
      return reply({ ok: true }, 202)
    }
    throw new HttpError(404, 'Operação inexistente.')
  }

  async function handle(request: Request, authenticatedByRelay = false): Promise<Reply> {
    try {
      if (request.method === 'GET' && request.path === '/health') return reply({ ok: true })
      if (request.method === 'GET' && request.path === '/v1/access') return reply({ passwordLogin: false })
      if (request.method === 'POST' && request.path === '/v1/pair') {
        const body = object(request.body)
        return reply({ token: store.pair(string(body.code, 'Código', 100), string(body.name, 'Dispositivo', 100)), machine })
      }
      if (!authenticatedByRelay && !store.authorized(request.token)) throw new HttpError(401, 'Dispositivo não pareado.')
      if (request.method === 'GET' && request.path === '/v1/runtime') return reply(await runtime.inspect())
      if (request.method === 'GET' && request.path === '/v1/dns') return reply(await dns.status())
      if (request.method === 'GET' && request.path === '/v1/inventory') {
        const refreshing = discover()
        const [agents] = await Promise.all([
          detectAgents(),
          discoveryAt ? Promise.resolve() : refreshing,
        ])
        const externalSessions = [...new Map([...external, ...hooks().sessions]).values()]
          .filter(row => projects.has(row.project))
          .map(row => ({
            ...row,
            model: row.model ?? null,
            effort: row.effort ?? null,
            state: row.live === 'waiting' ? 'waiting_input' : sessionState(String(row.status), row.live === 'busy'),
            subagentsCount: 0,
          }))
        const known = [...store.list().filter(row => projects.has(row.project)), ...externalSessions] as Data[]
        const waitingIds = new Set(allPending().map(({ data }) => data.session))
        const rank = (row: Data) => waitingIds.has(row.id) ? 2 : running.has(row.id) || row.live ? 1 : 0
        const sessions = known.sort((a, b) => rank(b) - rank(a) || Number(b.updated) - Number(a.updated)).slice(0, INVENTORY_LIMIT)
          .map(row => row.external ? row : decorate(row))
        return reply({
          sessionsTotal: known.length,
          machine, settings: { codexPolicy: store.setting('codexPolicy') || 'default', voiceKind: store.setting('voiceKind') || config.voice?.kind, voiceModel: store.setting('voiceModel') || config.voice?.model,
            configured: ['geminiKey','openaiKey','claudeKey','githubToken'].filter(key => store.setting(key)) }, discovering: Boolean(discovery), now: Date.now(),
          agents,
          projects: [...projects.values()].map(({ id, name }) => ({ id, name, repos: repos.get(id) ?? [] })),
          sessions,
          pending: allPending().map(({ data }) => pendingView(data, true)),
        })
      }
      const detailRoute=/^\/v1\/sessions\/([a-z0-9._-]+)(?:\/before\/(\d{1,10}))?$/i.exec(request.path)
      if(request.method==='GET' && detailRoute){
        const [,sessionId,cursor]=detailRoute
        const externalSession = hooks().sessions.get(sessionId) ?? external.get(sessionId)
        const rawSession = externalSession ?? store.get(sessionId)
        projectFor(rawSession.project)
        const transcriptRows = await transcript(rawSession)
        const extSubagents = externalSession ? extractSubagents(transcriptRows, false) : undefined
        const session = externalSession
          ? {
              ...externalSession,
              model: externalSession.model ?? null,
              effort: externalSession.effort ?? null,
              state: externalSession.live === 'waiting' ? 'waiting_input' : sessionState(String(externalSession.status), externalSession.live === 'busy'),
              subagents: extSubagents,
              subagentsCount: extSubagents!.length,
            }
          : decorate(rawSession, true, transcriptRows)
        const chunks=[]
        for(const row of transcriptRows){
          const text=String(row.text)
          for(let start=0;start<text.length;start+=4000)chunks.push({role:row.role,text:text.slice(start,start+4000),...(start?{part:true}:{}),...(row.at?{at:row.at}:{})})
        }
        const end=Math.min(chunks.length,cursor===undefined?chunks.length:Number(cursor))
        let start=end,bytes=0
        while(start>0 && end-start<40){
          const size=Buffer.byteLength(JSON.stringify(chunks[start-1]))
          if(bytes+size>40000)break
          bytes+=size;start--
        }
        return reply({session,messages:chunks.slice(start,end),before:start||null,running:running.has(sessionId),draft:drafts.get(sessionId) ?? null,now:Date.now(),
          activity:activity.get(sessionId) ?? null,pending:allPending().filter(item=>item.data.session===sessionId).map(item=>pendingView(item.data,false))})
      }
      if (request.method !== 'POST') throw new HttpError(404, 'Operação inexistente.')
      const data = object(request.body)
      if (request.path === '/v1/runtime') return reply(await runtime.action(data))
      if (request.path === '/v1/dns') return reply(await dns.action(data))
      if (request.path === '/v1/github' && ['issues','boards','cards'].includes(data.action)) return reply(await githubCall(data))
      if (request.path === '/v1/command') {
        const kind = store.setting('voiceKind') || config.voice?.kind
        const model = store.setting('voiceModel') || config.voice?.model
        return reply(await interpret(kind && model ? { kind, model, apiKey: store.setting(kind + 'Key') } : undefined, string(data.text, 'Comando', 4000)))
      }
      if (request.path === '/v1/revoke') {
        store.revoke(request.token)
        return reply({ ok: true })
      }
      const key = digest(request.token + ':' + id(request.requestId, 'ID da operação'))
      const fingerprint = serialized(data, request)
      // A client that lost the answer repeats the same ID while the first attempt may still be running.
      const repeated = inFlight.get(key)
      if (repeated?.fingerprint === fingerprint) return await repeated.result
      const previous = store.reserve(key, fingerprint)
      if (previous) return previous
      const result = mutate(request).catch(errorReply).then(answer => { store.complete(key, answer); return answer })
      inFlight.set(key, { fingerprint, result })
      try { return await result } finally { inFlight.delete(key) }
    } catch (error) {
      return errorReply(error)
    }
  }

  return { handle, projectAt, close: () => { closed = true; for (const active of running.values()) active.cancel.abort(); runtime.close(); dns.close() } }
}
