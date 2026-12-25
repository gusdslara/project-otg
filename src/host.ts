import { codexMessages, codexTurn } from './codex.ts'
import { github, repositories } from './integrations.ts'
import { homedir, tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join, sep } from 'node:path'
import {
  activeClaude, agentEnv, antigravityMessages, antigravityHistory, claudeMessages, claudeSdk, claudeTurn,
  detectAgents, extractSubagents, usableTitle, type Grants, type Project, type SubagentInfo,
} from './agents.ts'
import { antigravityTurn } from './antigravity.ts'
import { terminalEvents } from './claude-hook.ts'
import { digest, errorReply, HttpError, id, object, reply, string, type Data, type Request, type Reply } from './common.ts'
import { SITUATIONS, type CardRef, type Outcome, type SessionChange, type Situation, type TestReport, type ToolImage } from './contract.ts'
import { readPicture, thumbnail } from './kanban/evidence.ts'
import { endOrphans, HOST_MARK } from './orphans.ts'
import { askState, brief, doneText, failure, progressOf, workingText } from './situation.ts'
import { Store } from './store.ts'
import { antigravitySeen, codexSeen, createTalks, type Seen, type Talk } from './terminal-agents.ts'
import { parseTests } from './tests-report.ts'
import { createRuntime } from './runtime.ts'
import { createDns } from './dns.ts'
import { EventHub, eventStream } from './events.ts'
import type { Todo, Tool } from './messages.ts'
import { claudeContent, codexContent, createUploads, hear, type Attachment, type LocalAttachment } from './uploads.ts'
import { branchOf, files, gitAction } from './workspace.ts'
import { createTerminals } from './terminal.ts'
import { interpret, localVoice, transcribe, transcribeHere } from './voice.ts'
import { decide, type Policy } from './policy.ts'
import { findRepositories } from './repos.ts'

type Pending = { data: Data; finish: (result: Data) => void }
type Active = { cancel: AbortController; stoppedBy?: Outcome['by'] }
/** State of a conversation open in a terminal of the PC, seen from outside. */
type Watched = { situation: Situation; text: string; at: number; live?: Seen['live']; by?: Outcome['by']; said?: string }

const PENDING_HOURS = 12
const INVENTORY_LIMIT = 500
const DETAIL_LIMIT = 120_000

const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max'])
const MODES = new Set(['default', 'acceptEdits', 'plan', 'auto'])
const AUTO_CARDS = ['all', 'otg', 'off']
const TIMING = { observe: 12_000, resume: 3000, retries: [10_000, 30_000, 120_000, 300_000] }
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

/** Why this folder cannot be used now, or undefined when it can. */
function folderProblem(cwd: string): string | undefined {
  try {
    if (!statSync(cwd).isDirectory()) return 'O caminho do projeto não é uma pasta.'
    accessSync(cwd, constants.R_OK | constants.X_OK)
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'A pasta do projeto não existe mais neste PC.'
      : code === 'EACCES' ? 'Sem permissão para abrir a pasta do projeto.' : 'A pasta do projeto não pôde ser aberta.'
  }
}

const statusOf = (outcome: Outcome) => outcome.situation === 'done' ? 'pronta' : outcome.situation === 'interrupted' ? 'interrompida' : 'erro'
const situationFrom = (status: string): Situation => status === 'erro' ? 'error' : status === 'interrompida' ? 'interrupted' : status === 'pronta' ? 'done' : status === 'em execução' ? 'working' : 'idle'

/** The fields of before the contract, for the apps already installed. They say the same as the situation, never something else. */
const LEGACY: Partial<Record<Situation, { status: string; state: string }>> = {
  working: { status: 'em execução', state: 'running' }, question: { status: 'aguardando', state: 'waiting_input' }, permission: { status: 'aguardando', state: 'waiting_input' },
  blocked: { status: 'erro', state: 'error' }, error: { status: 'erro', state: 'error' }, interrupted: { status: 'interrompida', state: 'interrupted' },
  done: { status: 'pronta', state: 'completed' }, idle: { status: 'pronta', state: 'completed' },
}

function sessionState(status: string, isRunning: boolean): string {
  if (status === 'aguardando') return 'waiting_input'
  if (status === 'em execução' || isRunning) return 'running'
  if (status === 'erro') return 'error'
  if (status === 'interrompida') return 'interrupted'
  if (status === 'pronta') return 'completed'
  return 'idle'
}

export function createHost(config: Data, store: Store, timing = TIMING) {
  // The same problem is written to the log once, not on every timer.
  const noted = new Set<string>()
  function note(text: string) {
    if (noted.has(text)) return
    if (noted.size > 500) noted.clear()
    noted.add(text)
    console.error(text)
  }
  /** A timer whose failure is reported instead of ending the service. */
  function every(ms: number, what: string, work: () => unknown) {
    const timer = setInterval(() => {
      const failed = (error: unknown) => note(what + ': ' + (error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida'))
      try { void Promise.resolve(work()).catch(failed) } catch (error) { failed(error) }
    }, ms)
    timer.unref()
    return timer
  }

  // One bad project stays out of use, with the reason on the screen, and is tried again later. The others keep working.
  const projects = new Map<string, Project>()
  const unusable = new Map<string, string>()
  const configured = new Map<string, string>()
  const rejected: Data[] = []
  const repos = new Map<string, string[]>()
  const scan = (project: Project) => { void repositories(project.cwd).then(found => repos.set(project.id, found)).catch(() => {}) }
  for (const [index, entry] of (Array.isArray(config.projects) ? config.projects as Data[] : []).entries()) {
    const name = [entry?.name, entry?.id, 'Projeto ' + (index + 1)].find(value => typeof value === 'string' && value.trim())!.trim().slice(0, 240)
    const projectId = typeof entry?.id === 'string' && /^[a-z0-9][a-z0-9._-]{0,127}$/i.test(entry.id) ? entry.id : undefined
    const reason = !projectId ? 'O identificador do projeto é inválido.' : projects.has(projectId) ? 'Já existe outro projeto com este identificador.'
      : typeof entry.cwd !== 'string' || !isAbsolute(entry.cwd) ? 'Falta o caminho completo da pasta do projeto.' : undefined
    if (reason) {
      rejected.push({ id: 'invalido-' + (index + 1), name, repos: [], available: false, reason })
      note(`Projeto “${name}” fora de uso: ${reason}`)
      continue
    }
    configured.set(projectId!, entry.cwd)
    projects.set(projectId!, { id: projectId!, name, cwd: entry.cwd })
  }
  function checkProject(project: Project): string | undefined {
    const wanted = configured.get(project.id) ?? project.cwd
    const reason = folderProblem(wanted)
    if (reason) {
      if (!unusable.has(project.id)) console.error(`Projeto “${project.name}” fora de uso: ${reason}`)
      unusable.set(project.id, reason)
    } else {
      project.cwd = realpathSync(wanted)
      if (unusable.delete(project.id)) { scan(project); console.log(`Projeto “${project.name}” voltou a funcionar.`) }
    }
    return reason
  }
  /**
   * Conversations opened in the home folder itself, which no project covers. They are shown and followed like the others, but the
   * folder is too wide to hand to a paired device: its files, git and terminal stay closed until the owner registers it.
   */
  const HOME: Project = { id: 'pasta-pessoal', name: 'Pasta pessoal', cwd: homedir() }
  const HOME_ONLY = 'O OTG só mostra as conversas da pasta pessoal. Para trabalhar nela daqui, inclua a pasta nos projetos deste PC.'
  try { HOME.cwd = realpathSync(HOME.cwd) } catch { /* Without a home folder nothing matches it. */ }
  const listed = (projectId: unknown) => projectId === HOME.id || projects.has(String(projectId))
  const checkProjects = () => { for (const project of projects.values()) checkProject(project) }
  checkProjects()
  // Every repository below the configured folders is a project too, so a session or a card can start in any of them.
  function registerRepositories() {
    if (config.autoProjects === false) return
    const known = new Set([...projects.values()].map(project => project.cwd))
    for (const found of findRepositories([...known])) if (!known.has(found.cwd) && !projects.has(found.id)) { projects.set(found.id, found); scan(found) }
  }
  for (const project of projects.values()) scan(project)
  registerRepositories()
  const voice = config.voice && ['gemini', 'openai'].includes(config.voice.kind) && /^[a-z0-9._-]+$/i.test(config.voice.model) ? config.voice : undefined
  if (config.voice && !voice) note('Comandos por voz: o provedor ou o modelo em "voice" é inválido e foi ignorado.')
  const hours = Number(config.pendingHours ?? PENDING_HOURS)
  const pendingHours = hours > 0 && hours <= 168 ? hours : PENDING_HOURS
  if (pendingHours !== hours) note('pendingHours deve ficar entre 0 e 168; usando ' + PENDING_HOURS + '.')
  const machine = { id: id(config.id, 'Máquina'), name: string(config.name ?? config.id, 'Nome') }
  const runtime = createRuntime(projects, config)
  const dns = createDns(store)
  const running = new Map<string, Active>()
  // Between the request and the agent process, so a second message waits in the queue instead of starting another one.
  const starting = new Map<string, Active>()
  const activeOf = (sessionId: string) => running.get(sessionId) ?? starting.get(sessionId)
  const busy = (sessionId: string) => running.has(sessionId) || starting.has(sessionId)
  const resuming = new Set<string>()
  const hub = new EventHub()
  let remoteWatchers = false
  let localWatchers = 0
  const watched = () => remoteWatchers || localWatchers > 0
  const extras = new Map<string, TurnExtras>()
  const sendNext = new Set<string>()
  const temporary = !config.database || config.database === ':memory:'
  const stateFolder = temporary ? mkdtempSync(join(tmpdir(), 'otg-anexos-')) : join(String(config.database) + '.anexos')
  const uploads = createUploads(store, stateFolder, row => hub.publish('upload', row))
  const terminals = createTerminals((type, data) => { if (watched()) hub.publish(type, data) })
  const finished = new Set<(session: Data) => void>()
  const watchers = new Set<(change: SessionChange) => void>()
  const cardRefs = store.cardRefs()
  const pending = new Map<string, Pending>()
  let external = new Map<string, Data>()
  const drafts = new Map<string, string>()
  const activity = new Map<string, Data>()
  const completedTools = new Map<string, Set<string>>()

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
  // A host that was killed leaves its agents behind. They stop before anything of the same conversations goes on.
  const mark = config.database && config.database !== ':memory:' ? digest(String(config.database)).slice(0, 16) : undefined
  const cleared = mark && interrupted.length ? endOrphans(mark).then(count => { if (count) console.error('Agentes de uma execução anterior encerrados: ' + count + '.') }, () => {}) : Promise.resolve()
  const touched = new Set<string>()
  let touching: NodeJS.Timeout | undefined
  store.onSession = id => {
    touched.add(id)
    touching ??= setTimeout(() => {
      touching = undefined
      const ids = [...touched]
      touched.clear()
      if (closed) return
      for (const id of ids) try { announce(store.get(id)) } catch { /* Removed meanwhile. */ }
    }, 40)
  }
  const list = (value: unknown): Todo[] => { try { const items = JSON.parse(String(value ?? '[]')); return Array.isArray(items) ? items : [] } catch { return [] } }
  const report = (value: unknown): TestReport | null => { try { return JSON.parse(String(value ?? 'null')) } catch { return null } }

  /** What was last told about each conversation: the same thing again is not an event. */
  const said = new Map<string, string>()
  function publishSession(session: Data) {
    const { activity: _activity, ...line } = session, key = digest(JSON.stringify(line))
    if (said.get(session.id) === key) return
    said.delete(session.id)
    said.set(session.id, key)
    for (const old of said.keys()) { if (said.size <= 2000) break; said.delete(old) }
    hub.publish('session', { session })
  }

  /** Tells everyone about the current state of a conversation of the OTG. */
  function announce(row: Data) {
    const session = decorate(row)
    publishSession(session)
    tell({ session, todos: list(row.todos), usage: store.usageOf(row.id), lastText: store.lastText(row.id), tests: session.tests, extern: false })
  }
  function tell(change: SessionChange) {
    for (const listener of [...watchers]) try { listener(change) } catch (error) { note('Aviso de sessão: ' + (error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida')) }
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
  const retelling = new Map<string, NodeJS.Timeout>()
  function setActivity(session: string, value: Data | null) {
    if (value) activity.set(session, value)
    else activity.delete(session)
    hub.publish('activity', { session, activity: value })
    // The line of the session carries this text too, at a pace a list can follow.
    if (value && !retelling.has(session)) retelling.set(session, setTimeout(() => { retelling.delete(session); if (!closed) store.onSession(session) }, 1500))
  }
  const queueView = (session: string) => store.queue(session).map(({ position: _position, ...row }) => row)
  const publishQueue = (session: string) => { hub.publish('queue', { session, queue: queueView(session) }) }

  function projectFor(projectId: unknown): Project {
    const project = projects.get(id(projectId, 'Projeto'))
    if (!project) throw new HttpError(404, 'Projeto não cadastrado.')
    return project
  }

  /** The folder may be gone since the last check, so look again right before using it. */
  function usable(project: Project): Project {
    const reason = checkProject(project)
    if (reason) throw new HttpError(409, reason)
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
    if (previous && !row.live) return
    const cwd = realDirectory(row.cwd) ?? previous?.cwd ?? project.cwd
    const title = previous?.title ?? (row.title || row.name || row.summary || row.customTitle)
    const named = row.customTitle ? 'user' : (row.firstPrompt || agent === 'antigravity') && usableTitle(title, row.firstPrompt) ? 'ai' : 'auto'
    target.set(entryId, {
      id: entryId, project: project.id, agent, providerId, title: typeof title === 'string' ? title.slice(0, 240) : 'Sessão local',
      titleBy: previous?.titleBy ?? named, request: previous?.request ?? (typeof row.firstPrompt === 'string' ? row.firstPrompt.slice(0, 2000) : undefined),
      approval: row.approval ?? previous?.approval, status, external: true, cwd,
      updated: Math.max(previous?.updated ?? 0, new Date(row.updatedAt || row.lastModified || row.startedAt || 0).getTime() || 0),
      ...(row.live ? { live: row.live } : {}),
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

  /** Where a conversation found on the PC is listed. */
  const placeOf = (cwd: unknown): Project | undefined => projectAt(cwd) ?? (realDirectory(cwd) === HOME.cwd ? HOME : undefined)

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

  // Local history indexes are fast to read; Antigravity needs a process, so it refreshes rarely in the background.
  let history = new Map<string, Data>()
  let historyAt = 0
  let agy = new Map<string, Data>()
  let agyAt = 0
  let agyRunning = false
  let closed = false

  async function loadHistory() {
    const next = new Map<string, Data>()
    const place = (agent: string, rows: Data[]) => {
      for (const row of rows) {
        const project = placeOf(row.cwd)
        if (project) record(next, project, agent, { ...row, live: undefined }, 'atividade desconhecida')
      }
    }
    try { place('codex', codexSeen()) } catch { /* The local Codex index is optional. */ }
    // One listing covers every folder, including subfolders and worktrees of the registered projects.
    const sdk = await claudeSdk().catch(() => undefined)
    place('claude', await sdk?.listSessions({ limit: 2000 }).catch(() => []) ?? [])
    return next
  }

  function refreshAntigravity() {
    if (agyRunning) return
    agyRunning = true
    void (async () => {
      const next = new Map<string, Data>()
      for (const row of await antigravityHistory()) {
        const project = placeOf(row.cwd)
        if (project) record(next, project, 'antigravity', row, 'atividade desconhecida')
      }
      agy = next
      agyAt = Date.now()
      if (!closed) publish(live.rows)
    })().catch(() => { agyAt = Date.now() }).finally(() => { agyRunning = false })
  }

  // ---- Conversations open in a terminal of the PC. The state is kept on disk, so a restart does not tell old news again.

  const watchKey = (row: { agent?: string; providerId?: string }) => row.agent + ':' + row.providerId
  const terminal = new Map<string, Watched>()
  /** Tasks and tests of the conversations of Claude Code in terminals, read from what it saves. */
  const talks = new Map<string, Talk>(), readTalks = createTalks()
  try {
    for (const [key, state, talk] of JSON.parse(store.setting('terminal') ?? '[]')) if (state?.situation in SITUATIONS) {
      terminal.set(key, state)
      if (Array.isArray(talk?.todos)) talks.set(key, talk)
    }
  } catch { /* Starts empty. */ }
  function readTalk(row: Data) {
    if (row.agent !== 'claude') return
    const key = watchKey(row), talk = readTalks.read(String(row.cwd), String(row.providerId))
    if (!talk || JSON.stringify(talk) === JSON.stringify(talks.get(key))) return
    talks.set(key, talk)
    changedKeys.add(key)
  }
  const closing = new Set<string>()
  let changedKeys = new Set<string>()
  let watchedOnce = false

  function watch(key: string, next: Watched | undefined) {
    const old = terminal.get(key)
    if (JSON.stringify(old) === JSON.stringify(next)) return
    if (next) { terminal.delete(key); terminal.set(key, next) } else terminal.delete(key)
    changedKeys.add(key)
  }

  function claudeSeen(row: Data): Seen & { ask?: string } {
    // Interactive sessions say "status"; the ones in background say "state".
    const word = String(row.status ?? row.state ?? '')
    const ended = /^(done|completed|finished)$/.test(word) ? 'done' as const : /^(failed|error|crashed)$/.test(word) ? 'error' as const : /^(stopped|killed|cancell?ed)$/.test(word) ? 'interrupted' as const : undefined
    return { id: String(activeId(row) ?? ''), title: String(row.name ?? row.title ?? ''), cwd: String(row.cwd ?? ''), updatedAt: new Date(row.updatedAt || row.startedAt || 0).getTime() || 0,
      live: /^(busy|working|running)$/.test(word) ? 'busy' : /^(waiting|blocked|needs_input)$/.test(word) ? 'waiting' : 'idle', ended,
      ask: typeof row.waitingFor === 'string' ? row.waitingFor : undefined }
  }

  /** How a turn that ran in the terminal ended, read from the saved conversation. */
  async function endOf(agent: string, providerId: string, cwd: string, gone: boolean): Promise<Watched> {
    const at = Date.now(), state = gone ? undefined : 'idle' as const
    const done = (said?: string): Watched => ({ situation: 'done', text: said ? doneText(said) : 'Terminou no PC.', at, live: state, said: said?.slice(0, 4000) })
    if (agent !== 'claude') return done()
    const messages = await claudeMessages(cwd, providerId).catch(() => []) as Data[]
    const last = messages.at(-1), said = messages.findLast(message => message.role === 'assistant')?.text
    if (last?.role === 'user' && /request interrupted|interromp/i.test(String(last.text).slice(0, 200))) return { situation: 'interrupted', text: 'Interrompida no PC.', at, live: state, by: 'user' }
    if (last?.role === 'assistant') return done(String(last.text))
    if (gone) return { situation: 'error', text: 'O agente foi fechado no meio do trabalho.', at, said: said && String(said).slice(0, 4000) }
    return last ? { situation: 'idle', text: 'Parada no PC.', at, live: state } : done()
  }

  function look(rows: Data[] | null) {
    const seen: (Seen & { agent: string; ask?: string })[] = [], blind = new Set<string>()
    const collect = (agent: string, read: () => (Seen & { ask?: string })[]) => { try { for (const item of read()) if (item.id) seen.push({ ...item, agent }) } catch { blind.add(agent) } }
    if (rows) collect('claude', () => rows.map(claudeSeen))
    else blind.add('claude')
    collect('antigravity', antigravitySeen)
    collect('codex', codexSeen)
    return { seen, blind }
  }

  /** Follows each conversation from one look to the next. */
  function follow({ seen, blind }: ReturnType<typeof look>, owned: Map<string, Data>, folders: Map<string, string>) {
    const asked = new Set(hooks().keys.values())
    // What Claude Code itself told through its hooks is more exact than what a look from outside can find out.
    const events = new Map(config.claudeHooks ? terminalEvents(store).map(event => ['claude:' + event.session, event]) : [])
    const current = new Map(seen.map(item => [item.agent + ':' + item.id, item]))
    const open = [...terminal].filter(([key, state]) => state.live && !blind.has(key.split(':')[0])).map(([key]) => key)
    for (const key of new Set([...current.keys(), ...open, ...events.keys()])) {
      const own = owned.get(key), item = current.get(key), event = events.get(key)
      let old = terminal.get(key)
      // A turn of the OTG itself, or its process still closing.
      if (own && (busy(own.id) || Date.now() - Number(own.finished ?? 0) < 30_000)) { watch(key, undefined); continue }
      if (asked.has(key) || closing.has(key)) continue
      if (event && event.at > (old?.at ?? 0)) {
        const { situation, text, by, said } = event
        const same = old?.situation === situation && old.text === text
        watch(key, { situation, text, at: same ? old!.at : event.at, by, said, live: event.ended ? undefined : situation === 'working' ? 'busy' : ['question', 'permission'].includes(situation) ? 'waiting' : 'idle' })
        old = terminal.get(key)
      }
      // A listing made a moment ago may be older than the event.
      if (event && Date.now() - event.at < 15_000) continue
      const at = (situation: Situation) => old?.situation === situation ? old.at : watchedOnce || old ? Date.now() : item?.updatedAt || Date.now()
      if (item?.live === 'busy') watch(key, { situation: 'working', text: 'Trabalhando no PC.', at: at('working'), live: 'busy' })
      else if (item?.live === 'waiting') {
        const situation = item.ask ? /permiss|approv/i.test(item.ask) ? 'permission' : 'question' : old?.live === 'waiting' ? old.situation : 'question'
        watch(key, { situation, text: old?.live === 'waiting' && old.situation === situation ? old.text : 'Espera sua resposta no PC.', at: at(situation), live: 'waiting' })
      } else if (old?.live === 'busy' || old?.live === 'waiting') {
        const ended = item?.ended
        if (ended) { watch(key, { situation: ended, text: ended === 'done' ? 'Terminou no PC.' : ended === 'interrupted' ? 'Interrompida no PC.' : 'Falhou no PC.', at: Date.now(), ...(ended === 'interrupted' ? { by: 'user' as const } : {}) }); continue }
        const [agent] = key.split(':'), providerId = key.slice(agent.length + 1)
        closing.add(key)
        void endOf(agent, providerId, item?.cwd || folders.get(key) || homedir(), !item).then(state => {
          closing.delete(key)
          if (closed) return
          watch(key, state)
          tellTerminal(owned)
        })
      } else if (item?.agent === 'claude' && !item.ended) watch(key, { ...(old ?? { situation: 'idle', text: 'Aberta no terminal do PC.', at: item.updatedAt || Date.now() }), live: 'idle' })
      else if (old?.live) watch(key, old.situation === 'idle' ? undefined : { ...old, live: undefined })
    }
  }

  function tellTerminal(owned: Map<string, Data>) {
    if (!changedKeys.size) return
    // The end of a turn is told together with the last thing it did.
    for (const row of external.values()) if (changedKeys.has(watchKey(row)) && terminal.has(watchKey(row))) readTalk(row)
    const keys = changedKeys
    changedKeys = new Set()
    for (const row of external.values()) if (keys.has(watchKey(row))) tellExternal(row)
    for (const key of keys) { const own = owned.get(key); if (own) store.onSession(String(own.id)) }
    store.configure('terminal', JSON.stringify([...terminal].filter(([, state]) => state.live || state.situation !== 'idle').slice(-300).map(([key, state]) => [key, state, talks.get(key)])))
  }

  const toldExternal = new Map<string, string>()

  function tellExternal(row: Data) {
    const session = externalView(row), talk = talks.get(watchKey(row))
    publishSession(session)
    const change: SessionChange = { session, todos: talk?.todos ?? [], usage: {}, lastText: terminal.get(watchKey(row))?.said ?? '', tests: session.tests, extern: true, request: talk?.request || row.request || undefined }
    const key = digest(JSON.stringify(change))
    if (toldExternal.get(row.id) === key) return
    if (toldExternal.size > 2000) toldExternal.clear()
    toldExternal.set(row.id, key)
    tell(change)
  }

  function publish(rows: Data[] | null) {
    const next = new Map<string, Data>()
    for (const [key, row] of history) {
      next.set(key, row.agent === 'claude' ? { ...row, status: rows ? 'histórico local' : 'atividade desconhecida' } : { ...row })
    }
    for (const [key, row] of agy) if (!next.has(key)) next.set(key, row)
    const sight = look(rows)
    for (const item of sight.seen) {
      const project = placeOf(item.cwd)
      const active = item.live !== 'idle' || (item.agent === 'claude' && !item.ended)
      if (project) record(next, project, item.agent, { ...item, live: active ? item.live : undefined }, active ? 'ativa fora do OTG' : 'atividade desconhecida')
    }
    const owned = new Map(store.owned().map(row => [watchKey(row), row]))
    const before = external
    for (const [key, row] of before) {
      if (!row.live || next.get(key)?.live) continue
      // Without an answer from the agent the last known state stands. One that ended stays in the list.
      if (sight.blind.has(row.agent)) next.set(key, row)
      else if (!next.has(key)) { const { live: _live, ...rest } = row; next.set(key, { ...rest, status: row.agent === 'claude' ? 'histórico local' : 'atividade desconhecida' }); history.set(key, next.get(key)!) }
    }
    external = new Map([...next].filter(([, row]) => !owned.has(watchKey(row))))
    follow(sight, owned, new Map([...before.values()].map(row => [watchKey(row), String(row.cwd)])))
    watchedOnce ||= rows !== null
    for (const row of external.values()) if (row.live && terminal.has(watchKey(row))) readTalk(row)
    readTalks.keep(new Set([...external.values()].filter(row => row.live).map(row => String(row.providerId))))
    for (const key of talks.keys()) if (!terminal.has(key)) talks.delete(key)
    for (const [key, row] of external) {
      const old = before.get(key)
      if ((row.live || old?.live) && (old?.live !== row.live || old?.status !== row.status || old?.title !== row.title)) changedKeys.add(watchKey(row))
    }
    for (const [key, row] of before) if (!external.has(key) && (row.live || terminal.has(watchKey(row)))) { said.delete(key); toldExternal.delete(key); hub.publish('session.removed', { id: key }) }
    tellTerminal(owned)
  }

  function externalView({ request: first, hook: asking, ...row }: Data) {
    const state = terminal.get(watchKey(row)), talk = talks.get(watchKey(row))
    const situation = state?.situation ?? 'idle', request = talk?.request || first
    // A name without spaces is the nickname of a terminal, which says nothing about the work.
    const nickname = Boolean(request) && !/\s/.test(row.title)
    // An open request makes the conversation wait, whoever asks for its line, until something newer is known about it.
    const hook = ['question', 'permission'].includes(situation) && (asking === true || [...seenHooks.values()].some(item => item.session === row.id))
    return {
      ...row, model: row.model ?? null, effort: row.effort ?? null, archived: false, pinned: false, mode: null,
      ...(nickname ? { title: brief(request, 100), titleBy: 'auto' } : { titleBy: row.titleBy ?? 'auto' }),
      // These rows tell by the status whether the terminal still holds the conversation, so only the request changes it.
      status: hook ? 'aguardando' : asking ? 'ativa fora do OTG' : row.status, ...(hook ? { hook: true } : {}),
      state: hook || row.live === 'waiting' ? 'waiting_input' : !state ? sessionState(String(row.status), row.live === 'busy') : situation === 'done' || situation === 'idle' ? 'idle' : LEGACY[situation]?.state ?? 'idle', subagentsCount: 0,
      situation, situationText: state?.text ?? SITUATIONS.idle.label, situationAt: state?.at ?? row.updated, stoppedBy: state?.by ?? null,
      progress: progressOf(talk?.todos ?? []), tests: talk?.tests?.state === 'running' && situation !== 'working' ? null : talk?.tests ?? null, cardRef: cardRefs.get(row.id) ?? null,
    }
  }

  function discover(force = false) {
    if (discovery) return discovery
    if (!force && Date.now() - discoveryAt < 15_000) return Promise.resolve()
    discovery = (async () => {
      await cleared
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

  /** Runs by itself, so the owner is told about a terminal even when no screen is open. */
  async function observe() {
    if (closed || discovery) return
    await cleared
    const rows = await liveClaude(0)
    if (!closed) publish(rows)
  }

  function constrain(data: Data) {
    if (data.kind !== 'permission' || data.detail?.length <= DETAIL_LIMIT) return data
    return { ...data, detail: 'Conteúdo muito longo para revisar pelo OTG. Este pedido só pode ser negado aqui.', options: [] }
  }

  function externalId(project: string, agent: string, providerId: string) {
    return 'external-' + digest([project, agent, providerId].join('\u0000')).slice(0, 32)
  }

  // Requests from the terminal hook live in the shared database, written by another process.
  const answeredHooks = new Set<string>()
  function hooks() {
    const sessions = new Map<string, Data>()
    const requests = new Map<string, Pending>()
    /** Conversation of each request, in the form used to follow terminals. */
    const keys = new Map<string, string>()
    if (!config.claudeHooks) return { sessions, requests, keys }
    for (const row of store.hooks()) {
      const key = watchKey({ agent: 'claude', providerId: row.providerId })
      const { cwd, ...data } = row.data
      // The same conversation may already be in the list, under the project that contains its folder.
      const own = store.byProvider('claude', row.providerId)
      const known = own ?? [...external.values()].find(item => watchKey(item) === key)
      const project = known?.project ?? placeOf(cwd)?.id ?? row.project
      if (!listed(project)) continue
      const session = known?.id ?? externalId(project, 'claude', row.providerId)
      if (!own) sessions.set(session, { ...known, id: session, project, agent: 'claude', providerId: row.providerId,
        title: known?.title ?? 'Claude Code no terminal', status: 'aguardando', external: true, hook: true, updated: known?.updated ?? Date.now() })
      keys.set(row.id, key)
      requests.set(row.id, { data: { ...constrain(data), session, id: row.id, expiry: row.expiry },
        finish: result => { store.resolveHook(row.id, result); answeredHooks.add(row.id) } })
    }
    return { sessions, requests, keys }
  }

  let lastEvent = 0
  const seenHooks = new Map<string, { session: string; key: string }>()
  function syncHooks() {
    const { sessions, requests, keys } = hooks()
    const latest = Math.max(0, ...terminalEvents(store).map(event => event.at))
    let news = latest > lastEvent
    lastEvent = latest
    for (const [requestId, { data }] of requests) if (!seenHooks.has(requestId)) {
      const key = keys.get(requestId)!, ask = askState(data), old = terminal.get(key)
      news = true
      seenHooks.set(requestId, { session: data.session, key })
      watch(key, { ...ask, at: old?.situation === ask.situation && old.text === ask.text ? old.at : Date.now(), live: 'waiting' })
      const row = sessions.get(data.session)
      if (row) tellExternal(row)
      hub.publish('pending', { pending: pendingView(data, true) })
    }
    for (const [requestId, { session, key }] of seenHooks) if (!requests.has(requestId)) {
      news = true
      seenHooks.delete(requestId)
      hub.publish('pending.done', { id: requestId, session })
      // One that expired stays as it was, only to be read: the answer is now given on the PC.
      if (answeredHooks.delete(requestId) && ![...keys.values()].includes(key)) watch(key, { situation: 'working', text: 'Trabalhando no PC.', at: Date.now(), live: 'busy' })
    }
    if (!news) return
    tellTerminal(new Map(store.owned().map(row => [watchKey(row), row])))
    void observe().catch(() => {})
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
    const { situation, text } = askState(data)
    store.situate(sessionId, situation, text)
    return new Promise(resolve => {
      const timer = setTimeout(() => finish({ cancelled: true }), expiry - Date.now())
      const abort = () => finish({ cancelled: true })
      function finish(result: Data) {
        clearTimeout(timer)
        cancel.removeEventListener('abort', abort)
        pending.delete(requestId)
        hub.publish('pending.done', { id: requestId, session: sessionId })
        const other = [...pending.values()].find(item => item.data.session === sessionId)
        // While shutting down the open request stays on record, so the next start can tell that it was lost.
        if (!closed) try {
          if (!other) store.update(sessionId, 'em execução')
          const { situation, text } = other ? askState(other.data) : { situation: 'working' as const, text: null }
          store.situate(sessionId, situation, text)
        } catch (error) { note('Estado da conversa: ' + (error instanceof Error ? error.message : 'falha desconhecida')) }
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
        // All the options and the free text fit in one answer.
        if (Array.isArray(answer) && question.multiSelect && answer.length > 0 && answer.length <= Math.max(8, (question.options?.length ?? 0) + 1)) {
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

  /** Work that must reach the disk: a database held by another process is tried again instead of losing the end of a turn. */
  async function persist(work: () => void) {
    for (let attempt = 0; ; attempt++) {
      try { return work() } catch (error) {
        if (closed) return
        note('Banco local: ' + (error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida'))
        if (attempt >= 6) return
        await new Promise(resolve => setTimeout(resolve, 250 * 2 ** attempt))
      }
    }
  }

  /** Keeps a picture made by a tool as an attachment, so every screen can show it. */
  function keepImage(image: ToolImage): Attachment {
    const bytes = image.data
    const { id, chunkSize, parts } = uploads.open({ name: image.name ?? 'imagem.' + image.mime.split('/')[1], size: bytes.length, mime: image.mime })
    for (let index = 0; index < parts; index++) uploads.part(id, { index, data: bytes.subarray(index * chunkSize, (index + 1) * chunkSize).toString('base64') })
    return uploads.complete(id)
  }

  async function run(session: Data, input: string, mode: 'normal' | 'resume' | 'fork', attachments: LocalAttachment[] = [], chained = false) {
    const project = projectFor(session.project)
    if (busy(session.id)) throw new HttpError(409, 'Já há uma execução em andamento. Aguarde a resposta ou interrompa.')
    const extra = extras.get(session.id) ?? {}
    if (session.cwd) directories.delete(session.cwd)
    const cwd = session.cwd ? realDirectory(session.cwd) : usable(project).cwd
    if (!cwd || (!extra.trustedCwd && !session.card && projectAt(cwd) === undefined)) throw new HttpError(409, 'A pasta desta sessão não existe mais no PC.')
    const active: Active = { cancel: new AbortController() }
    starting.set(session.id, active)
    try {
      await cleared
      if (session.agent === 'claude') {
        await claudeSdk()
        // Between two items of the queue the conversation never left the OTG.
        if (session.providerId && mode !== 'fork' && !chained) {
          const active = await liveClaude(0)
          if (!active) throw new HttpError(503, 'Não foi possível conferir se este Claude Code já está rodando.')
          if (active.some(row => activeId(row) === session.providerId)) {
            throw new HttpError(409, 'Esta conversa está aberta no terminal do PC. Use “Continuar em cópia” para seguir daqui.')
          }
        }
      }
      begin(session, input || (attachments.length ? 'Veja os anexos.' : ''), mode, attachments, cwd, extra, active)
    } finally { starting.delete(session.id) }
  }

  function begin(session: Data, input: string, mode: 'normal' | 'resume' | 'fork', attachments: LocalAttachment[], cwd: string, extra: TurnExtras, active: Active) {
    if (input) store.append(session.id, 'user', input, Date.now(), attachments.length ? { attachments: attachments.map(({ path: _path, ...item }) => item) } : undefined)
    running.set(session.id, active)
    resuming.delete(session.id)
    store.update(session.id, 'em execução')
    store.situate(session.id, 'working', null)
    // A finished list belongs to the previous request; keeping it would show 100% while new work goes on.
    const tasks = list(store.get(session.id).todos)
    if (input && tasks.length && tasks.every(task => task.state === 'completed')) store.patch(session.id, { todos: null })
    const signal = active.cancel.signal
    const working = (phase: string, label = '') => {
      const current = activity.get(session.id)
      if (current?.phase !== phase || current.label !== label.slice(0, 220)) setActivity(session.id, { phase, label: label.slice(0, 220), since: Date.now() })
    }
    working('starting')
    const grants = grantsFor(session.id)
    let outcome: Outcome | undefined
    let spoke = false
    /** The run of tests going on, and the report it took the place of. */
    let testing: { id: string; tool: Tool; before: string | null; startedAt: number } | undefined
    /** Tools that wait for the owner did not start yet, whichever came first: the request or the tool itself. */
    const held = new Map<string, Tool | undefined>()
    /** The run that did not happen, or did not end, says nothing: the report of the last one that did stays. */
    const forgetTests = () => { if (testing) store.patch(session.id, { tests: testing.before }); testing = undefined }
    /** Test runs seen in the conversation. A command left in background says nothing about the result. */
    const watchTests = (tool: Tool | undefined) => {
      if (tool?.kind !== 'command' || !tool.input) return
      if (tool.state === 'running' && held.has(tool.id)) return void held.set(tool.id, tool)
      const own = testing?.id === tool.id ? testing : undefined
      if (tool.unfinished) { if (own) forgetTests(); return }
      const going = tool.state === 'running' || /running in (the )?background/i.test(tool.output ?? '')
      const tests = parseTests(tool.input, tool.output ?? '', going ? null : tool.state === 'error' ? 1 : 0, { startedAt: own?.startedAt ?? tool.startedAt, at: tool.endedAt })
      // The result cannot be told: what was known before stands, instead of "running" forever.
      if (!tests) { if (own) forgetTests(); return }
      if (going) testing = { id: tool.id, tool, before: testing ? testing.before : store.get(session.id).tests ?? null, startedAt: tests.startedAt ?? Date.now() }
      else if (own) testing = undefined
      store.patch(session.id, { tests: JSON.stringify(tests) })
    }
    const event = (role: string, text: string, data?: Data): number | undefined => {
      if (role === 'assistant') setDraft(session.id, null)
      if (role !== 'system' && text.trim()) spoke = true
      let seq: number | undefined
      // While shutting down, the last text is kept if the database is still open.
      try { seq = store.append(session.id, role, text, Date.now(), data) } catch (error) { if (!closed) throw error; return undefined }
      if (closed) return seq
      store.update(session.id, store.get(session.id).status)
      watchTests(data?.tool)
      return seq
    }
    const draft = (text: string | null) => setDraft(session.id, text)
    const env = { ...(extra.env ?? agentEnv()), ...(mark ? { [HOST_MARK]: mark } : {}) }
    // Antigravity has no automatic mode; for cards the policy answers what is left to ask.
    const chosenMode = extra.policy && session.agent === 'antigravity' ? (extra.policy === 'build' ? 'acceptEdits' : 'plan') : typeof session.mode === 'string' ? session.mode : undefined
    // The agents report the total of the whole conversation, so the newest value replaces the previous one.
    const usage = (next: Data) => {
      const merged = { ...store.usageOf(session.id), ...next }
      store.patch(session.id, { usage: JSON.stringify(merged) })
      hub.publish('usage', { session: session.id, usage: merged })
    }
    const prompt: Parameters<typeof claudeTurn>[4] = async ({ toolUse, ...data }) => {
      const decided = extra.policy && decide(extra.policy, data, extra.mcp?.name, cwd)
      if (decided) return decided
      if (typeof toolUse !== 'string') return ask(session.id, signal, data)
      const started = testing?.id === toolUse ? testing.tool : undefined
      held.set(toolUse, started)
      if (started) forgetTests()
      const answer = await ask(session.id, signal, data)
      const tool = held.get(toolUse)
      held.delete(toolUse)
      const denied = !answer.option || data.options?.find((option: Data) => option.id === answer.option)?.kind === 'deny'
      if (tool && !denied && !closed) watchTests({ ...tool, startedAt: Date.now() })
      return answer
    }
    const provider = (providerId: string) => {
      if (store.get(session.id).providerId !== providerId) store.update(session.id, store.get(session.id).status, providerId)
    }
    const toolSequences = new Map<string, number>()
    const markToolDone = (toolUseId: string) => {
      const sequence = toolSequences.get(toolUseId)
      if (sequence === undefined) return
      const doneSet = completedTools.get(session.id) ?? new Set<string>()
      doneSet.add('sub-' + sequence)
      completedTools.set(session.id, doneSet)
    }
    const common = {
      draft, activity: working, grants, env,
      mode: chosenMode,
      model: typeof session.model === 'string' && session.model ? session.model : undefined,
      effort: typeof session.effort === 'string' && session.effort ? session.effort : undefined,
      policy: extra.policy,
      mcpServers: extra.mcp ? { [extra.mcp.name]: { type: 'http', url: extra.mcp.url, headers: { Authorization: 'Bearer ' + extra.mcp.token } } } : undefined,
      todos: (tasks: Todo[]) => store.patch(session.id, { todos: JSON.stringify(tasks) }),
      usage,
      outcome: (value: Outcome) => { outcome = value },
      onTitle: (title: string) => { if (brief(title)) renameByAgent(session.id, title) },
      onImages: (toolUseId: string, images: ToolImage[]) => {
        const sequence = toolSequences.get(toolUseId)
        if (!sequence) return
        try { store.updateMessage(session.id, sequence, { attachments: images.slice(0, 8).map(keepImage) }) }
        catch (error) { note('Imagem de ferramenta: ' + (error instanceof Error ? error.message : 'falha desconhecida')) }
      },
      onToolUse: (toolUseId: string, sequence: number | undefined) => { if (sequence) toolSequences.set(toolUseId, sequence) },
      onToolUpdate: (sequence: number, tool: Tool) => { store.updateMessage(session.id, sequence, { tool }); watchTests(tool) },
      onToolDone: markToolDone,
      onFinal: (sequence: number) => { if (!closed) store.updateMessage(session.id, sequence, { final: true }) },
    }

    void (async () => {
      try {
        const heard = input && attachments.length ? await hear(attachments, transcriber()) : undefined
        // Without a text there is no turn: the conversation is only opened.
        if (session.agent === 'codex') {
          store.setApproval(session.id, store.setting('codexPolicy') === 'review' ? 'untrusted' : 'on-request')
          if (input) await codexTurn(cwd, input, session.providerId, signal, prompt, event, provider, store.setting('codexPolicy') || 'default', draft, { ...common, content: codexContent(input, attachments, heard) })
        } else if (session.agent === 'claude') {
          store.setApproval(session.id, 'default')
          if (input) await claudeTurn(cwd, input, session.providerId, active.cancel, prompt, event, provider, store.setting('claudeKey'), {
            ...common,
            content: claudeContent(input, attachments, heard),
            onMode: next => store.patch(session.id, { mode: next }),
            disallowedTools: extra.disallowedTools,
            isolated: extra.policy !== undefined,
            fork: mode === 'fork',
          })
        } else await antigravityTurn(cwd, input, attachments, session.providerId, signal, prompt, event, provider, {
          ...common, heard, mcp: extra.mcp, spent: store.usageOf(session.id), load: mode === 'resume', known: store.hasMessages(session.id), approval: value => store.setApproval(session.id, value),
        })
        // A turn that ends well but with nothing said or done is not a conclusion.
        if (!outcome || outcome.situation === 'done') outcome = spoke || !input ? { situation: 'done' } : { situation: 'error', reason: 'A IA terminou sem responder.' }
        if (outcome.situation !== 'done' && outcome.reason && !signal.aborted) event('system', outcome.reason)
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 500) : 'Falha na execução.'
        if (!outcome || outcome.situation === 'done') outcome = failure(message)
        if (!signal.aborted) await persist(() => { event('system', message) })
      }
      if (!closed) forgetTests()
      await finish(session.id, active, outcome, Boolean(input))
    })().catch(error => {
      running.delete(session.id)
      note('Fim de turno: ' + (error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida'))
    })
  }

  async function finish(sessionId: string, active: Active, outcome: Outcome, turn: boolean) {
    // Left as running on purpose: the next start finds the cut turn and continues it.
    if (closed) return
    if (active.cancel.signal.aborted) {
      const by = active.stoppedBy ?? 'agent'
      outcome = { situation: 'interrupted', by, reason: by === 'user' ? 'Você interrompeu a IA.' : 'A automação interrompeu a IA.' }
    }
    for (const entry of pending.values()) if (entry.data.session === sessionId) entry.finish({ cancelled: true })
    setDraft(sessionId, null)
    setActivity(sessionId, null)
    completedTools.delete(sessionId)
    const forced = sendNext.delete(sessionId)
    // After an error or a stop the queue waits for the person, unless they asked to send the next one now.
    let next = false
    await persist(() => {
      next = (outcome.situation === 'done' || forced) && store.queue(sessionId).length > 0
      store.closeTools(sessionId, outcome.situation)
      // With another message to send the work goes on, so nobody is told that it ended.
      if (next) return
      if (turn) store.settle(sessionId, statusOf(outcome), outcome, outcome.situation === 'done' ? doneText(store.lastText(sessionId)) : null)
      else { store.update(sessionId, 'pronta'); store.situate(sessionId, 'idle', null) }
    })
    if (closed) return
    running.delete(sessionId)
    if (next) await pump(sessionId, true)
    const row = store.get(sessionId)
    if (!busy(sessionId)) for (const listener of [...finished]) listener(row)
  }

  async function pump(sessionId: string, chained = false) {
    const next = store.queue(sessionId)[0]
    if (!next || busy(sessionId)) return
    store.dequeue(sessionId, next.id)
    publishQueue(sessionId)
    try {
      await run(store.get(sessionId), next.text, 'normal', uploads.use(next.attachments.map((item: Data) => item.id)), chained)
    } catch (error) {
      const reason = error instanceof Error ? error.message.slice(0, 300) : 'falha desconhecida'
      store.append(sessionId, 'system', 'Uma mensagem da fila não foi enviada: ' + reason + '\n\n' + next.text)
      store.settle(sessionId, 'erro', { situation: 'error', reason: brief('A mensagem da fila não foi enviada: ' + reason) }, null)
    }
  }

  /** The name given by the owner is never replaced. */
  function renameByAgent(sessionId: string, title: string) {
    const row = store.get(sessionId)
    if (row.titleBy !== 'user' && row.title !== brief(title, 120)) store.patch(sessionId, { title: brief(title, 120), titleBy: 'ai' })
  }

  /** Without a choice, this PC itself transcribes when it can. The sound of an attachment only leaves the PC for the provider the owner chose; speech the owner dictates may use any saved key. */
  function transcription(dictation = false) {
    const kind = store.setting('transcription') ?? (localVoice() ? 'local' : dictation ? ['gemini', 'openai'].find(name => store.setting(name + 'Key')) : undefined)
    return kind && (kind === 'local' ? localVoice() : store.setting(kind + 'Key')) ? kind : undefined
  }
  function transcriber(dictation = false) {
    const kind = transcription(dictation), key = kind && store.setting(kind + 'Key')
    if (kind === 'local') return transcribeHere
    return kind && key ? (item: LocalAttachment) => transcribe(kind, key, item, kind === 'gemini' && store.setting('voiceKind') === 'gemini' ? store.setting('voiceModel') : undefined) : undefined
  }

  async function dictated(upload: unknown): Promise<string> {
    const [item] = uploads.use([upload])
    if (!['audio', 'video'].includes(item.kind)) throw new HttpError(415, 'Este anexo não tem som para transcrever.')
    const listen = transcriber(true), { ready, reason } = abilities().transcription
    if (!listen || !ready) throw new HttpError(503, reason!, { setup: true })
    try { return await listen(item) } catch (error) {
      if (error instanceof HttpError) throw error
      throw new HttpError(422, 'Não foi possível transcrever este áudio.')
    }
  }

  /** Small enough for a watch or a list. It is kept beside the original, so it is made only once and leaves with it. */
  async function miniature(upload: string) {
    const [item] = uploads.use([upload])
    if (item.kind !== 'image') throw new HttpError(415, 'Este anexo não é uma imagem.')
    const file = join(dirname(item.path), 'miniatura.jpg')
    if (!existsSync(file)) {
      if (!installed('ffmpeg')) throw new HttpError(503, 'Instale o ffmpeg neste PC para ver miniaturas.')
      const { data } = await thumbnail(readPicture(readFileSync(item.path))).catch(error => { throw error instanceof HttpError ? error : new HttpError(422, 'Não foi possível abrir esta imagem.') })
      writeFileSync(file, data, { mode: 0o600 })
    }
    const { data, ...picture } = readPicture(readFileSync(file))
    return { ...picture, data: data.toString('base64') }
  }

  /** Who understands the spoken commands. Without a key and a model, or by choice, the PC itself answers, through Claude Code. */
  function interpreter() {
    const kind = store.setting('voiceKind') || voice?.kind, model = store.setting('voiceModel') || voice?.model
    if ((kind !== 'gemini' && kind !== 'openai') || !model) return undefined
    const apiKey = store.setting(kind + 'Key')
    return apiKey || process.env[kind === 'gemini' ? 'OTG_GEMINI_API_KEY' : 'OTG_OPENAI_API_KEY'] ? { kind, model, apiKey } : undefined
  }
  const installed = (name: string) => (agentEnv().PATH ?? '').split(delimiter).some(folder => folder && existsSync(join(folder, name)))

  /** What this PC can do, with the reason shown beside a disabled button. */
  function abilities() {
    const when = (ready: unknown, reason: string) => ({ ready: Boolean(ready), reason: ready ? null : reason })
    const ffmpeg = installed('ffmpeg')
    return {
      command: when(interpreter() || installed('claude'), 'Instale o Claude Code neste PC, ou salve uma chave e um modelo do Gemini ou da OpenAI.'),
      transcription: !ffmpeg ? when(false, 'Instale o ffmpeg neste PC para transcrever a fala.') : when(transcription(true), store.setting('transcription') === 'off' ? 'A transcrição está desligada neste PC. Ligue em Ajustes.'
        : 'Para falar sem chave, rode scripts/install-voice.sh na pasta do OTG deste PC. Ou salve uma chave do Gemini ou da OpenAI em Ajustes.'),
      terminal: when(installed('tmux'), 'Instale o tmux neste PC para usar o terminal.'),
      images: when(ffmpeg, 'Instale o ffmpeg neste PC para ver miniaturas.'),
    }
  }

  /** The choices above as they really are, after what is missing: null is nobody. "local" tells whether the engine of this PC is installed. */
  function inEffect() {
    const sound = installed('ffmpeg')
    return { local: localVoice(), transcription: (sound && transcription()) || null, dictation: (sound && transcription(true)) || null, command: interpreter()?.kind ?? (installed('claude') ? 'claude' : null) }
  }

  // Turns cut by a restart continue on their own, at most once every ten minutes per conversation.
  const resumeTimers = new Set<NodeJS.Timeout>()
  const later = (ms: number, work: () => void) => {
    const timer = setTimeout(() => { resumeTimers.delete(timer); work() }, ms)
    timer.unref()
    resumeTimers.add(timer)
  }
  const resumedAt = (row: Data) => Number(store.setting('resumed:' + row.id) ?? 0)

  function planResume(row: Data) {
    if (row.asked) store.append(row.id, 'system', 'O serviço do OTG reiniciou antes da sua resposta, e o pedido se perdeu. ' + row.asked)
    // The engine continues the sessions of its own cards.
    if (row.card) return
    // The answer was complete and only the end of the process was missing: asking again would repeat the work.
    const last = store.page(row.id, undefined, 10).findLast(message => message.role !== 'system')
    if (last?.role === 'assistant' && last.final) {
      store.settle(row.id, 'pronta', { situation: 'done' }, doneText(last.text))
      return later(timing.resume, () => { void pumpIfIdle(row.id) })
    }
    const reason = store.setting('autoResume') === 'off' ? 'a retomada automática está desligada' : !row.providerId ? 'a IA ainda não tinha começado'
      : !projects.has(row.project) ? 'o projeto não está mais cadastrado neste PC'
      : Date.now() - resumedAt(row) < 600_000 ? 'o serviço já tinha reiniciado há menos de dez minutos' : undefined
    if (reason) return giveUp(row.id, reason)
    resuming.add(row.id)
    later(timing.resume, () => { void resume(row, 0) })
  }

  async function resume(row: Data, attempt: number) {
    // Meanwhile the owner may have sent a message or stopped it.
    if (closed || !resuming.has(row.id)) return
    try {
      await run(store.get(row.id), row.asked ? RESTARTED + ' O pedido que estava aberto se perdeu; faça de novo se ainda precisar da resposta.' : RESTARTED, 'normal')
      store.configure('resumed:' + row.id, String(Date.now()))
    } catch (error) {
      if (closed || !resuming.has(row.id)) return
      const wait = timing.retries[attempt], message = error instanceof Error ? error.message : 'falha desconhecida'
      if (wait === undefined || (error instanceof HttpError && error.status === 409)) giveUp(row.id, message)
      else later(wait, () => { void resume(row, attempt + 1) })
    }
  }

  function giveUp(sessionId: string, reason: string) {
    resuming.delete(sessionId)
    const text = brief('O serviço reiniciou no meio do trabalho e a conversa não continuou sozinha: ' + reason.replace(/\.$/, '') + '.', 300)
    store.append(sessionId, 'system', text + ' Mande uma mensagem para seguir.')
    store.settle(sessionId, 'interrompida', { situation: 'interrupted', by: 'restart', reason: text }, 'Parou quando o serviço do OTG reiniciou.')
  }

  function folderOf(target: unknown): string {
    const data = object(target)
    if (data.session === undefined) return usable(projectFor(data.project)).cwd
    const sessionId = id(data.session, 'Sessão')
    const row = external.get(sessionId) ?? hooks().sessions.get(sessionId) ?? store.get(sessionId)
    if (row.project === HOME.id) throw new HttpError(403, HOME_ONLY)
    const cwd = row.cwd ? realDirectory(row.cwd) : usable(projectFor(row.project)).cwd
    if (!cwd) throw new HttpError(409, 'A pasta desta sessão não existe mais no PC.')
    return cwd
  }

  // Boards belong to the GitHub account, so they work without a project; issues need the project's repositories.
  function githubCall(data: Data) {
    return github(data.project === undefined ? homedir() : usable(projectFor(data.project)).cwd, data, store.setting('githubToken'), data.project === undefined)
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

  /** The same state for every screen: an open request, then the work here, then a terminal of the PC, then how the last turn ended. */
  function stateOf(row: Data, isRunning: boolean): Watched {
    const since = Number(row.situationAt ?? row.updated)
    if (isRunning) {
      const request = [...pending.values()].find(item => item.data.session === row.id)
      return request ? { ...askState(request.data), at: since } : { situation: 'working', text: workingText(activity.get(row.id)), at: since }
    }
    if (resuming.has(row.id)) return { situation: 'working', text: 'O serviço reiniciou; continuando de onde parou.', at: since }
    const outside = row.providerId ? terminal.get(watchKey(row)) : undefined
    if (outside && (outside.live === 'busy' || outside.live === 'waiting' || (outside.situation !== 'idle' && outside.at > since))) return outside
    const situation = row.situation in SITUATIONS ? row.situation as Situation : situationFrom(String(row.status))
    return { situation, text: row.situationText || SITUATIONS[situation].label, at: since, by: row.stoppedBy ?? undefined, live: outside?.live }
  }

  /** An unreadable conversation says so in its own line instead of emptying the list. */
  function line(row: Data): Data {
    try { return decorate(row) } catch (error) {
      note(`Conversa ${row.id} ilegível: ` + (error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida'))
      return { id: row.id, project: row.project, agent: row.agent, title: row.title, providerId: row.providerId ?? null, updated: row.updated, cwd: row.cwd ?? null, model: null, effort: null, mode: null,
        archived: Boolean(row.archived), pinned: Boolean(row.pinned), card: row.card ?? null, queued: 0, subagentsCount: 0, status: 'erro', state: 'error',
        situation: 'error', situationText: 'Não foi possível ler esta conversa no PC.', situationAt: row.updated, stoppedBy: null, progress: progressOf([]), tests: null, cardRef: null }
    }
  }

  function decorate(row: Data, includeSubagents = false, messages?: Data[]) {
    const isRunning = busy(row.id)
    const current = stateOf(row, isRunning)
    const state = activity.get(row.id) ?? (isRunning ? { phase: 'starting', label: '', since: row.updated || Date.now() } : undefined)
    const subagents = includeSubagents ? subagentsFor(row.id, messages) : []
    const { usage: _usage, todos: _todos, ...visible } = row
    return {
      ...visible,
      ...LEGACY[current.situation],
      archived: Boolean(row.archived),
      pinned: Boolean(row.pinned),
      card: row.card ?? null,
      queued: store.queue(row.id).length,
      model: row.model ?? null,
      effort: row.effort ?? null,
      ...(current.live ? { live: current.live } : {}),
      situation: current.situation, situationText: current.text, situationAt: current.at, stoppedBy: current.by ?? null,
      progress: progressOf(list(row.todos)), tests: report(row.tests), cardRef: cardRefs.get(row.id) ?? null,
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

  function stop(active: Active, by: Outcome['by']) {
    active.stoppedBy ??= by
    active.cancel.abort()
  }

  async function pumpIfIdle(sessionId: string) {
    if (!busy(sessionId) && store.get(sessionId).status === 'pronta') await pump(sessionId)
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
      if (!['geminiKey','openaiKey','claudeKey','githubToken','voiceKind','voiceModel','codexPolicy','transcription','autoResume','autoCards'].includes(key) || typeof data.value !== 'string' || data.value.length > 4096) throw new HttpError(400,'Configuração inválida.')
      if (key === 'voiceKind' && !['gemini','openai','claude'].includes(data.value)) throw new HttpError(400,'Provedor inválido.')
      if (key === 'transcription' && !['', 'off', 'local', 'gemini', 'openai'].includes(data.value)) throw new HttpError(400, 'Transcrição inválida.')
      if (key === 'autoCards' && !AUTO_CARDS.includes(data.value)) throw new HttpError(400, 'Opção inválida.')
      if (key === 'autoResume' && !['on', 'off'].includes(data.value)) throw new HttpError(400, 'Opção inválida.')
      if (key === 'codexPolicy' && !['review','default'].includes(data.value)) throw new HttpError(400,'Política inválida.')
      store.configure(key, data.value.trim())
      return reply({ ok: true })
    }
    if (request.path === '/v1/github') return reply(await githubCall(data))
    if (request.path === '/v1/start') {
      const project = usable(projectFor(data.project))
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
      try { await run(store.get(session.id), input, 'normal', attachments) } catch (error) {
        // What was asked stays in the conversation, which shows why it did not start.
        const reason = error instanceof Error ? error.message : 'falha desconhecida'
        store.append(session.id, 'user', input)
        store.append(session.id, 'system', reason)
        store.settle(session.id, 'erro', failure('Não começou: ' + reason), null)
        throw error
      }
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
      // A conversation of the OTG that was opened again in a terminal: the copy starts from what the agent saved.
      const own = original ? undefined : store.list().find(row => row.id === sessionId && row.providerId)
      if (own) original = { ...own, external: true, status: terminal.get(watchKey(own))?.live ? 'ativa fora do OTG' : 'histórico local' }
      if (!original) throw new HttpError(404, 'Histórico local não encontrado.')
      if (original.project === HOME.id) throw new HttpError(409, HOME_ONLY)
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
      const existing = fork ? undefined : store.byProvider(original.agent, original.providerId)
      const history = existing || original.agent === 'antigravity' ? [] : await transcript(original)
      const session: Data = existing || store.create(original.project, original.agent, (fork ? 'Cópia · ' : '') + original.title, original.providerId, original.cwd ?? null)
      if (!existing) {
        store.patch(session.id, { titleBy: original.titleBy ?? 'ai' })
        // The card of the conversation follows it from the terminal to the OTG; a copy is other work.
        const card = fork ? undefined : cardRefs.get(sessionId)
        if (card) setCardRef(session.id, card)
      }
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
      resuming.delete(session.id)
      const active = activeOf(session.id)
      if (active) {
        store.enqueue(session.id, text, attachments.map(({ path: _path, ...item }) => item), data.now === true)
        publishQueue(session.id)
        if (data.now === true) {
          sendNext.add(session.id)
          stop(active, 'user')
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
      if (data.action === 'rename') store.patch(session.id, { title: string(data.title, 'Título', 240).trim(), titleBy: 'user' })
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
      const active = activeOf(session.id)
      if (active) stop(active, 'user')
      else if (resuming.delete(session.id)) store.settle(session.id, 'interrompida', { situation: 'interrupted', by: 'user', reason: 'Você interrompeu a IA.' }, null)
      else throw new HttpError(409, 'A sessão não está em execução.')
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
      messages, before: older ? messages[0].sequence : null, running: busy(row.id), draft: drafts.get(row.id) ?? null, now: Date.now(),
      epoch: hub.epoch, seq: hub.seq, activity: activity.get(row.id) ?? null, queue: isExternal ? [] : queueView(row.id),
      usage: isExternal ? {} : store.usageOf(row.id), todos: isExternal ? talks.get(watchKey(row))?.todos ?? [] : list(row.todos), mode: row.mode ?? 'default',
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
      if (request.method === 'GET' && uploadRead) {
        const [, uploadId, content] = uploadRead
        return reply(!content ? uploads.status(uploadId) : request.query?.size === 'thumb' ? await miniature(uploadId) : uploads.content(uploadId, request.query?.part))
      }
      if (request.method === 'GET' && request.path === '/v1/inventory') {
        if (config.claudeHooks) syncHooks()
        const refreshing = discover()
        const [agents] = await Promise.all([
          detectAgents(),
          discoveryAt ? Promise.resolve() : refreshing,
        ])
        const externalSessions = [...new Map([...external, ...hooks().sessions]).values()].filter(row => listed(row.project)).map(externalView)
        const known = [...store.list().filter(row => projects.has(row.project)), ...externalSessions] as Data[]
        const waitingIds = new Set(allPending().map(({ data }) => data.session))
        const rank = (row: Data) => waitingIds.has(row.id) ? 2 : busy(row.id) || row.live ? 1 : 0
        const sessions = known.sort((a, b) => rank(b) - rank(a) || Number(b.updated) - Number(a.updated)).slice(0, INVENTORY_LIMIT)
          .map(row => row.external ? row : line(row))
        return reply({
          sessionsTotal: known.length,
          machine, settings: { codexPolicy: store.setting('codexPolicy') || 'default', transcription: store.setting('transcription') || 'off', autoResume: store.setting('autoResume') || 'on', autoCards: store.setting('autoCards') || 'all', voiceKind: store.setting('voiceKind') || voice?.kind, voiceModel: store.setting('voiceModel') || voice?.model, effective: inEffect(),
            configured: ['geminiKey','openaiKey','claudeKey','githubToken'].filter(key => store.setting(key)) }, discovering: Boolean(discovery), now: Date.now(),
          agents, capabilities: abilities(),
          projects: [...[...projects.values()].map(({ id, name }) => ({ id, name, repos: repos.get(id) ?? [], available: !unusable.has(id), reason: unusable.get(id) ?? null })),
            ...(sessions.some(row => row.project === HOME.id) ? [{ id: HOME.id, name: HOME.name, repos: [], available: false, reason: HOME_ONLY }] : []), ...rejected],
          sessions,
          pending: allPending().map(({ data }) => pendingView(data, true)),
        })
      }
      const detailRoute=/^\/v1\/sessions\/([a-z0-9._-]+)(?:\/before\/(\d{1,10}))?$/i.exec(request.path)
      if(request.method==='GET' && detailRoute){
        const [,sessionId,cursor]=detailRoute
        if (config.claudeHooks) syncHooks()
        const externalSession = hooks().sessions.get(sessionId) ?? external.get(sessionId)
        const rawSession = externalSession ?? store.get(sessionId)
        if (!rawSession.card && !listed(rawSession.project)) projectFor(rawSession.project)
        if (request.query?.full === '1') return reply(await fullDetail(rawSession, Boolean(externalSession), request.query.before))
        const transcriptRows = await transcript(rawSession)
        const extSubagents = externalSession ? extractSubagents(transcriptRows as { role: string; text: string }[], false) : undefined
        const session = externalSession
          ? {
              ...externalView(externalSession),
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
        return reply({session,messages:chunks.slice(start,end),before:start||null,running:busy(sessionId),draft:drafts.get(sessionId) ?? null,now:Date.now(),
          activity:activity.get(sessionId) ?? null,pending:allPending().filter(item=>item.data.session===sessionId).map(item=>pendingView(item.data,false))})
      }
      if (request.method !== 'POST') throw new HttpError(404, 'Operação inexistente.')
      const data = object(request.body)
      if (request.path === '/v1/runtime') {
        if (data.action === 'start-dev') usable(projectFor(data.project))
        // Starting a server or opening a tunnel twice is not the same as once; reading the log is.
        return data.action === 'logs' || !request.requestId ? reply(await runtime.action(data)) : await once(request, data, async () => reply(await runtime.action(data)))
      }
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
        return reply(await interpret(interpreter(), string(data.text, 'Comando', 4000), store.setting('claudeKey'), data.names))
      }
      if (request.path === '/v1/transcribe') {
        const listen = async () => reply({ text: await dictated(data.upload) })
        // The relay gives up on an answer after some seconds: the same request sent again waits for the work already going on.
        return request.requestId ? await once(request, data, listen) : await listen()
      }
      if (request.path === '/v1/revoke') {
        store.revoke(request.token)
        return reply({ ok: true })
      }
      return await once(request, data, () => mutate(request))
    } catch (error) {
      return errorReply(error)
    }
  }

  /** The same request sent again gets the first answer, and the work is not repeated. */
  async function once(request: Request, data: Data, work: () => Promise<Reply>): Promise<Reply> {
    const key = digest(request.token + ':' + id(request.requestId, 'ID da operação'))
    const fingerprint = serialized(data, request)
    // A client that lost the answer repeats the same ID while the first attempt may still be running.
    const repeated = inFlight.get(key)
    if (repeated?.fingerprint === fingerprint) return await repeated.result
    const previous = store.reserve(key, fingerprint)
    if (previous) return previous
    const result = work().catch(errorReply).then(answer => { store.complete(key, answer); return answer })
    inFlight.set(key, { fingerprint, result })
    try { return await result } finally { inFlight.delete(key) }
  }

  /** A part of an attachment is larger than any other request, and only a paired device sends one. */
  const bodyLimit = (method: string, path: string, token: string) =>
    method === 'POST' && /^\/v1\/uploads\/[a-f0-9-]{36}\/part$/.test(path) && store.authorized(token) ? 2 * 1024 * 1024 : undefined

  /** After a gap the relay may have lost events, so it hears again how each recent conversation is. */
  function resync() {
    const recent = Date.now() - 86_400_000
    said.clear()
    for (const row of store.list()) if (row.updated > recent) publishSession(line(row))
    for (const row of external.values()) if (terminal.has(watchKey(row))) publishSession(externalView(row))
  }

  /** The card of a conversation. Saying the same thing again changes nothing, so a listener may call it freely. */
  function setCardRef(sessionId: string, card: CardRef | null) {
    if (JSON.stringify(cardRefs.get(sessionId) ?? null) === JSON.stringify(card)) return
    store.setCardRef(sessionId, card)
    if (card) cardRefs.set(sessionId, card)
    else cardRefs.delete(sessionId)
    const outside = external.get(sessionId)
    if (outside) publishSession(externalView(outside))
    else store.onSession(sessionId)
  }

  const timers = [
    every(timing.observe, 'Terminais do PC', observe),
    every(60_000, 'Pastas dos projetos', checkProjects),
    every(600_000, 'Repositórios', registerRepositories),
    ...(config.claudeHooks ? [every(1500, 'Pedidos do terminal', syncHooks)] : []),
  ]
  for (const row of interrupted) try { planResume(row) } catch (error) { note('Retomada: ' + (error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida')) }

  /** Lets the automation run a session as if the owner had started it, in a folder it prepared. */
  const automation = {
    /** `created` runs before the agent starts, so the caller can record the session and never start it twice. */
    async start(options: { project: string; cwd: string; agent: string; title: string; card: string; text: string; model?: string; effort?: string; mode?: string; extras: TurnExtras }, created: (id: string) => void = () => {}): Promise<Data> {
      const session = store.create(options.project, options.agent, options.title.slice(0, 240), null, realpathSync(options.cwd))
      store.setExecutionOptions(session.id, options.model ?? null, options.effort ?? null)
      store.patch(session.id, { card: options.card, mode: options.mode ?? null, titleBy: 'user' })
      extras.set(session.id, { ...options.extras, trustedCwd: true })
      created(session.id)
      await run(store.get(session.id), options.text, 'normal')
      return store.get(session.id)
    },
    async send(sessionId: string, text: string, turn: TurnExtras) {
      extras.set(sessionId, { ...turn, trustedCwd: true })
      if (busy(sessionId)) { store.enqueue(sessionId, text, []); publishQueue(sessionId) }
      else await run(store.get(sessionId), text, 'normal')
    },
    interrupt(sessionId: string) { const active = activeOf(sessionId); if (active) stop(active, 'agent') },
    /** Gives the conversation back to the person, without the automation's restrictions. */
    release(sessionId: string) { extras.set(sessionId, { trustedCwd: true }) },
    /** "stoppedBy" and "reason" tell how the last turn ended; they are null while one is running. */
    get(sessionId: string): Data {
      const row = store.get(sessionId)
      return { ...row, running: busy(sessionId), usage: store.usageOf(sessionId), todos: list(row.todos), tests: report(row.tests), activity: activity.get(sessionId) ?? null,
        waiting: [...pending.values()].some(item => item.data.session === sessionId) }
    },
    /** Every answer of the last turn; empty while the agent has said nothing yet. */
    lastAnswer(sessionId: string) {
      const rows = store.page(sessionId, undefined, 400)
      return rows.slice(rows.findLastIndex(row => row.role === 'user') + 1).filter(row => row.role === 'assistant').map(row => row.text).join('\n\n')
    },
    pendingTitle: (sessionId: string): string | undefined => { const data = [...pending.values()].find(item => item.data.session === sessionId)?.data; return data && String(data.summary ?? data.title ?? data.questions?.[0]?.question ?? 'Pergunta') },
    queued: (sessionId: string) => store.queue(sessionId).length,
    onFinish(listener: (session: Data) => void) { finished.add(listener); return () => { finished.delete(listener) } },
    /** Called after every change of a conversation, also of the ones open in a terminal. It starts with the ones that may have changed while nobody listened. */
    onSession(listener: (change: SessionChange) => void) {
      watchers.add(listener)
      for (const row of store.list()) if (busy(row.id) || cardRefs.has(row.id) || interrupted.some(item => item.id === row.id)) store.onSession(row.id)
      return () => { watchers.delete(listener) }
    },
    setCardRef,
    /** A better name from the AI. It never replaces the one the owner wrote. */
    setTitle: renameByAgent,
  }

  return {
    handle, bodyLimit, projectAt, hub, automation, dns, projects, resync,
    setRemoteWatch: (value: boolean) => { remoteWatchers = value },
    close: () => {
      closed = true
      for (const entry of [...pending.values()]) entry.finish({ cancelled: true })
      for (const timer of timers) clearInterval(timer)
      for (const timer of [touching, ...draftTimers.values(), ...retelling.values(), ...resumeTimers]) clearTimeout(timer)
      store.onSession = () => {}
      store.onMessage = () => {}
      for (const active of [...running.values(), ...starting.values()]) active.cancel.abort()
      terminals.close(); runtime.close(); dns.close()
      if (temporary) rmSync(stateFolder, { recursive: true, force: true })
    },
  }
}
