import { codexHistory, codexMessages, codexTurn } from './codex.ts'
import { github, repositories } from './integrations.ts'
import { homedir, tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { realpathSync, statSync } from 'node:fs'
import { join, sep } from 'node:path'
import {
  Acp, activeClaude, antigravityMessages, antigravityHistory, claudeMessages, claudeSdk, claudeTurn,
  configureAcpMode, configureAcpSession, detectAgents, extractSubagents, toolSummary, type Grants, type Project, type SubagentInfo,
} from './agents.ts'
import { digest, errorReply, HttpError, id, object, reply, string, type Data, type Request, type Reply } from './common.ts'
import { Store } from './store.ts'
import { interpret } from './voice.ts'
import { createRuntime } from './runtime.ts'
import { createDns } from './dns.ts'
import { EventHub, eventStream } from './events.ts'
import { acpTool, todosFrom, type Tool } from './messages.ts'
import { acpContent, claudeContent, createUploads, withPaths, type LocalAttachment } from './uploads.ts'
import { branchOf, files, gitAction } from './workspace.ts'
import { createTerminals } from './terminal.ts'
import { transcribe } from './voice.ts'
import { decide, type Policy } from './policy.ts'
import { findRepositories } from './repos.ts'

type Pending = { data: Data; finish: (result: Data) => void }
type Active = { cancel: AbortController; acp?: Acp }

const PENDING_HOURS = 12
const INVENTORY_LIMIT = 500
const DETAIL_LIMIT = 120_000

const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max'])
const MODES = new Set(['default', 'acceptEdits', 'plan', 'auto'])
const RESTARTED = 'O serviço do OTG reiniciou no meio do turno anterior. Confira o estado atual dos arquivos e continue de onde parou.'

/** What the automation adds to a session it starts. Nothing here can come from a remote client. */
export type TurnExtras = { env?: NodeJS.ProcessEnv; mcp?: { name: string; url: string; token: string }; disallowedTools?: string[]; trustedCwd?: boolean; policy?: Policy }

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
  // Every repository below the configured folders is a project too, so a session or a card can start in any of them.
  function registerRepositories() {
    if (config.autoProjects === false) return
    const known = new Set([...projects.values()].map(project => project.cwd))
    for (const found of findRepositories([...known])) if (!known.has(found.cwd) && !projects.has(found.id)) projects.set(found.id, found)
  }
  registerRepositories()
  if (config.voice && (!['gemini', 'openai'].includes(config.voice.kind) || !/^[a-z0-9._-]+$/i.test(config.voice.model))) {
    throw new Error('Configure o provedor e o modelo de comandos.')
  }
  const pendingHours = Number(config.pendingHours ?? PENDING_HOURS)
  if (!(pendingHours > 0 && pendingHours <= 168)) throw new Error('pendingHours deve ficar entre 0 e 168.')
  const machine = { id: id(config.id, 'Máquina'), name: string(config.name, 'Nome') }
  const runtime = createRuntime(projects, config)
  const dns = createDns(store)
  const running = new Map<string, Active>()
  const hub = new EventHub()
  let remoteWatchers = false
  let localWatchers = 0
  const watched = () => remoteWatchers || localWatchers > 0
  const extras = new Map<string, TurnExtras>()
  const sendNext = new Set<string>()
  const stateFolder = config.database && config.database !== ':memory:' ? join(String(config.database) + '.anexos') : join(tmpdir(), 'otg-anexos-' + process.pid)
  const uploads = createUploads(store, stateFolder, row => hub.publish('upload', row))
  const terminals = createTerminals((type, data) => { if (watched()) hub.publish(type, data) })
  const finished = new Set<(session: Data) => void>()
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

  const interrupted = store.recover()
  const touched = new Set<string>()
  let touching: NodeJS.Timeout | undefined
  store.onSession = id => {
    touched.add(id)
    touching ??= setTimeout(() => {
      touching = undefined
      const ids = [...touched]
      touched.clear()
      if (closed) return
      for (const id of ids) try { hub.publish('session', { session: decorate(store.get(id)) }) } catch { /* Removed meanwhile. */ }
    }, 40)
  }
  store.onMessage = (session, message, updated) => { hub.publish(updated ? 'message.update' : 'message', { session, message }) }

  // Drafts change many times per second; clients get only what was added, at most every 80 ms.
  const shownDrafts = new Map<string, string>()
  const draftTimers = new Map<string, NodeJS.Timeout>()
  function publishDraft(session: string) {
    if (draftTimers.has(session)) return
    draftTimers.set(session, setTimeout(() => {
      draftTimers.delete(session)
      const before = shownDrafts.get(session) ?? '', after = drafts.get(session) ?? ''
      if (before === after) return
      if (after) shownDrafts.set(session, after)
      else shownDrafts.delete(session)
      const offset = before && after.startsWith(before) ? before.length : 0
      if (watched()) hub.publish('draft', { session, offset, text: after.slice(offset) })
    }, 80))
  }
  function setDraft(session: string, text: string | null) {
    if (text) drafts.set(session, text.slice(-64_000))
    else drafts.delete(session)
    publishDraft(session)
  }
  function setActivity(session: string, value: Data | null) {
    if (value) activity.set(session, value)
    else activity.delete(session)
    hub.publish('activity', { session, activity: value })
  }
  const queueView = (session: string) => store.queue(session).map(({ position: _position, ...row }) => row)
  const publishQueue = (session: string) => { hub.publish('queue', { session, queue: queueView(session) }) }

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
      for (const row of await antigravityHistory()) {
        const project = projectAt(row.cwd)
        if (project) record(next, project, 'antigravity', row, 'atividade desconhecida')
      }
      agy = next
      agyAt = Date.now()
      if (!closed) publish(live.rows)
    })().catch(() => { agyAt = Date.now() }).finally(() => { agyRunning = false })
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
    const before = external
    external = new Map([...next].filter(([, row]) => !owned.has(row.agent + ':' + row.providerId)))
    const active = (row?: Data) => Boolean(row?.live)
    for (const [key, row] of external) {
      const old = before.get(key)
      if ((active(row) || active(old)) && (old?.live !== row.live || old?.status !== row.status || old?.title !== row.title)) hub.publish('session', { session: externalView(row) })
    }
    for (const [key, row] of before) if (active(row) && !external.has(key)) hub.publish('session.removed', { id: key })
  }

  function externalView(row: Data) {
    return {
      ...row, model: row.model ?? null, effort: row.effort ?? null, archived: false, pinned: false, mode: null,
      state: row.live === 'waiting' ? 'waiting_input' : sessionState(String(row.status), row.live === 'busy'), subagentsCount: 0,
    }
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
        hub.publish('pending.done', { id: requestId, session: sessionId })
        if (![...pending.values()].some(item => item.data.session === sessionId)) store.update(sessionId, 'em execução')
        resolve(result)
      }
      cancel.addEventListener('abort', abort, { once: true })
      const entry = { data: { ...data, id: requestId, session: sessionId, expiry }, finish }
      pending.set(requestId, entry)
      hub.publish('pending', { pending: pendingView(entry.data, true) })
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

  async function run(session: Data, input: string, mode: 'normal' | 'resume' | 'fork', attachments: LocalAttachment[] = []) {
    const project = projectFor(session.project)
    if (running.has(session.id)) throw new HttpError(409, 'Já há uma execução em andamento. Aguarde a resposta ou interrompa.')
    const cwd = session.cwd ? realDirectory(session.cwd) : project.cwd
    const extra = extras.get(session.id) ?? {}
    if (!cwd || (!extra.trustedCwd && !session.card && projectAt(cwd) === undefined)) throw new HttpError(409, 'A pasta desta sessão não existe mais no PC.')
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
    if (!input && attachments.length) input = 'Veja os anexos.'
    if (input) store.append(session.id, 'user', input, Date.now(), attachments.length ? { attachments: attachments.map(({ path: _path, ...item }) => item) } : undefined)
    // A new session gets its name from the first message.
    const active: Active = { cancel: new AbortController() }
    running.set(session.id, active)
    store.update(session.id, 'em execução')
    const signal = active.cancel.signal
    const working = (phase: string, label = '') => {
      const current = activity.get(session.id)
      if (current?.phase !== phase || current.label !== label.slice(0, 220)) setActivity(session.id, { phase, label: label.slice(0, 220), since: Date.now() })
    }
    working('starting')
    const grants = grantsFor(session.id)
    const event = (role: string, text: string, data?: Data): number | undefined => {
      if (role === 'assistant') setDraft(session.id, null)
      let seq: number | undefined
      // While shutting down, the last text is kept if the database is still open.
      try { seq = store.append(session.id, role, text, Date.now(), data) } catch (error) { if (!closed) throw error; return undefined }
      if (closed) return seq
      store.update(session.id, store.get(session.id).status)
      return seq
    }
    const draft = (text: string | null) => setDraft(session.id, text)
    const env = extra.env
    // Antigravity has no automatic mode; for cards the policy answers what is left to ask.
    const chosenMode = extra.policy && session.agent === 'antigravity' ? (extra.policy === 'build' ? 'acceptEdits' : 'plan') : typeof session.mode === 'string' ? session.mode : undefined
    const todos = (list: Data[]) => store.patch(session.id, { todos: JSON.stringify(list) })
    const turnStart = store.usageOf(session.id)
    const usage = ({ turn, ...next }: Data) => {
      const saved = store.usageOf(session.id)
      const total = (name: string) => (turnStart[name] ?? 0) + (next[name] ?? 0)
      const merged = turn ? { ...saved, ...next, inputTokens: total('inputTokens'), outputTokens: total('outputTokens'), costUsd: total('costUsd') } : { ...saved, ...next }
      store.patch(session.id, { usage: JSON.stringify(merged) })
      hub.publish('usage', { session: session.id, usage: merged })
    }
    const prompt: Parameters<typeof claudeTurn>[4] = async data => (extra.policy && decide(extra.policy, data, extra.mcp?.name, cwd)) || ask(session.id, signal, data)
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
          if (input) await codexTurn(cwd, withPaths(input, attachments), session.providerId, signal, prompt, event, provider, store.setting('codexPolicy') || 'default', draft, { activity: working, grants, model, effort })
        } else if (session.agent === 'claude') {
          store.setApproval(session.id,'default')
          if (input) await claudeTurn(cwd, input, session.providerId, active.cancel, prompt, event, provider, store.setting('claudeKey'), {
            draft,
            content: await claudeContent(input, attachments, transcriber()),
            mode: chosenMode,
            onMode: next => store.patch(session.id, { mode: next }),
            onToolUpdate: (sequence, tool) => store.updateMessage(session.id, sequence, { tool }),
            todos,
            usage,
            env,
            disallowedTools: extra.disallowedTools,
            isolated: extra.policy !== undefined,
            mcpServers: extra.mcp ? { [extra.mcp.name]: { type: 'http', url: extra.mcp.url, headers: { Authorization: 'Bearer ' + extra.mcp.token } } } : undefined,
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
          // Loading a saved session replays it; those updates are already in this conversation.
          let replaying = false
          const tools = new Map<string, { sequence: number; tool: Tool }>()
          const flush = () => { draft(null); event(role, buffer); buffer = '' }
          active.acp = new Acp(cwd, data => { flush(); return prompt(data) }, update => {
            if (replaying) return
            if (update.sessionUpdate === 'plan') { const list = todosFrom(update.entries); if (list) todos(list) }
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
                const tool = acpTool(update)
                const seq = event('tool', toolText.slice(0, 220), { tool })
                if (seq && tool.id && tool.state === 'running') tools.set(tool.id, { sequence: seq, tool })
                if (typeof update.toolCallId === 'string' && seq) toolCallIds.set(update.toolCallId, 'sub-' + seq)
                working('tool', toolText)
              }
            } else if (update.sessionUpdate === 'tool_call_update' && tools.has(String(update.toolCallId))) {
              const open = tools.get(String(update.toolCallId))!
              open.tool = acpTool(update, open.tool)
              if (open.tool.state !== 'running') {
                tools.delete(open.tool.id)
                markToolDone(open.tool.id)
                store.updateMessage(session.id, open.sequence, { tool: open.tool })
                working('thinking')
              }
            } else if (update.sessionUpdate === 'agent_thought_chunk' || (update.sessionUpdate === 'tool_call_update' && ['completed', 'failed'].includes(update.status))) {
              if (update.sessionUpdate === 'tool_call_update' && typeof update.toolCallId === 'string') markToolDone(update.toolCallId)
              working('thinking')
            }
          }, grants, env)
          try {
            const setup = AbortSignal.any([signal, AbortSignal.timeout(10_000)])
            await active.acp.initialize(setup, true)
            const params = { cwd, mcpServers: extra.mcp ? [{ type: 'http', name: extra.mcp.name, url: extra.mcp.url, headers: [{ name: 'Authorization', value: 'Bearer ' + extra.mcp.token }] }] : [] }
            if (session.providerId) {
              const method = mode === 'resume' && active.acp.capabilities.loadSession ? 'session/load' : 'session/resume'
              replaying = method === 'session/load' && store.hasMessages(session.id)
              const resumed = await active.acp.call(method, { ...params, sessionId: session.providerId }, setup).finally(() => { replaying = false })
              if (resumed?.modes?.currentModeId) store.setApproval(session.id,resumed.modes.currentModeId)
              await configureAcpSession(active.acp, session.providerId, resumed, model, effort, setup)
              await configureAcpMode(active.acp, session.providerId, resumed, chosenMode, setup)
            } else {
              const created = await active.acp.call('session/new', params, setup)
              if (created.modes?.currentModeId) store.setApproval(session.id,created.modes.currentModeId)
              session.providerId = string(created.sessionId, 'ID de sessão ACP', 512)
              provider(session.providerId)
              await configureAcpSession(active.acp, session.providerId, created, model, effort, setup)
              await configureAcpMode(active.acp, session.providerId, created, chosenMode, setup)
            }
            working('thinking')
            if (input) await active.acp.call('session/prompt', {
              sessionId: session.providerId, prompt: acpContent(input, attachments, active.acp.capabilities.promptCapabilities),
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
        // Left as running on purpose: the next start finds the cut turn and continues it.
        if (closed) return
        if (signal.aborted) status = 'interrompida'
        for (const entry of pending.values()) if (entry.data.session === session.id) entry.finish({ cancelled: true })
        setDraft(session.id, null)
        setActivity(session.id, null)
        completedTools.delete(session.id)
        running.delete(session.id)
        store.finish(session.id, status)
        const forced = sendNext.delete(session.id)
        // After an error or a stop the queue waits for the person, unless they asked to send the next one now.
        if (!closed && (status === 'pronta' || forced)) await pump(session.id)
        const row = store.get(session.id)
        if (!running.has(session.id)) for (const listener of [...finished]) listener(row)
      }
    })()
  }

  async function pump(sessionId: string) {
    const next = store.queue(sessionId)[0]
    if (!next || running.has(sessionId)) return
    store.dequeue(sessionId, next.id)
    publishQueue(sessionId)
    try {
      await run(store.get(sessionId), next.text, 'normal', uploads.use(next.attachments.map((item: Data) => item.id)))
    } catch (error) {
      store.append(sessionId, 'system', 'Uma mensagem da fila não foi enviada: ' + (error instanceof Error ? error.message.slice(0, 300) : 'falha desconhecida') + '\n\n' + next.text)
    }
  }

  function transcriber() {
    const kind = store.setting('transcription')
    const key = kind ? store.setting(kind + 'Key') : undefined
    return kind && key ? (item: LocalAttachment) => transcribe(kind, key, item, kind === 'gemini' && store.setting('voiceKind') === 'gemini' ? store.setting('voiceModel') : undefined) : undefined
  }

  // Turns cut by a restart continue on their own, at most once every ten minutes per conversation.
  function resumeInterrupted() {
    if (store.setting('autoResume') === 'off') return
    for (const row of interrupted) {
      const name = 'resumed:' + row.id
      if (!row.providerId || row.card || !projects.has(row.project) || Date.now() - Number(store.setting(name) ?? 0) < 600_000) continue
      store.configure(name, String(Date.now()))
      void run(store.get(row.id), RESTARTED, 'normal').catch(() => {})
    }
  }

  function folderOf(target: unknown): string {
    const data = object(target)
    if (data.session === undefined) return projectFor(data.project).cwd
    const sessionId = id(data.session, 'Sessão')
    const row = external.get(sessionId) ?? hooks().sessions.get(sessionId) ?? store.get(sessionId)
    const cwd = row.cwd ? realDirectory(row.cwd) : projectFor(row.project).cwd
    if (!cwd) throw new HttpError(409, 'A pasta desta sessão não existe mais no PC.')
    return cwd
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
    const extracted = extractSubagents(rows as { role: string; text: string }[], isRunning)
    const doneIds = completedTools.get(sessionId)
    if (!isRunning || !doneIds?.size) return extracted
    return extracted.map(item => doneIds.has(item.id) ? { ...item, status: 'done' } : item)
  }

  function decorate(row: Data, includeSubagents = false, messages?: Data[]) {
    const isRunning = running.has(row.id)
    const state = activity.get(row.id) ?? (isRunning ? { phase: 'starting', label: '', since: row.updated || Date.now() } : undefined)
    const subagents = includeSubagents ? subagentsFor(row.id, messages) : []
    const { usage: _usage, todos: _todos, ...visible } = row
    return {
      ...visible,
      archived: Boolean(row.archived),
      pinned: Boolean(row.pinned),
      card: row.card ?? null,
      queued: store.queue(row.id).length,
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

  function stop(sessionId: string, active: Active) {
    const providerId = store.get(sessionId).providerId
    if (providerId) active.acp?.notify('session/cancel', { sessionId: providerId })
    active.cancel.abort()
  }

  async function pumpIfIdle(sessionId: string) {
    if (!running.has(sessionId) && store.get(sessionId).status === 'pronta') await pump(sessionId)
  }

  function parseMode(data: Data): string | undefined {
    if (data.mode === undefined || data.mode === null) return undefined
    if (!MODES.has(data.mode)) throw new HttpError(400, 'Modo inválido.')
    return data.mode
  }

  const inFlight = new Map<string, { fingerprint: string; result: Promise<Reply> }>()

  async function mutate(request: Request): Promise<Reply> {
    const data = object(request.body)
    if (request.path === '/v1/settings') {
      const key = String(data.key)
      if (!['geminiKey','openaiKey','claudeKey','githubToken','voiceKind','voiceModel','codexPolicy','transcription','autoResume'].includes(key) || typeof data.value !== 'string' || data.value.length > 4096) throw new HttpError(400,'Configuração inválida.')
      if (key === 'voiceKind' && !['gemini','openai'].includes(data.value)) throw new HttpError(400,'Provedor inválido.')
      if (key === 'transcription' && !['', 'off', 'gemini', 'openai'].includes(data.value)) throw new HttpError(400, 'Transcrição inválida.')
      if (key === 'autoResume' && !['on', 'off'].includes(data.value)) throw new HttpError(400, 'Opção inválida.')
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
      const attachments = uploads.use(data.attachments)
      const mode = parseMode(data)
      const { model, effort } = parseExecutionOptions(data)
      if (agent === 'claude') await claudeSdk()
      const session = store.create(project.id, agent, input.slice(0, 100) || (agent === 'claude' ? 'Claude Code' : agent === 'codex' ? 'Codex' : 'Antigravity'))
      if (model !== undefined || effort !== undefined) store.setExecutionOptions(session.id, model ?? null, effort ?? null)
      if (mode) store.patch(session.id, { mode })
      await run(store.get(session.id), input, 'normal', attachments)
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
      const session: Data = existing || store.create(original.project, original.agent, (fork ? 'Cópia · ' : '') + original.title, original.providerId, original.cwd ?? null)
      if (!existing) for (const entry of history as Data[]) store.append(session.id, String(entry.role), String(entry.text), entry.at ?? null, entry.tool ? { tool: entry.tool } : undefined)
      if (hasModel || hasEffort) {
        store.setExecutionOptions(
          session.id,
          hasModel ? (model ?? null) : (session.model ?? null),
          hasEffort ? (effort ?? null) : (session.effort ?? null),
        )
      }
      const mode = parseMode(data)
      if (mode) store.patch(session.id, { mode })
      const attachments = uploads.use(data.attachments)
      const fresh = store.get(session.id)
      if (!existing || input || attachments.length) await run(fresh, input, fork ? 'fork' : 'resume', attachments)
      publish(live.rows)
      return reply({ session: decorate(store.get(session.id)) })
    }
    if (request.path === '/v1/message') {
      const session = store.get(id(data.session, 'Sessão'))
      const attachments = uploads.use(data.attachments)
      const text = attachments.length && !data.text ? '' : string(data.text, 'Mensagem', 32_000)
      const mode = parseMode(data)
      if (mode) store.patch(session.id, { mode })
      const { model, effort, hasModel, hasEffort } = parseExecutionOptions(data)
      if (hasModel || hasEffort) {
        store.setExecutionOptions(
          session.id,
          hasModel ? (model ?? null) : (session.model ?? null),
          hasEffort ? (effort ?? null) : (session.effort ?? null),
        )
      }
      const active = running.get(session.id)
      if (active) {
        store.enqueue(session.id, text, attachments.map(({ path: _path, ...item }) => item), data.now === true)
        publishQueue(session.id)
        if (data.now === true) {
          sendNext.add(session.id)
          stop(session.id, active)
        }
        return reply({ session: decorate(store.get(session.id)), queued: true }, 202)
      }
      await run(store.get(session.id), text, 'normal', attachments)
      return reply({ session: decorate(store.get(session.id)) }, 202)
    }
    if (request.path === '/v1/queue') {
      const session = store.get(id(data.session, 'Sessão'))
      const item = id(data.id, 'Mensagem da fila')
      const done = data.action === 'remove' ? store.dequeue(session.id, item)
        : data.action === 'edit' ? store.editQueue(session.id, item, string(data.text, 'Mensagem', 32_000))
        : data.action === 'move' ? store.moveQueue(session.id, item, data.before === undefined || data.before === null ? undefined : id(data.before))
        : undefined
      if (done === undefined) throw new HttpError(400, 'Ação de fila desconhecida.')
      if (!done) throw new HttpError(409, 'Esta mensagem já saiu da fila.')
      publishQueue(session.id)
      if (data.action !== 'remove') void pumpIfIdle(session.id)
      return reply({ queue: queueView(session.id) })
    }
    if (request.path === '/v1/session') {
      const session = store.get(id(data.session, 'Sessão'))
      if (data.action === 'rename') store.patch(session.id, { title: string(data.title, 'Título', 240).trim() })
      else if (data.action === 'archive' || data.action === 'unarchive') store.patch(session.id, { archived: data.action === 'archive' ? 1 : 0 })
      else if (data.action === 'pin' || data.action === 'unpin') store.patch(session.id, { pinned: data.action === 'pin' ? 1 : 0 })
      else throw new HttpError(400, 'Ação de sessão desconhecida.')
      return reply({ session: decorate(store.get(session.id)) })
    }
    if (request.path === '/v1/git') return reply(await gitAction(folderOf(data.target), data))
    if (request.path === '/v1/files') return reply(files(folderOf(data.target), data))
    if (request.path === '/v1/devices') {
      if (!request.elevated) throw new HttpError(403, 'Confirme a senha do console para gerenciar os aparelhos.')
      // A phone that signed in with the password gets its own revocable credential, so it keeps working after the login ends.
      if (data.action === 'create') {
        const token = store.pair(store.issuePairing(), string(data.name, 'Nome do aparelho', 100))
        return reply({ token, id: digest(token), machine }, 201)
      }
      const hash = String(data.device ?? '')
      if (data.action === 'terminal' && store.allowTerminal(hash, data.allowed === true)) return reply({ ok: true })
      if (data.action === 'revoke' && store.revokeHash(hash)) return reply({ ok: true })
      throw new HttpError(404, 'Aparelho não encontrado.')
    }
    if (request.path === '/v1/decision') {
      decision(data)
      return reply({ ok: true })
    }
    if (request.path === '/v1/interrupt') {
      const session = store.get(id(data.session, 'Sessão'))
      const active = running.get(session.id)
      if (!active) throw new HttpError(409, 'A sessão não está em execução.')
      stop(session.id, active)
      return reply({ ok: true }, 202)
    }
    throw new HttpError(404, 'Operação inexistente.')
  }

  async function fullDetail(row: Data, isExternal: boolean, before: string | undefined): Promise<Data> {
    if (before !== undefined && !/^\d{1,15}$/.test(before)) throw new HttpError(400, 'Página inválida.')
    const end = before === undefined ? undefined : Number(before)
    let messages: Data[], older: boolean
    if (isExternal) {
      const all = (await transcript(row) as Data[]).map((message, index) => ({ at: null, ...message, sequence: index + 1 }))
      const until = end === undefined ? all : all.filter(message => message.sequence < end)
      messages = until.slice(-60)
      older = until.length > messages.length
    } else {
      messages = store.page(row.id, end, 61)
      older = messages.length > 60
      if (older) messages = messages.slice(1)
    }
    // A page never grows past what a phone can load at once.
    let size = 0, first = messages.length
    while (first > 0 && (size += JSON.stringify(messages[first - 1]).length) < 1_500_000) first--
    if (first === messages.length && first > 0) first--
    if (first > 0) { messages = messages.slice(first); older = true }
    const cwd = row.cwd ?? projects.get(row.project)?.cwd ?? null
    return {
      session: isExternal ? externalView(row) : decorate(row, true),
      messages, before: older ? messages[0].sequence : null, running: running.has(row.id), draft: drafts.get(row.id) ?? null, now: Date.now(),
      epoch: hub.epoch, seq: hub.seq, activity: activity.get(row.id) ?? null, queue: isExternal ? [] : queueView(row.id),
      usage: isExternal ? {} : store.usageOf(row.id), todos: row.todos ? JSON.parse(row.todos) : [], mode: row.mode ?? 'default',
      cwd, branch: cwd ? await branchOf(cwd) : null, card: row.card ?? null,
      pending: allPending().filter(item => item.data.session === row.id).map(item => pendingView(item.data, false)),
    }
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
      if (request.method === 'GET' && request.path === '/v1/events') {
        let counted = false
        return eventStream(hub, request.query, () => store.authorized(request.token), () => { localWatchers += counted ? -1 : 1; counted = true },
          item => !item.type.startsWith('terminal') || store.terminalAllowed(request.token))
      }
      if (request.method === 'GET' && request.path === '/v1/search') {
        const term = string(request.query?.q, 'Busca', 200).trim().toLocaleLowerCase()
        const found = store.search(term).filter(row => projects.has(row.project)).map(({ text, ...row }) => {
          const at = text ? String(text).toLocaleLowerCase().indexOf(term) : -1
          return { ...row, snippet: at < 0 ? '' : (at > 60 ? '…' : '') + String(text).slice(Math.max(0, at - 60), at + term.length + 100).replace(/\s+/g, ' ') }
        })
        const local = [...external.values()].filter(row => row.title.toLocaleLowerCase().includes(term)).slice(0, 50)
          .map(row => ({ session: row.id, title: row.title, project: row.project, agent: row.agent, at: row.updated, snippet: '' }))
        return reply({ items: [...found, ...local].sort((a: Data, b: Data) => b.at - a.at).slice(0, 80) })
      }
      if (request.method === 'GET' && request.path === '/v1/devices') {
        if (!request.elevated) throw new HttpError(403, 'Confirme a senha do console para gerenciar os aparelhos.')
        return reply({ items: store.devices().map(row => ({ id: row.hash, name: row.name, terminal: Boolean(row.terminal) })) })
      }
      const uploadRead = /^\/v1\/uploads\/([a-f0-9-]{36})(\/content)?$/.exec(request.path)
      if (request.method === 'GET' && uploadRead) return reply(uploadRead[2] ? uploads.content(uploadRead[1], request.query?.part) : uploads.status(uploadRead[1]))
      if (request.method === 'GET' && request.path === '/v1/inventory') {
        const refreshing = discover()
        const [agents] = await Promise.all([
          detectAgents(),
          discoveryAt ? Promise.resolve() : refreshing,
        ])
        const externalSessions = [...new Map([...external, ...hooks().sessions]).values()].filter(row => projects.has(row.project)).map(externalView)
        const known = [...store.list().filter(row => projects.has(row.project)), ...externalSessions] as Data[]
        const waitingIds = new Set(allPending().map(({ data }) => data.session))
        const rank = (row: Data) => waitingIds.has(row.id) ? 2 : running.has(row.id) || row.live ? 1 : 0
        const sessions = known.sort((a, b) => rank(b) - rank(a) || Number(b.updated) - Number(a.updated)).slice(0, INVENTORY_LIMIT)
          .map(row => row.external ? row : decorate(row))
        return reply({
          sessionsTotal: known.length,
          machine, settings: { codexPolicy: store.setting('codexPolicy') || 'default', transcription: store.setting('transcription') || 'off', autoResume: store.setting('autoResume') || 'on', voiceKind: store.setting('voiceKind') || config.voice?.kind, voiceModel: store.setting('voiceModel') || config.voice?.model,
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
        if (!rawSession.card) projectFor(rawSession.project)
        if (request.query?.full === '1') return reply(await fullDetail(rawSession, Boolean(externalSession), request.query.before))
        const transcriptRows = await transcript(rawSession)
        const extSubagents = externalSession ? extractSubagents(transcriptRows as { role: string; text: string }[], false) : undefined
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
        for(const row of transcriptRows as Data[]){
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
      if (request.path === '/v1/uploads') return reply(uploads.open(data), 201)
      const uploadWrite = /^\/v1\/uploads\/([a-f0-9-]{36})\/(part|complete|cancel)$/.exec(request.path)
      if (uploadWrite) {
        const [, uploadId, action] = uploadWrite
        return reply(action === 'part' ? uploads.part(uploadId, data) : action === 'complete' ? uploads.complete(uploadId) : uploads.cancel(uploadId))
      }
      if (request.path === '/v1/terminal') {
        if (!request.elevated && !store.terminalAllowed(request.token)) throw new HttpError(403, 'O terminal não está liberado para este aparelho.')
        return reply(await terminals.action(data, () => folderOf(data.target)))
      }
      if ((request.path === '/v1/git' && ['status', 'diff', 'log', 'branches'].includes(data.action)) || (request.path === '/v1/files' && data.action !== 'write')) {
        return reply(request.path === '/v1/git' ? await gitAction(folderOf(data.target), data) : files(folderOf(data.target), data))
      }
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

  // Requests from the terminal hook live in the shared database, written by another process.
  const seenHooks = new Map<string, string>()
  const hookTimer = config.claudeHooks ? setInterval(() => {
    const { sessions, requests } = hooks()
    for (const [key, { data }] of requests) if (!seenHooks.has(key)) {
      seenHooks.set(key, data.session)
      hub.publish('session', { session: externalView(sessions.get(data.session)!) })
      hub.publish('pending', { pending: pendingView(data, true) })
    }
    for (const [key, session] of seenHooks) if (!requests.has(key)) { seenHooks.delete(key); hub.publish('pending.done', { id: key, session }) }
  }, 1500) : undefined
  hookTimer?.unref()
  const repositoryTimer = setInterval(registerRepositories, 600_000)
  repositoryTimer.unref()
  const resumeTimer = setTimeout(resumeInterrupted, 3000)
  resumeTimer.unref()

  /** Lets the automation run a session as if the owner had started it, in a folder it prepared. */
  const automation = {
    /** `created` runs before the agent starts, so the caller can record the session and never start it twice. */
    async start(options: { project: string; cwd: string; agent: string; title: string; card: string; text: string; model?: string; effort?: string; mode?: string; extras: TurnExtras }, created: (id: string) => void = () => {}): Promise<Data> {
      const session = store.create(options.project, options.agent, options.title.slice(0, 240), null, realpathSync(options.cwd))
      store.setExecutionOptions(session.id, options.model ?? null, options.effort ?? null)
      store.patch(session.id, { card: options.card, mode: options.mode ?? null })
      extras.set(session.id, { ...options.extras, trustedCwd: true })
      created(session.id)
      await run(store.get(session.id), options.text, 'normal')
      return store.get(session.id)
    },
    async send(sessionId: string, text: string, turn: TurnExtras) {
      extras.set(sessionId, { ...turn, trustedCwd: true })
      if (running.has(sessionId)) { store.enqueue(sessionId, text, []); publishQueue(sessionId) }
      else await run(store.get(sessionId), text, 'normal')
    },
    interrupt(sessionId: string) { const active = running.get(sessionId); if (active) stop(sessionId, active) },
    /** Gives the conversation back to the person, without the automation's restrictions. */
    release(sessionId: string) { extras.set(sessionId, { trustedCwd: true }) },
    get: (sessionId: string): Data => ({ ...store.get(sessionId), running: running.has(sessionId), usage: store.usageOf(sessionId), waiting: [...pending.values()].some(item => item.data.session === sessionId) }),
    /** Every answer of the last turn; empty while the agent has said nothing yet. */
    lastAnswer(sessionId: string) {
      const rows = store.page(sessionId, undefined, 400)
      return rows.slice(rows.findLastIndex(row => row.role === 'user') + 1).filter(row => row.role === 'assistant').map(row => row.text).join('\n\n')
    },
    pendingTitle: (sessionId: string): string | undefined => { const data = [...pending.values()].find(item => item.data.session === sessionId)?.data; return data && String(data.summary ?? data.title ?? data.questions?.[0]?.question ?? 'Pergunta') },
    queued: (sessionId: string) => store.queue(sessionId).length,
    onFinish(listener: (session: Data) => void) { finished.add(listener); return () => { finished.delete(listener) } },
  }

  return {
    handle, projectAt, hub, automation, dns, projects,
    setRemoteWatch: (value: boolean) => { remoteWatchers = value },
    close: () => {
      closed = true
      for (const entry of [...pending.values()]) entry.finish({ cancelled: true })
      clearInterval(hookTimer); clearInterval(repositoryTimer); clearTimeout(resumeTimer); clearTimeout(touching)
      for (const timer of draftTimers.values()) clearTimeout(timer)
      store.onSession = () => {}
      store.onMessage = () => {}
      for (const active of running.values()) active.cancel.abort()
      terminals.close(); runtime.close(); dns.close()
    },
  }
}
