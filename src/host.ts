import { codexMessages, codexTurn } from './codex.ts'
import { github, repositories } from './integrations.ts'
import { createIssueAnalysis } from './issue-analysis.ts'
import { arch, availableParallelism, homedir, platform, release, tmpdir, type as systemName, uptime, userInfo } from 'node:os'
import { randomUUID } from 'node:crypto'
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  ALERT_LIMITS, CAPABILITIES, LOCAL_OWNER, OTHERS, PROTOCOL, reaches, type Capability, type ChannelUse, type Feature, type Lock, type Machine, type MachineInfo, type Me, type Metrics, type Place, type PollInfo,
  type PollReply, type Principal, type QueueRun, type Ready, type TerminalTarget,
} from '../shared/contract.ts'
import { addTokens, type AgentUsage, type SessionContext, type SessionUsage, type SessionUsageDetail, type UsageReport, type UsageRow } from '../shared/usage.ts'
import {
  activeClaude, agentEnv, antigravityMessages, antigravityHistory, claudeMessages, claudeSdk, claudeTurn,
  detectAgents, extractSubagents, isCompact, knownModels, relist, SKIP, stopWatchingModels, watchModels, usableTitle, type AgentCapability, type Grants, type Project, type Rest, type SubagentInfo,
} from './agents.ts'
import { bootId } from './always/boot.ts'
import { antigravityTurn } from './antigravity.ts'
import { terminalEvents } from './claude-hook.ts'
import type { Extra } from './agents.ts'
import { createBeside } from './beside.ts'
import { cardDrafts, suggestCards } from './card-drafts.ts'
import { createSlash } from './slash.ts'
import { asideOf, isPaid, type Aside, type CardDraft, type SlashReport } from '../shared/slash.ts'
import { COMPACT_MIN, compactOf, contextOf, readContext, RESERVE } from './context.ts'
import { subagentsOf, subagentTalk } from './subagents.ts'
import { cloudIdentity } from './cloud/host-id.ts'
import { digest, errorReply, HttpError, id, object, reply, SPOKEN_LIMIT, STRANGER_LIMIT, string, type Data, type Request, type Reply } from './common.ts'
import { SITUATIONS, type CardRef, type Check, type Outcome, type SessionChange, type Situation, type TestReport, type ToolImage } from './contract.ts'
import { readPicture, thumbnail } from './kanban/evidence.ts'
import { clip } from './kanban/text.ts'
import { quotaOf } from './engine/ends.ts'
import { endOrphans, HOST_MARK } from './orphans.ts'
import { reachable } from './reach.ts'
import { createRetries, GO_ON, waitingState, whenOf, WENT_ON, type Cause } from './retries.ts'
import { askState, brief, doneText, failure, progressOf, workingText } from './situation.ts'
import { Store } from './store.ts'
import { antigravitySeen, codexSeen, createTalks, type Seen, type Talk } from './terminal-agents.ts'
import { parseTests } from './tests-report.ts'
import { createRuntime } from './runtime.ts'
import { createDns } from './dns.ts'
import { alsoSent, closeProgram, isForeign, openPrograms, saidElsewhere, seesPrograms, sentAs, stampOf, ttyOf, type Known, type Open } from './elsewhere.ts'
import { EventHub, eventStream } from './events.ts'
import { inBackground, SHARP, unsharpened, type Todo, type Tool } from './messages.ts'
import { claudeContent, codexContent, createUploads, hear, localMedia, type Attachment, type LocalAttachment } from './uploads.ts'
import { createUsage, type SessionSummary } from './usage/index.ts'
import { keepListsIn } from './model-lists.ts'
import { claudeKnown, defaultModel, ownDefaults, planOf } from './usage/plan.ts'
import { branchOf, files, gitAction, HIDDEN, ignored, inside, syncDown, typeOf } from './workspace.ts'
import { createTalk, hearSpoken } from './talk.ts'
import { createGovernor, createUse, HELD_TEXT, TALK_MARK, type GovernorTiming } from './governor.ts'
import { askedFor, createHelperGate, type HelperGate } from './helper-limits.ts'
import { otgAccess } from './otg-tools.ts'
import { createTeams, frontsOf, trimmed, type FrontInput, type TeamTiming } from './team/index.ts'
import type { Panel } from './team/panel.ts'
import type { Seen as FrontSeen } from './team/store.ts'
import { briefText, type Brief } from './team/words.ts'
import { deliveredIn, leftHere, placeFront, type Base } from './team/worktree.ts'
import { domainsFor, type DomainsCall, type WaitingWords } from './domain-tools.ts'
import type { Access } from './engine/mcp.ts'
import { isPriority, type Hold, type HoldWhy, type Priority, type Readings, type ResourcesReport, type WorkItem } from '../shared/resources.ts'
import { sharpen, type How } from './sharpen.ts'
import { unfinishedNote, type Cut } from './unfinished.ts'
import { isSharpen } from '../shared/sharpen.ts'
import { interpret, localSpeech, localVoice, transcribe, transcribeHere } from './voice.ts'
import { decide, type Policy } from './policy.ts'
import { findRepositories, isWorkFolder, mainFolder } from './repos.ts'
import { repoOf } from './projects/files.ts'
import { createOtgLatest } from './system/otg-latest.ts'
import { accountBoard, BOARD_NEEDS_ALL, LOCKED_HERE, requireCapability } from './routes.ts'
import { forPoll, refuseLeaving, STOPPING } from './work/index.ts'
import { createDispatch, isLocal, moduleFactories, type Activity, type Call, type HostContext, type HostModule, type ProjectPlace } from './modules.ts'
import { alertsFor, eventFor, knows, machineFor, wholeMachine } from './scope.ts'

type Pending = { data: Data; finish: (result: Data) => void }
type Active = { cancel: AbortController; /** Closes what the AI could use only in this turn. */ release?: () => void; /** The AI answered, and only what it left in background keeps the turn open. */ rest?: Rest; /** A message of the queue is on its way to it. */ handing?: boolean; /** The program of the AI, while it is open. */ program?: NonNullable<Parameters<NonNullable<Extra['onOpen']>>[0]>; stoppedBy?: Outcome['by']; /** Stopped only to go on from here. */ again?: boolean; /** Stopped to go on later, when its turn comes. */ paused?: HoldWhy; /** How many helpers it may still create by itself. */ gate?: HelperGate }
/** State of a conversation open in a terminal of the machine, seen from outside. */
type Watched = { situation: Situation; text: string; at: number; live?: Seen['live']; by?: Outcome['by']; said?: string
  /** It waits for an answer, but no program holds the conversation. */
  parked?: true }

const PENDING_HOURS = 12
const thousands = (tokens: number) => Math.max(1, Math.round(tokens / 1000))
const INVENTORY_LIMIT = 500
const DETAIL_LIMIT = 120_000

const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max'])
const MODES = new Set(['default', 'acceptEdits', 'plan', 'auto', SKIP])
const AUTO_CARDS = ['all', 'otg', 'off']
/** "resume" is the first wait before a conversation goes on by itself, and "retries" the ones of each new fall in a row, at most "most" of them.
 * "steady" is how long a turn has to go forward for the count to start over, "look" the time between two looks at the service of the AI and
 * "silent" how long a turn may give no sign before the screens say so. "settle" is how long the program of the AI may take to finish writing after a turn. "save" is the first wait before writing again to a busy database. */
const TIMING = { observe: 12_000, resume: 3000, retries: [10_000, 30_000, 120_000, 300_000, 600_000, 900_000], most: 8, steady: 300_000, save: 250, look: 10_000, silent: 600_000, settle: 30_000, governor: {} as Partial<GovernorTiming>, team: {} as Partial<TeamTiming>, machine: undefined as (() => Readings) | undefined, online: reachable as (agent: string, env: NodeJS.ProcessEnv) => Promise<boolean | undefined> }
const LEFT_QUEUE = 'Esta mensagem já saiu da fila.'

/** What the automation adds to a session it starts. Nothing here can come from a remote client. */
export type TurnExtras = { env?: NodeJS.ProcessEnv; mcp?: { name: string; url: string; token: string }; disallowedTools?: string[]; trustedCwd?: boolean; policy?: Policy }

/** Creates the card of a general conversation in a project. Repeating it gives the same card. */
export type CardMaker = (session: string, project: Project) => Promise<CardRef>
/** after: the card it was put after. Missing when the panel is of a version without the sequence. */
export type MadeCard = CardRef & { after?: string }
/** Creates several cards from what a conversation found. Repeating one of them gives the same card. With "sequence", each one comes after the one before it in the list. */
export type CardsMaker = (session: string, project: Project, drafts: CardDraft[], from: 'review' | 'answer' | 'ai', sequence?: boolean) => Promise<MadeCard[]>
/** What an AI may do from a conversation, besides its own tools. Closed at the end of the turn. */
export type ConversationTools = (session: string, access: Access) => { mcp: NonNullable<TurnExtras['mcp']>; close: () => void }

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

const LEVELS = [...EFFORTS]
const optionOf = (agent: string, model: string) => { const list = knownModels(agent).filter(item => item.id !== 'default'); return list.find(item => item.id === model) ?? list.find(item => item.resolved === model) }
/** A pair the model takes, by the list of the agent: the nearest effort that is not above the wanted one, or none for a model without this setting. */
function fitted(agent: string, model: string | null, effort: string | null): QueueRun {
  const takes = model ? optionOf(agent, model)?.efforts : undefined
  if (!effort || !takes || takes.includes(effort)) return { model, effort }
  return { model, effort: takes.findLast(level => LEVELS.indexOf(level) < LEVELS.indexOf(effort)) ?? takes[0] ?? null }
}

/** Why this folder cannot be used now, or undefined when it can. */
function folderProblem(cwd: string): string | undefined {
  try {
    if (!statSync(cwd).isDirectory()) return 'O caminho do projeto não é uma pasta.'
    accessSync(cwd, constants.R_OK | constants.X_OK)
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'A pasta do projeto não existe mais nesta máquina.'
      : code === 'EACCES' ? 'Sem permissão para abrir a pasta do projeto.' : 'A pasta do projeto não pôde ser aberta.'
  }
}

/** What an agent reads first in a general conversation, whichever agent it is. */
const GENERAL_GUIDE = `# Pedidos sobre esta máquina

Esta conversa não é de um projeto: os pedidos são sobre a própria máquina (instalar, verificar, configurar, liberar espaço).

- Confira como está antes de mudar, e diga o que encontrou.
- Antes de instalar, apagar, reiniciar ou alterar configuração, explique o que vai fazer e o que pode parar.
- Depois de mudar, confira de novo e conte o resultado.
- Para trabalhar no código de um projeto, sugira abrir uma sessão nele.
`

const statusOf = (outcome: Outcome) => outcome.situation === 'done' ? 'pronta' : outcome.situation === 'interrupted' ? 'interrompida' : 'erro'
const situationFrom = (status: string): Situation => status === 'erro' ? 'error' : status === 'interrompida' ? 'interrupted' : status === 'pronta' ? 'done' : status === 'em execução' ? 'working' : 'idle'

/** The fields of before the contract, for the apps already installed. They say the same as the situation, never something else. */
const LEGACY: Partial<Record<Situation, { status: string; state: string }>> = {
  working: { status: 'em execução', state: 'running' }, question: { status: 'aguardando', state: 'waiting_input' }, permission: { status: 'aguardando', state: 'waiting_input' },
  blocked: { status: 'erro', state: 'error' }, error: { status: 'erro', state: 'error' }, interrupted: { status: 'interrompida', state: 'interrupted' },
  done: { status: 'pronta', state: 'completed' }, idle: { status: 'pronta', state: 'completed' },
  // A turn that waits to go on by itself is not over.
  queued: { status: 'em execução', state: 'running' },
}

function sessionState(status: string, isRunning: boolean): string {
  if (status === 'aguardando') return 'waiting_input'
  if (status === 'em execução' || isRunning) return 'running'
  if (status === 'erro') return 'error'
  if (status === 'interrompida') return 'interrupted'
  if (status === 'pronta') return 'completed'
  return 'idle'
}

/**
 * A lock is open when it is not written. Anything else than true closes it, so a typing mistake never opens the machine. The one of the
 * devices is the other way around: nobody asked for it before it existed, so it only opens with its name written.
 */
export function locksOf(remote: unknown): Record<Lock, boolean> {
  const open = (name: Lock) => remote === undefined || remote === true || (typeof remote === 'object' && remote !== null && [undefined, true].includes((remote as Data)[name]))
  return { ops: open('ops'), terminal: open('terminal'), desktop: open('desktop'), devices: typeof remote === 'object' && remote !== null && (remote as Data).devices === true }
}

const VERSION: string = (() => { try { return String(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version) } catch { return '0' } })()

export function createHost(config: Data, store: Store, given: Partial<typeof TIMING> = {}) {
  const timing = { ...TIMING, ...given }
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
  // What was added or taken out on the screens stands over host.json, which is never rewritten.
  const panel = store.panelProjects()
  const hidden = new Set(panel.filter(row => row.hidden).map(row => String(row.path)))
  const realOf = (folder: string) => { try { return realpathSync(folder) } catch { return folder } }
  const repos = new Map<string, string[]>()
  /** The name somebody wrote for each project, or the one of its folder. It only shows when the folder is not a repository. */
  const titles = new Map<string, string>(), owned = new Map<string, string>()
  const scan = (project: Project) => {
    if (!titles.has(project.id)) titles.set(project.id, project.name)
    const own = repoOf(project.cwd)
    if (own) owned.set(project.id, own); else owned.delete(project.id)
    nameAll()
    void repositories(project.cwd).then(found => repos.set(project.id, found)).catch(() => {})
  }
  /** A project is its repository, so it has the same name on every machine. Another copy of it on this one also says its folder. */
  function nameAll() {
    const first = new Map<string, Project>()
    const rank = (project: Project) => (unusable.has(project.id) ? 4 : 0) + (configured.has(project.id) ? 0 : 2) + (basename(project.cwd).toLowerCase() === owned.get(project.id)!.split('/').at(-1)!.toLowerCase() ? 0 : 1)
    for (const project of projects.values()) {
      const repo = owned.get(project.id)?.toLowerCase(), before = repo && first.get(repo)
      if (repo && (!before || rank(project) < rank(before) || (rank(project) === rank(before) && project.cwd.length < before.cwd.length))) first.set(repo, project)
    }
    for (const project of projects.values()) {
      const repo = owned.get(project.id), name = repo?.split('/').at(-1), folder = basename(project.cwd)
      project.name = !repo || !name ? titles.get(project.id) ?? project.name : first.get(repo.toLowerCase()) === project ? name : name + ' (' + (folder === name ? basename(dirname(project.cwd)) : folder) + ')'
    }
  }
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
    if (hidden.has(realOf(entry.cwd))) continue
    if (ignored(realOf(entry.cwd))) { note(`Projeto “${name}” fora do painel: ${HIDDEN}`); continue }
    configured.set(projectId!, entry.cwd)
    projects.set(projectId!, { id: projectId!, name: panel.find(row => !row.hidden && row.path === realOf(entry.cwd))?.name ?? name, cwd: entry.cwd })
  }
  for (const row of panel) if (!row.hidden && !ignored(String(row.path)) && !projects.has(row.id) && ![...configured.values()].some(cwd => realOf(cwd) === row.path)) {
    configured.set(row.id, row.path)
    projects.set(row.id, { id: row.id, name: row.name, cwd: row.path })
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
   * Conversations opened in the home folder itself, which no project covers. They are shown and followed like the others, and go on from
   * here for whoever reaches the whole machine and may open a general conversation, which can do as much. The folder is too wide to hand
   * to a paired device: its files, git and terminal stay closed until the owner registers it.
   */
  const HOME: Project = { id: 'pasta-pessoal', name: 'Pasta pessoal', cwd: homedir() }
  const HOME_ONLY = 'Os arquivos, o git e o terminal da pasta pessoal ficam fechados no OTG. Para abri-los, inclua a pasta nos projetos desta máquina.'
  const HOME_WHO = 'Só quem pode abrir conversa geral nesta máquina continua uma conversa da pasta pessoal.'
  try { HOME.cwd = realpathSync(HOME.cwd) } catch { /* Without a home folder nothing matches it. */ }
  /** The reserved project of the conversations that belong to no folder. Each one is only of who opened it. */
  const GENERAL = { id: 'geral', name: 'Conversa geral' }
  const listed = (projectId: unknown) => projectId === HOME.id || projects.has(String(projectId))
  const checkProjects = () => { for (const project of projects.values()) checkProject(project) }
  checkProjects()
  // Every repository below the configured folders is a project too, so a session or a card can start in any of them.
  function registerRepositories() {
    if (config.autoProjects === false) return
    const known = new Set([...projects.values()].map(project => project.cwd))
    // A folder taken out of the panel is still searched: the repositories inside it were not taken out.
    for (const found of findRepositories([...known, ...hidden])) if (!known.has(found.cwd) && !projects.has(found.id) && !hidden.has(found.cwd)) { projects.set(found.id, found); scan(found) }
  }
  for (const project of projects.values()) scan(project)
  registerRepositories()
  /** A folder that holds other projects: the place to work on several of them, or to create a new one. A repository with others inside is still itself. */
  const isRoot = (project: Project) => !owned.has(project.id) && [...projects.values()].some(other => other !== project && other.cwd.startsWith(project.cwd === '/' ? '/' : project.cwd + sep))
  /** A conversation in a folder that is not a repository may have created one: it becomes a project without a restart. */
  function lookInside(project: Project | undefined): void {
    if (!project || config.autoProjects === false || existsSync(join(project.cwd, '.git'))) return
    const known = new Set([...projects.values()].map(item => item.cwd))
    let fresh = false
    for (const found of findRepositories([project.cwd])) if (!known.has(found.cwd) && !projects.has(found.id) && !hidden.has(found.cwd)) { projects.set(found.id, found); scan(found); fresh = true }
    if (fresh) projectsChanged()
  }
  const voice = config.voice && ['gemini', 'openai'].includes(config.voice.kind) && /^[a-z0-9._-]+$/i.test(config.voice.model) ? config.voice : undefined
  if (config.voice && !voice) note('Comandos por voz: o provedor ou o modelo em "voice" é inválido e foi ignorado.')
  const hours = Number(config.pendingHours ?? PENDING_HOURS)
  const pendingHours = hours > 0 && hours <= 168 ? hours : PENDING_HOURS
  if (pendingHours !== hours) note('pendingHours deve ficar entre 0 e 168; usando ' + PENDING_HOURS + '.')
  const machine = { id: id(config.id, 'Máquina'), name: string(config.name ?? config.id, 'Nome') }
  const runtime = createRuntime(projects, config)
  const dns = createDns(store)
  const running = new Map<string, Active>()
  /** What the turn in course already told about its use. */
  const fresh = new Map<string, SessionUsage>()
  // Between the request and the agent process, so a second message waits in the queue instead of starting another one.
  const starting = new Map<string, Active>()
  const activeOf = (sessionId: string) => running.get(sessionId) ?? starting.get(sessionId)
  const busy = (sessionId: string) => running.has(sessionId) || starting.has(sessionId)
  const hub = new EventHub()
  let remoteWatchers = false
  let localWatchers = 0
  const watched = () => remoteWatchers || localWatchers > 0
  const extras = new Map<string, TurnExtras>()
  const sendNext = new Set<string>()
  /** The last sign of each running turn. */
  const signs = new Map<string, number>()
  const temporary = !config.database || config.database === ':memory:'
  const stateFolder = temporary ? mkdtempSync(join(tmpdir(), 'otg-anexos-')) : join(String(config.database) + '.anexos')
  const stateDir = process.env.OTG_STATE_DIR || (temporary ? stateFolder : dirname(String(config.database)))
  const uploads = createUploads(store, stateFolder, row => tellAll('upload', row, { owner: store.upload(row.id)?.owner ?? null }))
  /** Every event says whose it is; the relay and the local streams filter by it and take the field out. */
  const tellAll = (type: string, data: Data, scope: Place) => { hub.publish(type, { ...data, scope }) }
  const finished = new Set<(session: Data) => void>()
  const watchers = new Set<(change: SessionChange) => void>()
  const cardRefs = store.cardRefs()
  /** What the check of the end of each conversation says, so that no screen calls finished what is not. */
  const checks = new Map<string, Check>()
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

  const between = store.between(), interrupted = store.recover()
  store.recoverDrafts()
  /** Requests that were open when the service stopped. The AI makes them again when it goes on, so here they are only shown. */
  const lost = new Map<string, Data[]>()
  // Also of the conversations that were already waiting to go on when it stopped once more.
  const waited = new Set(store.retries().filter(row => row.next !== null).map(row => row.session))
  for (const { id, session, data, expiry } of store.asks()) {
    if (expiry <= Date.now() || !(waited.has(session) || interrupted.some(row => row.id === session))) { store.closeAsk(id); continue }
    lost.set(session, [...lost.get(session) ?? [], { ...data, ...(data.options ? { options: [] } : {}), id, session, expiry, again: true }])
  }
  function dropLost(session: string) {
    const open = lost.get(session)
    if (!open?.length) return
    lost.delete(session)
    for (const { id } of open) { store.closeAsk(id); tellAll('pending.done', { id, session }, placeOfSession(session)) }
  }
  // A host that was killed leaves its agents behind. They stop before anything of the same conversations goes on.
  const mark = config.database && config.database !== ':memory:' ? digest(String(config.database)).slice(0, 16) : undefined
  const cleared = mark ? endOrphans(mark).then(count => { if (count) console.error('Agentes de uma execução anterior encerrados: ' + count + '.') }, () => {}) : Promise.resolve()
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
    tellAll('session', { session }, placeOfRow(session))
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
  store.onMessage = (session, message, updated) => { tellAll(updated ? 'message.update' : 'message', { session, message }, placeOfSession(session)) }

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
      if (watched()) tellAll('draft', { session, offset, text: after.slice(offset) }, placeOfSession(session))
    }, 80))
  }
  const keeping = new Map<string, NodeJS.Timeout>()
  function setDraft(session: string, text: string | null) {
    if (text) drafts.set(session, text.slice(-64_000))
    else drafts.delete(session)
    publishDraft(session)
    // A turn that is cut by the closing still ends after it, when the database is gone.
    if (!closed && !keeping.has(session)) keeping.set(session, setTimeout(() => { keeping.delete(session); store.keepDraft(session, drafts.get(session) ?? null) }, 1000))
  }
  const retelling = new Map<string, NodeJS.Timeout>()
  function setActivity(session: string, value: Data | null) {
    if (value) activity.set(session, value)
    else activity.delete(session)
    // It may be what a pause waits for.
    if (value) governor.step(session)
    tellAll('activity', { session, activity: value }, placeOfSession(session))
    // The line of the session carries this text too, at a pace a list can follow.
    if (value && !retelling.has(session)) retelling.set(session, setTimeout(() => { retelling.delete(session); if (!closed) store.onSession(session) }, 1500))
  }
  const queueView = (session: string) => store.queue(session).map(({ position: _position, how: _how, ...row }) => row)
  const publishQueue = (session: string) => { tellAll('queue', { session, queue: queueView(session) }, placeOfSession(session)) }

  function projectFor(projectId: unknown, who?: Principal): Project {
    const project = projects.get(id(projectId, 'Projeto'))
    // Out of reach is the same as not there: the answer does not tell that it exists.
    if (!project || (who && !reaches(who, placeOfProject(project)))) throw new HttpError(404, 'Projeto não cadastrado.')
    return project
  }

  const placeOfProject = (project: Project): Place => ({ project: project.id, path: project.cwd })
  /** Whose a conversation is. One in a worktree kept somewhere else is still in the folder of its project. */
  function placeOfRow(row: Data): Place {
    const base = projects.get(row.project)?.cwd, cwd = typeof row.cwd === 'string' && row.cwd ? row.cwd : undefined
    const path = cwd && (!base || cwd === base || cwd.startsWith(base + sep)) ? cwd : base ?? null
    return { project: row.project ?? null, path, owner: row.owner ?? null, ...(row.kind === 'general' ? { general: true } : {}) }
  }
  /** Something of a conversation nobody can find any more is told to nobody but who has everything. */
  function placeOfSession(sessionId: string): Place {
    const outside = external.get(sessionId)
    try { return placeOfRow(outside ?? store.get(sessionId)) } catch { return { project: null, path: null, owner: null } }
  }
  const sees = (who: Principal, row: Data) => reaches(who, placeOfRow(row))
  function sessionFor(value: unknown, who: Principal): Data {
    const row = store.get(id(value, 'Sessão'))
    if (!sees(who, row)) throw new HttpError(404, 'Sessão não encontrada.')
    return row
  }
  /** An AI in the home folder reaches everything, so seeing the conversation is not enough to talk to it. */
  function mayWork(row: Data, who: Principal): Data {
    if (row.project === HOME.id && !(wholeMachine(who) && who.can.includes('sessions.general'))) throw new HttpError(403, HOME_WHO)
    return row
  }
  const ownerOf = (who: Principal) => isLocal(who) ? null : who.id

  /** An attachment is of who sent it and of whoever sees a conversation that shows it. */
  const shownIn = new Map<string, string[]>()
  function uploadFor(value: unknown, who: Principal, write = false): string {
    const uploadId = id(value, 'Anexo'), row = store.upload(uploadId)
    const missing = new HttpError(404, 'Anexo não encontrado ou expirado.')
    if (!row) throw missing
    if (isLocal(who) || (row.owner ? row.owner === who.id : write && who.role === 'admin')) return uploadId
    if (write) throw missing
    let sessions = shownIn.get(uploadId)
    if (!sessions?.length) {
      sessions = store.uploadSessions(uploadId)
      if (shownIn.size > 2000) shownIn.clear()
      shownIn.set(uploadId, sessions)
    }
    if (sessions.length ? !sessions.some(session => reaches(who, placeOfSession(session))) : row.owner || who.role !== 'admin') throw missing
    return uploadId
  }
  function attachmentsOf(value: unknown, who: Principal): LocalAttachment[] {
    if (Array.isArray(value)) for (const item of value.slice(0, 10)) uploadFor(item, who)
    return uploads.use(value)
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

  /**
   * A conversation in background that stopped and whose program ended. Claude Code lists it for good, without a process, so nobody else writes
   * in it: it goes on from here like any saved one, instead of in a copy for each answer.
   */
  const isParked = (row: Data) => row.kind === 'background' && !(Number(row.pid) > 0) && !/^(busy|working|running)$/.test(String(row.status ?? row.state ?? ''))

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
      titleBy: previous?.titleBy ?? named, request: previous?.request ?? (typeof row.firstPrompt === 'string' ? unsharpened(row.firstPrompt).slice(0, 2000) : undefined),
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

  const left = new Map<string, { at: number; out: boolean }>()
  /** Whether an .otgignore leaves out the repository of this folder, or the folder when there is none. A project around it does not show it either. */
  function leftOut(real: string): boolean {
    const main = mainOf(real), kept = left.get(main)
    if (kept && Date.now() - kept.at < 60_000) return kept.out
    if (left.size > 2000) left.clear()
    const out = ignored(main)
    left.set(main, { at: Date.now(), out })
    return out
  }

  // A session belongs to the deepest registered project that contains its folder.
  function projectAt(cwd: unknown): Project | undefined {
    const real = realDirectory(cwd)
    if (!real || leftOut(real)) return
    let best: Project | undefined
    for (const project of projects.values()) {
      if (project.cwd !== real && !real.startsWith(project.cwd === '/' ? '/' : project.cwd + sep)) continue
      if (!best || project.cwd.length > best.cwd.length) best = project
    }
    return best
  }

  const generalRoot = join(stateDir, GENERAL.id)
  /** The folder of the general conversations of one person. Each has their own, because the agents keep notes and history by folder. */
  function generalFolder(owner: string | null): string {
    const folder = join(generalRoot, owner ? digest(owner).slice(0, 16) : 'dono')
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    directories.delete(generalRoot)
    for (const name of ['CLAUDE.md', 'AGENTS.md']) if (!existsSync(join(folder, name))) writeFileSync(join(folder, name), GENERAL_GUIDE, { mode: 0o600 })
    // A repository around the state folder neither lists nor commits what is in here.
    if (!existsSync(join(generalRoot, '.gitignore'))) writeFileSync(join(generalRoot, '.gitignore'), '*\n', { mode: 0o600 })
    return realpathSync(folder)
  }
  /** A project may contain the state folder, and what is private there cannot be listed as a conversation of the project. */
  function isGeneral(cwd: unknown) {
    const real = realDirectory(cwd), root = real && realDirectory(generalRoot)
    return Boolean(root) && (real === root || real!.startsWith(root + sep))
  }

  /** The files of a folder. What is inside the general folders is reached only by a general conversation, and not by a project that contains them. */
  function filesCall(target: unknown, data: Data, who: Principal): Data {
    const root = folderOf(target, who)
    if (!isGeneral(root) && who.id !== LOCAL_OWNER && typeof data.path === 'string') {
      const wanted = join(root, data.path), real = (path: string) => { try { return realpathSync(path) } catch { /* It does not exist. */ } }
      // A file that does not exist yet is judged by its folder.
      const at = real(wanted) ?? real(dirname(wanted)), general = real(generalRoot)
      if (at && general && (at + sep).startsWith(general + sep)) throw new HttpError(403, 'Esta pasta guarda conversas gerais, e cada uma é só de quem abriu.')
    }
    return files(root, data)
  }

  const mains = new Map<string, { at: number; folder: string }>()
  /** The listings ask this of the same folders again and again. */
  function mainOf(real: string): string {
    const kept = mains.get(real)
    if (kept && Date.now() - kept.at < 60_000) return kept.folder
    if (mains.size > 2000) mains.clear()
    const folder = mainFolder(real)
    mains.set(real, { at: Date.now(), folder })
    return folder
  }
  /** The project of a folder: the one that contains it, or the one of the repository when it is a worktree of it kept somewhere else. */
  function projectOf(cwd: unknown): Project | undefined {
    const inside = projectAt(cwd)
    if (inside) return inside
    const real = realDirectory(cwd), main = real && mainOf(real)
    return main && main !== real ? projectAt(main) : undefined
  }
  /** Where a conversation found on the machine is listed. */
  const placeOf = (cwd: unknown): Project | undefined => isGeneral(cwd) ? undefined : projectOf(cwd) ?? (realDirectory(cwd) === HOME.cwd ? HOME : undefined)

  const ADOPTED = 200
  /**
   * A folder where somebody opened an AI in a terminal becomes a project by itself: the whole repository, or only the folder when there is
   * none. It is kept like the ones added on the screens, and does not come back when somebody takes it out.
   */
  function adopt(cwd: unknown): Project | undefined {
    const known = placeOf(cwd)
    if (config.autoProjects === false || projects.size >= ADOPTED) return known
    const real = realDirectory(cwd), folder = real && mainOf(real)
    // A repository inside a folder with several of them is the project, not the folder around it.
    if (known && !(folder && known !== HOME && folder.startsWith(known.cwd + sep) && existsSync(join(folder, '.git')))) return known
    if (!folder || leftOut(real) || isGeneral(real) || !isWorkFolder(folder, HOME.cwd, [stateDir, tmpdir()].map(realOf))) return known
    if ([...hidden].some(path => folder === path || folder.startsWith(path + sep))) return known
    try { return projects.get(addProject({ path: folder }, false).id) } catch { return known }
  }

  // Live Claude processes: one global `claude agents --json` call, cached briefly.
  let live: { at: number; rows: Data[] | null; pending?: Promise<Data[] | null>; next?: Promise<Data[] | null> } = { at: 0, rows: null }
  function liveClaude(maxAge = 15_000): Promise<Data[] | null> {
    // One that began before the question does not know what opened since. Who decides by it waits for another, the same for all who ask meanwhile.
    if (live.pending) return maxAge ? live.pending : live.next ??= live.pending.then(() => live.pending ?? lookClaude())
    if (live.at && Date.now() - live.at < maxAge) return Promise.resolve(live.rows)
    return lookClaude()
  }
  function lookClaude(): Promise<Data[] | null> {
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
        const project = adopt(row.cwd)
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
        const project = adopt(row.cwd)
        if (project) record(next, project, 'antigravity', row, 'atividade desconhecida')
      }
      agy = next
      agyAt = Date.now()
      if (!closed) publish(live.rows)
    })().catch(() => { agyAt = Date.now() }).finally(() => { agyRunning = false })
  }

  // ---- Conversations open in a terminal of the machine. The state is kept on disk, so a restart does not tell old news again.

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

  // ---- A conversation of the OTG that went on in a terminal: the same one, so what was said there is said here too, once.

  const parts = new Map<string, Known>()
  for (const row of store.db.prepare("SELECT name, value FROM settings WHERE name LIKE 'elsewhere:%'").all()) try { const kept = JSON.parse(String(row.value)); if (Number.isInteger(kept?.base) && Array.isArray(kept.sent)) parts.set(String(row.name).slice(10), kept) } catch { /* Found out again. */ }
  function keepPart(sessionId: string, value: Known | undefined) {
    if (value) parts.set(sessionId, value); else parts.delete(sessionId)
    store.configure('elsewhere:' + sessionId, value ? JSON.stringify(value) : '')
  }
  const folderFor = (row: Data) => String(row.cwd ?? projects.get(row.project)?.cwd ?? '')
  const stampFor = (row: Data) => row.providerId ? stampOf(String(row.agent), String(row.providerId), folderFor(row)) : undefined
  /** What was sent before there was a note of it: the messages of the conversation itself. */
  const partOf = (row: Data): Known => {
    const known = parts.get(row.id)
    if (known) return known
    // With files, or together with one that was not heard, it went with something around it.
    const sent = store.page(row.id, undefined, Number.MAX_SAFE_INTEGER).filter(message => message.role === 'user').map(message => sentAs(String(message.text), Boolean(message.attachments || message.since)))
    return { base: 0, sent, old: sent.length }
  }
  /** What the AI answered here to the last messages of the OTG, as many as were not read yet from what its program saved. */
  function answersOf(sessionId: string, count: number): string[] {
    const all = store.page(sessionId, undefined, Number.MAX_SAFE_INTEGER)
    let at = all.length
    for (let left = count; left && at;) if (all[--at]!.role === 'user') left--
    return all.slice(at).filter(message => message.role === 'assistant').map(message => String(message.text))
  }
  /** The end of a turn of the OTG. What the program saved until here is of that turn, unless somebody wrote in the middle of it: it is read once, when nothing else goes on. */
  function noteStamp(sessionId: string) {
    const row = store.get(sessionId), stamp = stampFor(row), known = parts.get(sessionId)
    if (known && stamp && stamp !== known.stamp) keepPart(sessionId, { ...known, stamp, unread: true })
  }

  /** Right after a turn of the OTG its program may still be writing the end of it. */
  const settled = (row: Data) => Date.now() - Number(row.finished ?? 0) > timing.settle
  const catching = new Map<string, Promise<void>>()
  /** A reading that failed. Nothing is lost by it: the same is read again later, each time less often. A turn that begins here does not wait for that. */
  const failed = new Map<string, { stamp: string; times: number; until: number }>()
  /** Brings what was said in a terminal. "mine" is the turn that is about to begin here, which waits for it. */
  function catchUp(sessionId: string, mine = false): Promise<void> {
    const going = catching.get(sessionId)
    if (going) return mine ? going.catch(() => {}).then(() => catchUp(sessionId, true)) : going
    const work = (async () => {
      const row = store.get(sessionId), stamp = stampFor(row), known = parts.get(sessionId)
      if (closed || (!mine && busy(sessionId)) || !stamp) return
      if (stamp === known?.stamp && (mine || !known.unread || !settled(row))) return
      const last = failed.get(sessionId)
      if (!mine && last?.stamp === stamp && Date.now() < last.until) return
      const part = partOf(row)
      let entries: Data[]
      try { entries = await transcript({ ...row, cwd: folderFor(row), external: true }) as Data[] } catch (error) {
        const times = last?.stamp === stamp ? last.times + 1 : 0
        failed.set(sessionId, { stamp, times, until: Date.now() + Math.min(3_600_000, timing.settle * 2 ** Math.min(times, 10)) })
        throw error
      }
      failed.delete(sessionId)
      // A turn passed here while it was read, or this service is closing.
      if (closed || (!mine && busy(sessionId)) || parts.get(sessionId) !== known || store.get(sessionId).providerId !== row.providerId) return
      const found = saidElsewhere(entries, part, Number(row.finished ?? 0), answersOf(sessionId, part.sent.length))
      store.atomic(() => {
        for (const entry of found) store.append(sessionId, String(entry.role), String(entry.text), entry.at ?? null, entry.tool ? { tool: entry.tool } : undefined)
        if (found.length) store.update(sessionId, store.get(sessionId).status)
        keepPart(sessionId, { base: entries.length, sent: [], stamp })
      })
    })().finally(() => catching.delete(sessionId))
    catching.set(sessionId, work)
    return work
  }
  const caughtUp = (sessionId: string, mine = false) => catchUp(sessionId, mine).catch(error => note('Conversa continuada no terminal: ' + (error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida')))

  /** Conversations open in a terminal now, also the ones that only wait for the next message there. */
  let opened = new Map<string, Open>()
  const openAs = (row: Data): Open => { const pid = Number(row.pid); return { pid, tty: pid > 1 ? ttyOf(pid) : null } }
  function lookOpen(rows: Data[] | null): Map<string, Open> {
    const next = openPrograms()
    if (rows) for (const row of rows) { if (activeId(row) && !isParked(row) && isForeign(Number(row.pid))) next.set('claude:' + activeId(row), openAs(row)) }
    else for (const [key, item] of opened) if (key.startsWith('claude:')) next.set(key, item)
    return next
  }
  /** The conversation is open in another program, or it could not be told whether it is. */
  class Held extends HttpError {}
  /** Conversations whose queue stopped because of that. It goes on by itself when no other program has them. */
  const heldQueues = new Set<string>()
  /** Said to who tries to write where another program is writing. */
  const heldBy = ({ tty }: Open) => tty ? 'Esta conversa está aberta no terminal ' + tty + ' da máquina. Feche lá para continuar daqui.' : 'Esta conversa está aberta em um terminal da máquina. Feche lá para continuar daqui.'

  function claudeSeen(row: Data): Seen & { ask?: string; parked?: true } {
    // Interactive sessions say "status"; the ones in background say "state".
    const word = String(row.status ?? row.state ?? '')
    const ended = /^(done|completed|finished)$/.test(word) ? 'done' as const : /^(failed|error|crashed)$/.test(word) ? 'error' as const : /^(stopped|killed|cancell?ed)$/.test(word) ? 'interrupted' as const : undefined
    return { id: String(activeId(row) ?? ''), title: String(row.name ?? row.title ?? ''), cwd: String(row.cwd ?? ''), updatedAt: new Date(row.updatedAt || row.startedAt || 0).getTime() || 0,
      live: /^(busy|working|running)$/.test(word) ? 'busy' : /^(waiting|blocked|needs_input)$/.test(word) ? 'waiting' : 'idle', ended,
      ask: typeof row.waitingFor === 'string' ? row.waitingFor : undefined, ...(isParked(row) ? { parked: true as const } : {}) }
  }

  /** How a turn that ran in the terminal ended, read from the saved conversation. */
  async function endOf(agent: string, providerId: string, cwd: string, gone: boolean): Promise<Watched> {
    const at = Date.now(), state = gone ? undefined : 'idle' as const
    const done = (said?: string): Watched => ({ situation: 'done', text: said ? doneText(said) : 'Terminou na máquina.', at, live: state, said: said?.slice(0, 4000) })
    if (agent !== 'claude') return done()
    const messages = await claudeMessages(cwd, providerId).catch(() => []) as Data[]
    const last = messages.at(-1), said = messages.findLast(message => message.role === 'assistant')?.text
    if (last?.role === 'user' && /request interrupted|interromp/i.test(String(last.text).slice(0, 200))) return { situation: 'interrupted', text: 'Interrompida na máquina.', at, live: state, by: 'user' }
    if (last?.role === 'assistant') return done(String(last.text))
    if (gone) return { situation: 'error', text: 'O agente foi fechado no meio do trabalho.', at, said: said && String(said).slice(0, 4000) }
    return last ? { situation: 'idle', text: 'Parada na máquina.', at, live: state } : done()
  }

  function look(rows: Data[] | null) {
    const seen: (Seen & { agent: string; ask?: string; parked?: true })[] = [], blind = new Set<string>()
    const collect = (agent: string, read: () => (Seen & { ask?: string; parked?: true })[]) => { try { for (const item of read()) if (item.id) seen.push({ ...item, agent }) } catch { blind.add(agent) } }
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
    const open = [...terminal].filter(([key, state]) => (state.live || state.parked) && !blind.has(key.split(':')[0])).map(([key]) => key)
    for (const key of new Set([...current.keys(), ...open, ...events.keys()])) {
      const own = owned.get(key), event = events.get(key)
      // What went on from here left behind the question that the list of Claude Code still shows.
      const item = own && current.get(key)?.parked ? undefined : current.get(key)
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
      if (item?.parked && item.live === 'waiting') {
        // With the same time while it is the same question, so one that was given as finished does not come back.
        const same = old?.parked || old?.live === 'waiting' ? old : undefined
        watch(key, { situation: 'question', text: same?.situation === 'question' ? same.text : 'Espera sua resposta na máquina.', at: same?.at ?? at('question'), parked: true })
      } else if (item?.live === 'busy') watch(key, { situation: 'working', text: 'Em andamento na máquina.', at: at('working'), live: 'busy' })
      else if (item?.live === 'waiting') {
        const situation = item.ask ? /permiss|approv/i.test(item.ask) ? 'permission' : 'question' : old?.live === 'waiting' ? old.situation : 'question'
        watch(key, { situation, text: old?.live === 'waiting' && old.situation === situation ? old.text : 'Espera sua resposta na máquina.', at: at(situation), live: 'waiting' })
      } else if (old?.live === 'busy' || old?.live === 'waiting') {
        const ended = item?.ended
        if (ended) { watch(key, { situation: ended, text: ended === 'done' ? 'Terminou na máquina.' : ended === 'interrupted' ? 'Interrompida na máquina.' : 'Falhou na máquina.', at: Date.now(), ...(ended === 'interrupted' ? { by: 'user' as const } : {}) }); continue }
        const [agent] = key.split(':'), providerId = key.slice(agent.length + 1)
        closing.add(key)
        void endOf(agent, providerId, item?.cwd || folders.get(key) || homedir(), !item).then(state => {
          closing.delete(key)
          if (closed) return
          watch(key, state)
          tellTerminal(owned)
        })
      } else if (item?.agent === 'claude' && !item.ended) watch(key, { ...(old ?? { situation: 'idle', text: 'Aberta no terminal da máquina.', at: item.updatedAt || Date.now() }), live: 'idle' })
      else if (old?.parked) watch(key, undefined)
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
      const project = adopt(item.cwd)
      const active = !item.parked && (item.live !== 'idle' || (item.agent === 'claude' && !item.ended))
      if (project) record(next, project, item.agent, { ...item, live: active ? item.live : undefined }, active ? 'ativa fora do OTG' : item.parked ? 'histórico local' : 'atividade desconhecida')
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
    const was = opened
    opened = lookOpen(rows)
    for (const key of new Set([...was.keys(), ...opened.keys()])) if (was.get(key)?.pid !== opened.get(key)?.pid) changedKeys.add(key)
    for (const [key, row] of owned) {
      const id = String(row.id), known = parts.get(id)
      // A few at a time: Antigravity opens its program for each one. The others go in the next look.
      if ((known?.stamp || (changedKeys.has(key) && terminal.has(key))) && catching.size < 3 && !busy(id) && !atWork(key) && settled(row) && (known?.unread || stampFor(store.get(id)) !== known?.stamp)) void caughtUp(id)
    }
    for (const id of heldQueues) {
      const row = [...owned.values()].find(item => item.id === id)
      // Only Claude Code is found by its own list, which a machine without it never gives.
      if (row && (opened.has(watchKey(row)) || busy(id) || (!rows && row.agent === 'claude'))) continue
      heldQueues.delete(id)
      if (row && !store.get(id).card) void pump(id)
    }
    watchedOnce ||= rows !== null
    for (const row of external.values()) if (row.live && terminal.has(watchKey(row))) readTalk(row)
    readTalks.keep(new Set([...external.values()].filter(row => row.live).map(row => String(row.providerId))))
    for (const key of talks.keys()) if (!terminal.has(key)) talks.delete(key)
    for (const [key, row] of external) {
      const old = before.get(key)
      if ((row.live || old?.live) && (old?.live !== row.live || old?.status !== row.status || old?.title !== row.title)) changedKeys.add(watchKey(row))
    }
    for (const [key, row] of before) if (!external.has(key) && (row.live || terminal.has(watchKey(row)))) { said.delete(key); toldExternal.delete(key); tellAll('session.removed', { id: key }, placeOfRow(row)) }
    tellTerminal(owned)
  }

  /** The terminal that holds a conversation, for the screens. Without a name it is open and does not tell where. */
  const openView = (row: Data): { tty: string | null } | null => { const there = row.providerId ? opened.get(watchKey(row)) : undefined; return there ? { tty: there.tty } : null }
  const atWork = (key: string) => ['busy', 'waiting'].includes(terminal.get(key)?.live ?? '')

  function externalView({ request: first, hook: asking, ...row }: Data) {
    const watched = terminal.get(watchKey(row)), state = watched && resting(row.id, watched), talk = talks.get(watchKey(row))
    const situation = state?.situation ?? 'idle', request = talk?.request || first
    // A name without spaces is the nickname of a terminal, which says nothing about the work.
    const nickname = Boolean(request) && !/\s/.test(row.title)
    // An open request makes the conversation wait, whoever asks for its line, until something newer is known about it.
    const hook = ['question', 'permission'].includes(situation) && (asking === true || [...seenHooks.values()].some(item => item.session === row.id))
    return {
      ...row, ...lineUsage(row), model: row.model ?? null, effort: row.effort ?? null, archived: false, pinned: false, mode: null,
      ...(nickname ? { title: brief(request, 100), titleBy: 'auto' } : { titleBy: row.titleBy ?? 'auto' }),
      // These rows tell by the status whether the terminal still holds the conversation, so only the request changes it.
      status: hook ? 'aguardando' : asking ? 'ativa fora do OTG' : row.status, ...(hook ? { hook: true } : {}),
      state: hook || row.live === 'waiting' ? 'waiting_input' : !state ? sessionState(String(row.status), row.live === 'busy') : situation === 'done' || situation === 'idle' ? 'idle' : LEGACY[situation]?.state ?? 'idle', subagentsCount: 0,
      situation, situationText: state?.text ?? SITUATIONS.idle.label, situationAt: state?.at ?? row.updated, stoppedBy: state?.by ?? null, dismissed: state?.dismissed ?? false,
      openAt: openView(row), progress: progressOf(talk?.todos ?? []), tests: talk?.tests?.state === 'running' && situation !== 'working' ? null : talk?.tests ?? null, cardRef: cardRefs.get(row.id) ?? null, check: situation === 'done' ? checks.get(row.id) ?? null : null,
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
    // Any look that ends from now on is good enough here, and one after the other would never let the machine rest.
    const rows = await liveClaude(1)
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
      const project = known?.project ?? placeOf(cwd)?.id ?? (isGeneral(cwd) || leftOut(realDirectory(cwd) ?? String(cwd)) ? undefined : row.project)
      if (!listed(project) && own?.kind !== 'general') continue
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
  const seenHooks = new Map<string, { session: string; key: string; place: Place }>()
  function syncHooks() {
    const { sessions, requests, keys } = hooks()
    const latest = Math.max(0, ...terminalEvents(store).map(event => event.at))
    let news = latest > lastEvent
    lastEvent = latest
    for (const [requestId, { data }] of requests) if (!seenHooks.has(requestId)) {
      const key = keys.get(requestId)!, ask = askState(data), old = terminal.get(key)
      news = true
      const place = sessions.has(data.session) ? placeOfRow(sessions.get(data.session)!) : placeOfSession(data.session)
      seenHooks.set(requestId, { session: data.session, key, place })
      watch(key, { ...ask, at: old?.situation === ask.situation && old.text === ask.text ? old.at : Date.now(), live: 'waiting' })
      const row = sessions.get(data.session)
      if (row) tellExternal(row)
      tellAll('pending', { pending: pendingView(data, true) }, place)
    }
    for (const [requestId, { session, key, place }] of seenHooks) if (!requests.has(requestId)) {
      news = true
      seenHooks.delete(requestId)
      tellAll('pending.done', { id: requestId, session }, place)
      // One that expired stays as it was, only to be read: the answer is now given on the machine.
      if (answeredHooks.delete(requestId) && ![...keys.values()].includes(key)) watch(key, { situation: 'working', text: 'Em andamento na máquina.', at: Date.now(), live: 'busy' })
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
    dropLost(sessionId)
    store.openAsk(requestId, sessionId, data, expiry)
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
        tellAll('pending.done', { id: requestId, session: sessionId }, placeOfSession(sessionId))
        const other = [...pending.values()].find(item => item.data.session === sessionId)
        signs.set(sessionId, Date.now())
        // While shutting down the open request stays on record, so the next start can tell that it was lost.
        if (!closed) try {
          store.closeAsk(requestId)
          if (!other) store.update(sessionId, 'em execução')
          const { situation, text } = other ? askState(other.data) : { situation: 'working' as const, text: null }
          store.situate(sessionId, situation, text)
        } catch (error) { note('Estado da conversa: ' + (error instanceof Error ? error.message : 'falha desconhecida')) }
        resolve(result)
      }
      cancel.addEventListener('abort', abort, { once: true })
      const entry = { data: { ...data, id: requestId, session: sessionId, expiry }, finish }
      pending.set(requestId, entry)
      tellAll('pending', { pending: pendingView(entry.data, true) }, placeOfSession(sessionId))
    })
  }

  const placeOfRequest = (session: string): Place => { const row = hooks().sessions.get(session); return row ? placeOfRow(row) : placeOfSession(session) }

  function decision(data: Data, who: Principal) {
    const pendingId = id(data.pending, 'Pendência')
    const entry = pending.get(pendingId) ?? hooks().requests.get(pendingId)
    if (!entry && [...lost.values()].flat().some(data => data.id === pendingId && reaches(who, placeOfRequest(data.session)))) throw new HttpError(409, 'O OTG reiniciou antes da sua resposta. A IA vai perguntar de novo.')
    if (!entry || !reaches(who, placeOfRequest(entry.data.session)) || entry.data.expiry <= Date.now()) throw new HttpError(409, 'Pendência expirada ou já resolvida.')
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
      if (speakers.get(entry.data.session)?.id === who.id) spoke.set(entry.data.session, performance.now())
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

  /** SQLite says it could not write now, not that it never will: held by another process, disk with an error, or full. */
  const passing = (error: unknown) => [5, 6, 10, 13].includes(Number((error as { errcode?: unknown } | null)?.errcode) & 0xff)

  /** Work that must reach the disk: a database held by another process is tried again instead of losing the end of a turn. Giving up would leave the conversation working for ever, with nothing to stop. */
  async function persist(work: () => void) {
    for (let attempt = 0; ; attempt++) {
      try { return work() } catch (error) {
        if (closed) return
        note('Banco local: ' + (error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida'))
        if (attempt >= 6 && !passing(error)) return
        await new Promise(resolve => setTimeout(resolve, timing.save * 2 ** Math.min(attempt, 5)))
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

  type Delivery = { /** Said to the person in the place of a new message: the turn that stopped goes on. An empty one says nothing. */ note?: string; /** Between two items of the queue the conversation never left the OTG. */ chained?: boolean; /** Item of the queue that becomes this message. */ from?: string; /** What was asked before and the AI may not have heard. */ along?: Unheard; /** Spoken, or not written by a person. */ how?: How; /** This message stopped the turn before it. */ cut?: Cut }
  type Unheard = { how?: How; text: string; since: number; files: LocalAttachment[] }
  /** Why a conversation cannot work where it began. */
  function lostFolder(row: Data): string | undefined {
    if (row.kind === 'general') return
    const path = row.cwd ?? projects.get(row.project)?.cwd
    if (!path) return 'O projeto desta conversa não está mais cadastrado nesta máquina.'
    if (row.cwd) directories.delete(row.cwd)
    return (row.cwd ? !realDirectory(row.cwd) : folderProblem(path)?.includes('não existe mais')) ? 'A pasta ' + path + ' não existe mais nesta máquina.' : undefined
  }
  /** The conversation goes on in another folder. The one of the program of the AI belongs to the old folder, so a new one begins, which hears what was said here. */
  function moveTo(row: Data, to: { project?: string; cwd: string | null }, told: string) {
    retries.cancel(row.id)
    dropLost(row.id)
    store.atomic(() => {
      store.patch(row.id, { cwd: to.cwd, providerId: null, ...(to.project ? { project: to.project } : {}) })
      keepPart(row.id, undefined)
      store.append(row.id, 'system', told + ' A IA recebe um resumo do que foi dito até aqui.', Date.now(), { resumed: true })
    })
  }
  /** What was said, for an AI that was not here. */
  function saidBefore(sessionId: string): string {
    const rows = store.page(sessionId, undefined, 200).filter(row => ['user', 'assistant'].includes(String(row.role)) && String(row.text).trim())
    if (!rows.some(row => row.role === 'assistant')) return ''
    const lines: string[] = []
    for (let size = 0, i = rows.length - 1; i >= 0 && size < 12_000; i--) {
      const line = (rows[i]!.role === 'user' ? 'Pessoa: ' : 'IA: ') + clip(String(rows[i]!.text), 2500)
      size += line.length
      lines.unshift(line)
    }
    return 'Esta conversa começou em outra pasta, que não existe mais, e continua aqui. Os arquivos podem não ser os mesmos: confira antes de contar com eles. O que foi dito até aqui:\n\n' + lines.join('\n\n') + '\n\nMensagem de agora:\n\n'
  }

  /** The machine is about to stop: what works goes on until then, and nothing new begins. */
  const stopping = () => context.services.work?.quiet() === true
  const refuseStopping = () => { if (stopping()) throw new HttpError(409, STOPPING) }

  /** The other program that has this conversation open, and whether its AI is working. */
  async function holderOf(row: Data, chained = false): Promise<{ open: Open; working: boolean } | undefined> {
    const { providerId } = row, agent = String(row.agent)
    if (agent === 'claude') {
      // The person may have opened it during the turn before, so nothing goes without an answer. The queue asks again before it stops, and then goes on by itself.
      const active = await liveClaude(0) ?? (chained ? await liveClaude(0) : null)
      if (!active) throw new Held(503, 'Não foi possível conferir se este Claude Code já está rodando.')
      // The program of the turn before may still be in the list.
      const found = active.find(item => activeId(item) === providerId && !isParked(item) && isForeign(Number(item.pid)))
      return found && { open: openAs(found), working: claudeSeen(found).live === 'busy' }
    }
    const key = watchKey({ agent, providerId }), open = openPrograms().get(key)
    return open && { open, working: look(null).seen.some(item => watchKey({ agent: item.agent, providerId: item.id }) === key && item.live === 'busy') }
  }

  /** The same conversation is never written by two programs at once. */
  async function onlyHere(row: Data, chained = false) {
    const there = await holderOf(row, chained)
    if (there) throw new Held(409, heldBy(there.open))
  }

  /** What a terminal asks through its hook goes back to be asked there, and is not waited for here any more. */
  function giveBack(key: string) {
    const { requests, keys } = hooks()
    for (const [requestId, of] of keys) if (of === key && requests.has(requestId)) store.resolveHook(requestId, { cancelled: true })
  }

  /**
   * The conversation comes from the terminal to here, and it is the same one: the program there is closed, as somebody does before going on in
   * another window, and nothing is copied. One whose AI works is only cut when the person says so.
   */
  async function bringHere(row: Data, interrupt: boolean) {
    const key = watchKey(row)
    // The same conversation may be open in more than one window.
    for (let turn = 0; turn < 4; turn++) {
      const there = await holderOf(row)
      if (!there) break
      if (there.working && !interrupt) throw new HttpError(409, 'A IA ainda trabalha nesta conversa no terminal da máquina. Continuar aqui interrompe o que ela faz lá.', { force: true })
      if (!await closeProgram(there.open.pid)) throw new Held(409, heldBy(there.open))
      giveBack(key)
      watch(key, undefined)
    }
    publish(await liveClaude(0))
  }

  async function run(session: Data, input: string, mode: 'normal' | 'resume' | 'fork', attachments: LocalAttachment[] = [], delivery: Delivery = {}) {
    const general = session.kind === 'general', home = session.project === HOME.id, project = general || home ? undefined : projectFor(session.project)
    if (busy(session.id)) throw new HttpError(409, 'Já há uma execução em andamento. Aguarde a resposta ou interrompa.')
    refuseStopping()
    const extra = extras.get(session.id) ?? {}
    if (session.cwd) directories.delete(session.cwd)
    // The folder of a general conversation is made by the OTG, which makes another one when it is gone.
    if (general && session.cwd && !realDirectory(session.cwd)) {
      const path = generalFolder(session.owner ?? null)
      directories.delete(session.cwd)
      // Usually it is the same one, made again.
      if (!realDirectory(session.cwd)) { moveTo(session, { cwd: path }, 'A pasta desta conversa não existia mais, e ela continua em uma nova.'); session = store.get(session.id) }
    }
    const cwd = general ? realDirectory(session.cwd) ?? generalFolder(session.owner ?? null) : home ? HOME.cwd : session.cwd ? realDirectory(session.cwd) : usable(project!).cwd
    if (!cwd || (!general && !home && !extra.trustedCwd && !session.card && projectOf(cwd) === undefined)) throw new HttpError(409, 'A pasta desta sessão não existe mais na máquina.')
    const active: Active = { cancel: new AbortController() }
    // What this turn did not tell yet comes from the history. The cost is only known here, so the one already shown stays.
    const { costUsd } = usageOf(session).usage
    fresh.set(session.id, typeof costUsd === 'number' ? { costUsd } : {})
    starting.set(session.id, active)
    try {
      await cleared
      if (session.agent === 'claude') await claudeSdk()
      if (session.providerId && mode !== 'fork') await onlyHere(session, delivery.chained)
      // Before anything new is said, so the order here is the one in which it happened.
      if (session.providerId && mode === 'normal' && !delivery.chained) await caughtUp(session.id, true)
      // What the person wrote, also when it is the OTG that makes the conversation go on.
      const said = delivery.note === undefined ? input : lastRequest(session.id)?.text ?? ''
      active.gate = createHelperGate({ rules: () => governor.rules().helpers, text: said, model: () => String(session.model ?? usageOf(session).used?.model ?? ''), effort: () => String(session.effort ?? '') })
      // The ones of a card have their own tools.
      const access = session.card || extra.mcp || !conversationTools ? undefined : powersOf(session, project, said)
      const tools = access && conversationTools!(session.id, access)
      active.release = tools?.close
      try { begin(session, input || (attachments.length ? 'Veja os anexos.' : ''), mode, attachments, cwd, tools ? { ...extra, mcp: tools.mcp } : extra, active, delivery) }
      catch (error) { active.release?.(); throw error }
    } finally { starting.delete(session.id) }
  }

  function begin(session: Data, input: string, mode: 'normal' | 'resume' | 'fork', attachments: LocalAttachment[], cwd: string, extra: TurnExtras, active: Active, delivery: Delivery) {
    const { along } = delivery
    const asked = along && !isCompact(input) ? 'Antes desta mensagem a pessoa pediu o que segue, e uma queda pode ter impedido que chegasse a você. Se já chegou, não repita o que já fez.\n\n' + along.text + '\n\nMensagem de agora:\n\n' + input : input
    const words = input && !session.providerId && mode !== 'fork' && !isCompact(input) ? saidBefore(session.id) + asked : asked
    // A request that another message or the person stopped half way goes along with the new one, or the AI would never go back to it.
    const left = delivery.note === undefined && input && mode !== 'fork' && !/^\s*\//.test(input) ? leftOpen(session, delivery.cut) : undefined
    const files = [...along?.files ?? [], ...left?.files ?? [], ...attachments]
    // A new conversation of the program begins empty. One that is there and was never followed is followed from this message on.
    const kept = parts.get(session.id), part = !kept && !session.providerId ? { base: 0, sent: [] } : partOf(session)
    // One write: at any moment the message is in the queue or in the conversation, and once there the turn is known to be running.
    store.atomic(() => {
      if (delivery.from && !store.dequeue(session.id, delivery.from)) throw new HttpError(409, LEFT_QUEUE)
      if (delivery.note !== undefined) store.append(session.id, 'system', delivery.note, Date.now(), { resumed: true })
      else {
        // What waited to go on gave its place to this message, in the same write.
        store.dropRetry(session.id)
        if (input) store.append(session.id, 'user', input, Date.now(), attachments.length || along || left || delivery.how ? { ...(attachments.length ? { attachments: attachments.map(({ path: _path, ...item }) => item) } : {}), ...(along ? { since: along.since } : {}), ...(left?.cut === 'next' ? { over: left.over } : {}), ...(delivery.how ? { how: delivery.how } : {}) } : undefined)
      }
      // Whatever the turn before left on record is not of this one.
      store.keepDraft(session.id, null)
      if (!active.cancel.signal.aborted) store.noteStop(session.id, null)
      // The program of the AI will have this message too, and it must not come back from there as something new.
      if (words) keepPart(session.id, alsoSent(!kept && session.providerId ? { ...part, old: part.sent.length + 1 } : part, words, files.length > 0))
      store.update(session.id, 'em execução')
      store.situate(session.id, 'working', null)
    })
    running.set(session.id, active)
    const began = Date.now()
    signs.set(session.id, began)
    /** Any sign of the agent. After a good while of them the turn went forward, and the count of falls starts over. */
    let steady = false
    const alive = () => {
      signs.set(session.id, Date.now())
      if (!steady && !closed && Date.now() - began >= timing.steady) { steady = true; store.dropRetry(session.id) }
    }
    if (delivery.from) publishQueue(session.id)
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
      const going = tool.state === 'running' || inBackground(tool)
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
      // What was being written when the service began to stop is already kept, by the one who closed it.
      if (closed) return
      seq = store.atomic(() => {
        // The message takes the place of what was kept of it.
        if (role === 'assistant') store.keepDraft(session.id, null)
        return store.append(session.id, role, text, Date.now(), data)
      })
      alive()
      store.update(session.id, store.get(session.id).status)
      watchTests(data?.tool)
      return seq
    }
    const draft = (text: string | null) => setDraft(session.id, text)
    const env = { ...(extra.env ?? agentEnv()), ...(mark ? { [HOST_MARK]: mark } : {}), [TALK_MARK]: String(session.id) }
    // Antigravity has no automatic mode; for cards the policy answers what is left to ask.
    // Skipping belongs to the conversations of a person: in a card the reviewer only reads, and the coder keeps the isolation of each agent.
    const picked = typeof session.mode === 'string' ? session.mode : undefined
    const chosenMode = !extra.policy ? picked ?? usualMode(session.agent) : session.agent === 'antigravity' ? (extra.policy === 'build' ? 'acceptEdits' : 'plan')
      : picked && picked !== SKIP ? picked : extra.policy === 'build' ? 'auto' : undefined
    // Claude Code skips by itself, and still asks before the few commands it takes for a disaster.
    const approves = extra.policy ? extra.policy === 'build' && skipsPermissions() : chosenMode === SKIP && session.agent !== 'claude'
    // The agents report the total of the whole conversation, so the newest value replaces the previous one.
    const usage = (next: Data) => {
      fresh.set(session.id, { ...fresh.get(session.id), ...next })
      store.patch(session.id, { usage: JSON.stringify({ ...store.usageOf(session.id), ...next }) })
      tellAll('usage', { session: session.id, usage: usageOf(store.get(session.id)).usage }, placeOfSession(session.id))
    }
    const prompt: Parameters<typeof claudeTurn>[4] = async ({ toolUse, ...data }) => {
      const decided = extra.policy && decide(extra.policy, data, extra.mcp?.name, cwd)
      if (decided) return decided
      const allowed = approves && data.kind === 'permission' && data.options?.find((option: Data) => option.kind === 'once')
      if (allowed) return { option: allowed.id }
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
      draft, activity: working, grants, env, alive,
      mode: chosenMode, usualMode: extra.policy ? undefined : usualMode(session.agent),
      model: typeof session.model === 'string' && session.model ? session.model : undefined,
      effort: typeof session.effort === 'string' && session.effort ? session.effort : undefined,
      policy: extra.policy, helpers: active.gate,
      mcpServers: extra.mcp ? { [extra.mcp.name]: { type: 'http', url: extra.mcp.url, headers: { Authorization: 'Bearer ' + extra.mcp.token } } } : undefined,
      todos: (tasks: Todo[]) => store.patch(session.id, { todos: JSON.stringify(tasks) }),
      usage,
      onWindows: (windows: [string, number][]) => counting?.learn(session.agent, windows),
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
      compactAt: extra.policy ? undefined : compactOf(session.compactAt),
      onCommands: (commands: Data[]) => slash.learn(session.agent, cwd, commands),
      onOpen: (program: Active['program'] | null) => { active.program = program ?? undefined },
      onCompact: ({ auto, before, after }: { auto: boolean; before: number; after?: number }) => {
        spoke = true
        event('system', (auto ? 'Contexto compactado sozinho' : 'Contexto compactado') + (before && after && thousands(after) < thousands(before) ? ': de ' + thousands(before) + ' para ' + thousands(after) + ' mil tokens.' : '.'), { compacted: true })
      },
      onFinal: (sequence: number) => { if (!closed) store.updateMessage(session.id, sequence, { final: true }) },
    }

    void (async () => {
      try {
        const heard = input && files.length ? await hear(files, transcriber()) : undefined
        // The person's words are on record as they were written; only the AI gets the rest. What the OTG says to make it go on has nothing to sharpen.
        const sharp = delivery.note ? words : sharpened(session, words, along?.how === 'voice' ? 'voice' : delivery.how, files, cwd, input) + (left ? unfinishedNote(left.requests, left.cut) : '')
        // Without a text there is no turn: the conversation is only opened.
        if (session.agent === 'codex') {
          store.setApproval(session.id, chosenMode === SKIP ? 'never' : store.setting('codexPolicy') === 'review' ? 'untrusted' : 'on-request')
          if (input) await codexTurn(cwd, sharp, session.providerId, signal, prompt, event, provider, store.setting('codexPolicy') || 'default', draft, { ...common, content: codexContent(sharp, files, heard) })
        } else if (session.agent === 'claude') {
          store.setApproval(session.id, chosenMode === SKIP ? SKIP : 'default')
          if (input) await claudeTurn(cwd, sharp, session.providerId, active.cancel, prompt, event, provider, store.setting('claudeKey'), {
            ...common,
            content: claudeContent(sharp, files, heard),
            onMode: next => store.patch(session.id, { mode: next }),
            onRest: rest => {
              active.rest = rest ?? undefined
              // Kept until the turn ends: a service that falls meanwhile takes these with it, and the answer before them was not the end.
              if (rest?.tasks.length && !closed) store.keepRest(session.id, rest.tasks)
              if (rest) void handOver(session.id)
            },
            disallowedTools: extra.disallowedTools,
            isolated: extra.policy !== undefined,
            fork: mode === 'fork',
          })
        } else await antigravityTurn(cwd, sharp, files, session.providerId, signal, prompt, event, provider, {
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
      if (!closed) try { lookInside(projects.get(String(session.project))) } catch { /* The list stays as it was. */ }
    })().catch(error => {
      running.delete(session.id)
      note('Fim de turno: ' + (error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida'))
    })
  }

  /** What goes to the AI. The engine writes the requests of its own cards, and those are already as they should be. */
  function sharpened(session: Data, text: string, how: How | undefined, files: LocalAttachment[], cwd: string, asked = text): string {
    if (extras.get(session.id)?.policy || /^\s*\//.test(asked)) return text
    // The first request of a front goes with what it has to know of the others. The conversation shows only the request.
    const about = session.front && !session.providerId ? frontOf(session)?.brief : undefined
    return (about ? text + '\n\n' + SHARP.open + '\n' + about.replaceAll(SHARP.close, '') + '\n' + SHARP.close : '') || sharpen(text, { mode: store.setting('sharpen'), how: how ?? (files.some(item => item.kind === 'audio') ? 'voice' : undefined), cwd, whole: store.setting('delivery') === 'on',
      fronts: Boolean(conversationTools) && !session.front && governor.rules().children > 0 })
  }

  /**
   * The next message goes to the program that is still open, so neither the queue waits for what runs in background nor does that end.
   * After a failure the queue waits for the person, as between two turns.
   */
  async function handOver(sessionId: string, asked = false) {
    const active = running.get(sessionId), next = store.queue(sessionId)[0]
    if (!active?.rest || !next || active.handing || closed || stopping() || active.cancel.signal.aborted || !(active.rest.done || asked)) return
    const { rest } = active, row = store.get(sessionId)
    active.handing = true
    let sent = false
    try {
      const files = uploads.use(next.attachments.map((item: Data) => item.id))
      const heard = files.length ? await hear(files, transcriber()) : undefined
      const sharp = sharpened(row, next.text, next.how, files, folderFor(row))
      await rest.say(claudeContent(sharp, files, heard) ?? sharp, { ...(next.run ?? { model: row.model ?? null, effort: row.effort ?? null }), ...(extras.get(sessionId)?.policy ? {} : { mode: String(row.mode ?? usualMode(row.agent)) }) }, () => store.atomic(() => {
        // Taken out, or another one put before it, while the files were read.
        if (closed || active.cancel.signal.aborted || !store.dequeue(sessionId, next.id)) throw new HttpError(409, LEFT_QUEUE)
        store.append(sessionId, 'user', next.text, Date.now(), files.length || next.how ? { ...(files.length ? { attachments: files.map(({ path: _path, ...item }) => item) } : {}), ...(next.how ? { how: next.how } : {}) } : undefined)
        if (next.run) store.setExecutionOptions(sessionId, next.run.model, next.run.effort)
        active.gate?.heard(next.text)
        keepPart(sessionId, alsoSent(partOf(store.get(sessionId)), next.text, files.length > 0))
        const tasks = list(store.get(sessionId).todos)
        if (tasks.length && tasks.every(task => task.state === 'completed')) store.patch(sessionId, { todos: null })
        store.situate(sessionId, 'working', null)
        sent = true
      }))
      publishQueue(sessionId)
      setActivity(sessionId, { phase: 'thinking', label: '', since: Date.now() })
    } catch (error) {
      // It stays in the queue, and goes by the usual way when the turn closes.
      if (!closed && !(error instanceof HttpError && error.status === 409)) note('Fila: ' + (error instanceof Error ? error.message.slice(0, 200) : String(error)))
    } finally { active.handing = false }
    // It could not go there, and the person asked for it now: the usual way, which ends what runs in background.
    if (!sent && asked && active.rest && running.get(sessionId) === active && store.queue(sessionId)[0]?.id === next.id) return void stopFor(sessionId, active)
    // The AI may rest again, or the first one of the queue be another, by now.
    if (sent || (active.rest && store.queue(sessionId)[0]?.id !== next.id)) void handOver(sessionId, asked && !sent)
  }

  const endTurn = (sessionId: string, outcome: Outcome) => store.settle(sessionId, statusOf(outcome), outcome, outcome.situation === 'done' ? doneText(store.lastText(sessionId)) : null)

  async function finish(sessionId: string, active: Active, outcome: Outcome, turn: boolean) {
    active.release?.()
    // Left as running on purpose: the next start finds the cut turn and continues it.
    if (closed) return
    if (active.cancel.signal.aborted) {
      const by = active.stoppedBy ?? 'agent'
      outcome = { situation: 'interrupted', by, reason: by === 'user' ? 'Você interrompeu a IA.' : 'A automação interrompeu a IA.' }
    }
    // The service of the AI may be away without its program saying so in words we know.
    const alone = turn && !active.cancel.signal.aborted && !store.get(sessionId).card && store.setting('autoResume') !== 'off'
    if (alone && outcome.situation === 'error' && !outcome.network && await onlineFor(sessionId) === false) outcome = { ...outcome, network: true }
    if (closed) return
    const until = alone && outcome.situation === 'blocked' && outcome.reason ? quotaOf(outcome.reason, Date.now()) : undefined
    if (until) outcome = { ...outcome, reason: brief(outcome.reason!.replace(/\.$/, '') + '. A conversa continua sozinha ' + whenOf(until) + '.') }
    const cause: Cause | undefined = active.again ? 'silent' : until ? 'limit' : alone && outcome.network ? 'network' : alone && outcome.situation === 'error' && store.setting('delivery') === 'on' ? 'error' : undefined
    for (const entry of pending.values()) if (entry.data.session === sessionId) entry.finish({ cancelled: true })
    dropLost(sessionId)
    setDraft(sessionId, null)
    setActivity(sessionId, null)
    completedTools.delete(sessionId)
    // One that had answered, and only waited for what it left in background, has nothing half done.
    const answered = active.rest?.done === true
    const forced = sendNext.delete(sessionId), paused = active.cancel.signal.aborted && active.stoppedBy === 'agent' && !forced ? active.paused : undefined
    // After an error or a stop the queue waits for the person, unless they asked to send the next one now.
    let next = false
    await persist(() => store.atomic(() => {
      store.keepDraft(sessionId, null)
      store.keepRest(sessionId, null)
      store.noteStop(sessionId, null)
      next = (outcome.situation === 'done' || forced) && store.queue(sessionId).length > 0
      if (next || !cause) retries.cancel(sessionId)
      store.closeTools(sessionId, outcome.situation)
      // With another message to send the work goes on, so nobody is told that it ended. The next start of the service sees that this turn did.
      if (next) return store.update(sessionId, 'entre turnos')
      if (paused) governor.hold(sessionId, paused, true)
      if (turn) endTurn(sessionId, outcome)
      else { store.update(sessionId, 'pronta'); store.situate(sessionId, 'idle', null) }
      if (cause) retries.plan(sessionId, cause, until)
    }))
    if (closed) return
    running.delete(sessionId)
    signs.delete(sessionId)
    fresh.delete(sessionId)
    // A message may have come in after the queue was looked at, and before the turn left.
    if (next || (outcome.situation === 'done' && store.queue(sessionId).length)) await pump(sessionId, next ? outcome : undefined, undefined, forced && turn && !answered ? 'next' : undefined)
    const row = store.get(sessionId)
    if (row.providerId) void counting?.touch(row.agent, row.providerId)
    if (!busy(sessionId)) noteStamp(sessionId)
    if (!busy(sessionId)) for (const listener of [...finished]) listener(row)
    if (row.parent || row.front || teams.has(sessionId)) teams.kick()
    if (row.parent && turn && !busy(sessionId) && !governor.holdOf(sessionId) && !retries.of(sessionId)) tellParent(row)
  }

  /** Sends the first message of the queue. It only leaves the queue when it becomes a message, after everything was checked. "ended" is how the turn before it went. */
  async function pump(sessionId: string, ended?: Outcome, along?: Unheard, cut?: Cut) {
    const next = store.queue(sessionId)[0]
    // One that waits for its turn goes when the machine has room.
    if (busy(sessionId) || governor.holdOf(sessionId)) return
    // The person took it out while the turn before it was ending.
    if (!next) { if (ended) endTurn(sessionId, ended); return }
    // It stays between two turns, on record: it goes on when the stop is given up, or when the machine comes back.
    if (stopping()) return
    try {
      if (next.run) store.setExecutionOptions(sessionId, next.run.model, next.run.effort)
      await run(store.get(sessionId), next.text, 'normal', uploads.use(next.attachments.map((item: Data) => item.id)), { chained: Boolean(ended), from: next.id, along, how: next.how, cut })
    } catch (error) {
      if (closed) return
      if (!store.queue(sessionId).some(item => item.id === next.id)) return pump(sessionId, ended, along, cut)
      const reason = error instanceof Error ? error.message.slice(0, 300).replace(/\.$/, '') : 'falha desconhecida'
      if (error instanceof Held) heldQueues.add(sessionId)
      store.append(sessionId, 'system', 'A mensagem da fila não foi enviada: ' + reason + '. Ela continua na fila.')
      store.settle(sessionId, 'erro', { situation: 'error', reason: brief('A mensagem da fila não foi enviada: ' + reason + '.', 340) }, null)
    }
  }

  /** The name given by the owner is never replaced. */
  function renameByAgent(sessionId: string, title: string) {
    const row = store.get(sessionId)
    if (row.titleBy !== 'user' && row.title !== brief(title, 120)) store.patch(sessionId, { title: brief(title, 120), titleBy: 'ai' })
  }

  /** Without a choice, this machine itself transcribes when it can. The sound of an attachment only leaves the machine for the provider the owner chose; speech the owner dictates may use any saved key. */
  function transcription(dictation = false) {
    const kind = store.setting('transcription') ?? (localVoice() ? 'local' : dictation ? ['gemini', 'openai'].find(name => store.setting(name + 'Key')) : undefined)
    return kind && (kind === 'local' ? localVoice() : store.setting(kind + 'Key')) ? kind : undefined
  }
  function transcriber(dictation = false) {
    const kind = transcription(dictation), key = kind && store.setting(kind + 'Key')
    // The name and the declared type of a file say nothing about what is inside: only sound and video that end in themselves are opened.
    const guarded = (listen: (item: LocalAttachment) => Promise<string>) => async (item: LocalAttachment) => { await localMedia(item.path); return listen(item) }
    if (kind === 'local') return guarded(transcribeHere)
    return kind && key ? guarded(item => transcribe(kind, key, item, kind === 'gemini' && store.setting('voiceKind') === 'gemini' ? store.setting('voiceModel') : undefined)) : undefined
  }

  async function dictated(upload: unknown, who: Principal): Promise<string> {
    const [item] = attachmentsOf([upload], who)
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
      if (!installed('ffmpeg')) throw new HttpError(503, 'Instale o ffmpeg nesta máquina para ver miniaturas.')
      const { data } = await thumbnail(readPicture(readFileSync(item.path))).catch(error => { throw error instanceof HttpError ? error : new HttpError(422, 'Não foi possível abrir esta imagem.') })
      writeFileSync(file, data, { mode: 0o600 })
    }
    const { data, ...picture } = readPicture(readFileSync(file))
    return { ...picture, data: data.toString('base64') }
  }

  /** Who understands the spoken commands. Without a key and a model, or by choice, the machine itself answers, through Claude Code. */
  function interpreter() {
    const kind = store.setting('voiceKind') || voice?.kind, model = store.setting('voiceModel') || voice?.model
    if ((kind !== 'gemini' && kind !== 'openai') || !model) return undefined
    const apiKey = store.setting(kind + 'Key')
    return apiKey || process.env[kind === 'gemini' ? 'OTG_GEMINI_API_KEY' : 'OTG_OPENAI_API_KEY'] ? { kind, model, apiKey } : undefined
  }
  const installed = (name: string) => (agentEnv().PATH ?? '').split(delimiter).some(folder => folder && existsSync(join(folder, name)))

  /** What this machine can do, with the reason shown beside a disabled button. */
  function abilities() {
    const when = (ready: unknown, reason: string) => ({ ready: Boolean(ready), reason: ready ? null : reason })
    const ffmpeg = installed('ffmpeg')
    return {
      command: when(interpreter() || installed('claude'), 'Instale o Claude Code nesta máquina, ou salve uma chave e um modelo do Gemini ou da OpenAI.'),
      transcription: !ffmpeg ? when(false, 'Instale o ffmpeg nesta máquina para transcrever a fala.') : when(transcription(true), store.setting('transcription') === 'off' ? 'A transcrição está desligada nesta máquina. Ligue em Ajustes.'
        : 'Para falar sem chave, rode scripts/install-voice.sh na pasta do OTG desta máquina. Ou salve uma chave do Gemini ou da OpenAI em Ajustes.'),
      terminal: locks().terminal ? when(installed('tmux'), 'Instale o tmux nesta máquina para usar o terminal.') : when(false, LOCKED_HERE),
      images: when(ffmpeg, 'Instale o ffmpeg nesta máquina para ver miniaturas.'),
      // A project of another machine may begin here: it is cloned first.
      cloneStart: locks().ops ? when(installed('git'), 'O git não está instalado nesta máquina.') : when(false, LOCKED_HERE),
    }
  }

  /** The choices above as they really are, after what is missing: null is nobody. "local" tells whether the engine of this machine is installed. */
  function inEffect() {
    const sound = installed('ffmpeg')
    return { local: localVoice(), transcription: (sound && transcription()) || null, dictation: (sound && transcription(true)) || null, command: interpreter()?.kind ?? (installed('claude') ? 'claude' : null),
      // Who reads aloud. Null: the browser does it, when it can.
      speech: sound && localSpeech() ? 'local' : null }
  }

  const timersOnce = new Set<NodeJS.Timeout>()
  const later = (ms: number, work: () => void) => {
    const timer = setTimeout(() => { timersOnce.delete(timer); work() }, ms)
    timer.unref()
    timersOnce.add(timer)
  }

  /** Whether the service of the AI of a conversation answers. Several conversations ask at once after a restart, so one look serves all of them. */
  const looks = new Map<string, { at: number; answer: Promise<boolean | undefined> }>()
  function onlineFor(sessionId: string): Promise<boolean | undefined> {
    const agent = String(store.get(sessionId).agent), known = looks.get(agent)
    if (known && Date.now() - known.at < Math.min(3000, timing.look / 2)) return known.answer
    const answer = timing.online(agent, extras.get(sessionId)?.env ?? agentEnv()).catch(() => undefined)
    looks.set(agent, { at: Date.now(), answer })
    return answer
  }

  // Turns that were cut, had no network or met a limit of use go on by themselves. The engine continues the ones of its own cards.
  const retries = createRetries({ store, waits: [timing.resume, ...timing.retries], most: timing.most, lookMs: timing.look, online: onlineFor, go: goOn, giveUp, held: session => stopping() || governor.why(session) !== undefined })

  const useOf = createUse()
  /** Who works now, who waits and who stops for the others. */
  const governor = createGovernor({
    store, timing: timing.governor, read: timing.machine, quiet: () => closed || stopping(), use: ids => { const all = useOf(); return new Map(ids.flatMap(id => { const use = all.get(id); return use ? [[id, use]] : [] })) },
    running: () => [...new Set([...running.keys(), ...starting.keys()])].map(id => ({ ...workerOf(store.get(id)), free: !store.get(id).card && !activeOf(id)?.rest && !asking(id) })),
    worker: id => { try { return workerOf(store.get(id)) } catch { return undefined } },
    project: id => { try { const row = store.get(id); return row.kind === 'general' ? undefined : String(row.project) } catch { return undefined } },
    between: id => running.has(id) && ['thinking', 'starting', undefined].includes(activity.get(id)?.phase) && !store.toolOpen(id),
    stop: id => { const active = activeOf(id); if (active) { active.paused = governor.pausingOf(id)?.why; stop(active, 'agent') } },
    go: letGo,
    tell: id => { if (!closed) try { store.onSession(id) } catch { /* It is gone. */ } },
    changed: () => { if (!closed) hub.publish('resources', { resources: governor.brief() }) },
  })
  const asking = (sessionId: string) => [...pending.values()].some(item => item.data.session === sessionId)
  const workerOf = (row: Data) => ({ id: String(row.id), progress: progressOf(list(row.todos)).percent, since: store.askedAt(row.id) ?? Number(row.updated) })
  /** The turn of one that waited has come: it goes on from the middle, or begins with the message that was kept. */
  async function letGo(sessionId: string, { started }: Hold) {
    const row = store.get(sessionId)
    try {
      if (started) { retries.cancel(sessionId); return await goOn(sessionId, 'room') }
      const before = unheard(row)
      retries.cancel(sessionId)
      await pump(sessionId, undefined, before)
    } catch (error) {
      if (closed || busy(sessionId)) return
      const reason = brief('Não continuou depois da pausa: ' + (error instanceof Error ? error.message : 'falha desconhecida'), 300)
      store.append(sessionId, 'system', reason)
      store.settle(sessionId, 'erro', failure(reason), null)
    }
  }

  /** The conversations a person reaches, in the order in which they have their turn. */
  function resourcesFor(who: Principal): ResourcesReport {
    const use = useOf(), ids = [...new Set([...running.keys(), ...starting.keys(), ...governor.held()])]
    const rows = ids.flatMap(id => { try { return [store.get(id)] } catch { return [] } }), mine = rows.filter(row => sees(who, row))
    const items = governor.order(mine as (Data & { id: string })[], workerOf).map((row): WorkItem => {
      const hold = busy(row.id) ? undefined : governor.holdOf(row.id)
      return { ...workerOf(row), title: String(row.title), project: row.kind === 'general' ? null : String(row.project), agent: String(row.agent), card: Boolean(row.card), parent: row.parent ?? null,
        state: hold ? 'held' : asking(row.id) ? 'asking' : 'working', priority: governor.priority(row.id), own: governor.own(row.id), hold: hold ?? null, pausing: Boolean(governor.pausingOf(row.id)), ...use.get(row.id) }
    })
    return { readings: governor.readings(), ...governor.over(), rules: governor.rules(), night: governor.night(), items, others: rows.length - mine.length,
      projects: [...projects.values()].filter(project => reaches(who, placeOfProject(project))).map(({ id, name }) => ({ id, name, priority: governor.ofProject(id) })) }
  }
  function changeResources(data: Data, who: Principal) {
    const talks = (value: unknown): string[] => {
      if (value === undefined) return []
      if (!Array.isArray(value) || value.length > 100) throw new HttpError(400, 'Conversas inválidas.')
      return value.map(item => String(sessionFor(item, who).id))
    }
    if (data.action === 'rules') return governor.setRules(data.rules)
    const sessions = talks(data.sessions)
    if (data.action === 'priority') {
      const ids = Array.isArray(data.projects) ? data.projects.map(item => projectFor(item, who).id) : []
      if (data.working === true) sessions.push(...[...running.keys()].filter(id => sees(who, store.get(id))))
      if (data.priority !== null && !isPriority(data.priority)) throw new HttpError(400, 'Prioridade inválida.')
      if (!sessions.length && !ids.length) throw new HttpError(400, data.working === true ? 'Nenhuma conversa está trabalhando agora.' : 'Diga de que conversa ou projeto é a prioridade.')
      return governor.prefer({ sessions: [...new Set(sessions)], projects: ids }, data.priority)
    }
    if (!sessions.length) throw new HttpError(400, 'Diga quais conversas.')
    if (data.action === 'pause') {
      for (const id of sessions) {
        if (store.get(id).card) throw new HttpError(409, 'Esta conversa é de um card. Pause o card no Kanban.')
        const waiting = governor.holdOf(id)
        if (waiting) governor.hold(id, 'person', waiting.started)
        else if (activeOf(id)) governor.pause(id, 'person')
        else throw new HttpError(409, 'A sessão não está em execução.')
      }
      return
    }
    if (data.action === 'continue') {
      refuseStopping()
      for (const id of sessions) if (!governor.holdOf(id) && !governor.pausingOf(id)) throw new HttpError(409, 'Esta conversa não está pausada nem esperando.')
      for (const id of sessions) if (governor.holdOf(id)) void governor.begin(id, true); else { governor.keepOn(id); store.onSession(id) }
      return
    }
    throw new HttpError(400, 'Ação desconhecida.')
  }

  // ---- Fronts: one request divided into several conversations, here and in other machines. The plan is in src/team.

  type FrontFacts = { run: string; team: string; front: string; title: string; branch: string | null; at?: string; brief?: string; origin: { machine: string; machineName: string; session: string; title: string } }
  const frontOf = (row: Data): FrontFacts | undefined => { try { return typeof row.front === 'string' ? JSON.parse(row.front) : undefined } catch { return undefined } }
  const frontView = (row: Data) => { const facts = frontOf(row); return facts ? { id: facts.front, team: facts.team, title: facts.title, branch: facts.branch, origin: facts.origin } : null }
  /** Beside the folders of the cards, where the agents also find the general instructions of the person. */
  const frontsRoot = () => { const folder = join(homedir(), 'dev'); return typeof config.kanban?.worktrees === 'string' ? join(dirname(config.kanban.worktrees), 'otg-frentes') : existsSync(folder) ? join(folder, 'worktrees', 'otg-frentes') : join(stateDir, 'frentes') }
  const byRun = (run: string): Data | undefined => { const row = store.db.prepare('SELECT id FROM sessions WHERE run = ?').get(run); return row && store.get(String(row.id)) }
  const placing = new Map<string, Promise<Data>>()
  type FrontStart = { run: string; team: string; front: string; brief: Brief; base: Base; shared?: boolean; origin: FrontFacts['origin'] }
  /** Begins a front, or gives the conversation it already has: the same run never begins twice, whoever asks again and however this ended before. */
  function openFront(who: Principal, project: Project, talk: { agent: string; input: string; title: string; model: string | null; effort: string | null; mode?: string; priority?: Priority; parent?: string }, start: FrontStart): Promise<Data> {
    const known = byRun(start.run)
    if (known) return sees(who, known) ? Promise.resolve(known) : Promise.reject(new HttpError(404, 'Sessão não encontrada.'))
    const now = placing.get(start.run)
    if (now) return now
    const work = (async () => {
      const far = start.origin.machine !== machine.id, from = !far && talk.parent ? cwdOf(store.get(talk.parent)) ?? project.cwd : project.cwd
      const placed = start.shared ? undefined : await placeFront({ folder: from, run: start.run, title: talk.title, base: start.base, root: frontsRoot(), fetch: far })
      if (closed) throw new HttpError(503, 'O OTG está reiniciando.')
      refuseStopping()
      const { run, team, front, origin } = start, about = { branch: placed?.branch ?? null, from: placed?.from || 'um ponto anterior', missing: placed?.missing ?? false }
      const facts: FrontFacts = { run, team, front, title: talk.title, branch: about.branch, ...(placed?.at ? { at: placed.at } : {}), origin, brief: briefText(start.brief, about) }
      return openTalk({ who, project, general: false, ...talk, how: 'plain', cwd: placed?.cwd, front: { run, front: JSON.stringify(facts) } })
    })().catch(error => {
      // It exists and could not begin: that is how this front ended, and it shows why.
      const made = closed ? undefined : byRun(start.run)
      if (made) return made
      throw error
    }).finally(() => placing.delete(start.run))
    placing.set(start.run, work)
    return work
  }
  function frontStart(data: Data): FrontStart {
    const given = object(data.front), origin = object(given.origin), brief = object(given.brief), base = object(given.base ?? {}), said = (value: unknown, max = 240) => value === null || value === undefined ? null : string(value, 'Frente', max)
    const ref = (value: unknown) => value === undefined ? undefined : /^[\w][\w./-]{0,200}$/.test(String(value)) ? String(value) : (() => { throw new HttpError(400, 'Ponto de partida inválido.') })()
    return {
      run: id(given.run, 'Frente'), team: id(given.team, 'Trabalho'), front: id(given.front, 'Frente'), ...(given.shared === true ? { shared: true } : {}), base: { ...(base.commit === undefined ? {} : { commit: ref(base.commit) }), ...(base.branch === undefined ? {} : { branch: ref(base.branch) }) },
      origin: { machine: id(origin.machine, 'Máquina'), machineName: string(origin.machineName, 'Máquina', 128), session: id(origin.session, 'Sessão'), title: string(origin.title, 'Título', 240) },
      brief: { title: string(brief.title, 'Título', 100), role: brief.role === 'coordinator' ? 'coordinator' : 'work', joiner: said(brief.joiner), others: (Array.isArray(brief.others) ? brief.others : []).slice(0, 40).map((item: Data) => ({ title: string(item.title, 'Título', 100), machine: said(item.machine, 128) })),
        results: (Array.isArray(brief.results) ? brief.results : []).slice(0, 40).map((item: Data) => ({ title: string(item.title, 'Título', 100), state: ['done', 'failed', 'stopped'].includes(item.state) ? item.state : 'cancelled', machine: string(item.machine, 'Máquina', 128), branch: said(item.branch), commit: said(item.commit, 80), pushed: typeof item.pushed === 'boolean' ? item.pushed : null, dirty: Number(item.dirty) || 0, ...(item.empty === true ? { empty: true } : {}), answer: String(item.answer ?? '').slice(0, 20_000) })) },
    }
  }

  const delivered = new Map<string, { at: number; facts: Awaited<ReturnType<typeof deliveredIn>> }>()
  /** How a front is, for the conversation that opened it: here or in another machine, through the panel. */
  async function frontSeen(row: Data): Promise<FrontSeen> {
    const working = busy(row.id), hold = working ? undefined : governor.holdOf(row.id), state = stateOf(row, working), facts = frontOf(row), last = store.lastRequestOf(row.id)?.sequence ?? 0
    let said: { ok: boolean; summary: string; at: number } | undefined
    try { said = row.report ? JSON.parse(row.report) : undefined } catch { /* As if it had said nothing. */ }
    // What it said of an earlier request is not about this one.
    if (said && said.at < last) said = undefined
    const waits = working || hold || retries.of(row.id) || row.status === 'entre turnos' || (row.status === 'pronta' && store.queue(row.id).length > 0) || ['idle', 'working'].includes(String(row.situation))
    const over = waits ? null : row.situation === 'done' ? said?.ok === false ? 'failed' as const : 'done' as const : row.situation === 'interrupted' && row.stoppedBy === 'user' ? 'stopped' as const : 'failed' as const
    const cwd = over && facts?.branch ? cwdOf(row) : undefined
    let made = delivered.get(row.id)
    if (cwd && made?.at !== row.updated) { made = { at: Number(row.updated), facts: await deliveredIn(cwd) }; if (delivered.size > 200) delivered.clear(); delivered.set(row.id, made) }
    const used = usageOf(row).used?.model
    return { situation: state.situation, text: state.text, progress: progressOf(list(row.todos)).percent, paused: hold?.why === 'person', over, ...(over === 'failed' ? { reason: said?.ok === false ? said.summary : row.reason || state.text } : {}),
      agent: String(row.agent), model: row.model ?? used ?? null, effort: row.effort ?? null, ...(facts?.branch ? { branch: made && over ? made.facts.branch ?? facts.branch : facts.branch } : {}),
      ...(over && made ? { commit: made.facts.commit, pushed: made.facts.pushed, dirty: made.facts.dirty, ...(facts?.at && made.facts.commit === facts.at ? { empty: true } : {}) } : {}), ...(over ? { answer: clip(said?.summary ?? String(store.lastText(row.id) ?? ''), 12_000) } : {}) }
  }

  function interruptTalk(sessionId: string) {
    const active = activeOf(sessionId)
    if (active) return halt(sessionId, active)
    if (!governor.drop(sessionId) && !retries.cancel(sessionId)) throw new HttpError(409, 'A sessão não está em execução.')
    retries.cancel(sessionId)
    dropLost(sessionId)
    store.settle(sessionId, 'interrompida', { situation: 'interrupted', by: 'user', reason: 'Você interrompeu a IA.' }, null)
  }

  let panelOf: Panel | undefined
  const nudged = new Map<string, { at: number; times: number }>()
  const teams = createTeams({
    store, timing: timing.team, machine: () => ({ id: machine.id, name: machine.name }), quiet: () => closed || stopping(), panel: () => panelOf, note,
    tight: priority => governor.brief().full && priority !== 'now' ? 'Esta máquina está cheia.' : undefined, mayMove: () => governor.rules().move,
    async open({ run, team, front, text, title, agent, model, effort, mode, priority, shared, base, brief, origin }, projectId, who) {
      const project = usable(projectFor(projectId, who)), chosen = fitted(agent, model, effort)
      if (agent === 'claude') await claudeSdk()
      const row = await openFront(who, project, { agent, input: text, title, ...chosen, mode: mode ?? undefined, priority: isPriority(priority) ? priority : undefined, parent: origin.session }, { run, team, front, shared, base, brief, origin: { ...origin, machine: machine.id, machineName: machine.name } })
      return { session: String(row.id), project: project.id, branch: frontOf(row)?.branch ?? null }
    },
    look: async session => frontSeen(store.get(session)),
    act(session, what, who) { if (what === 'stop') interruptTalk(String(sessionFor(session, who).id)); else changeResources({ action: what, sessions: [session] }, who) },
    async left(session) { const cwd = cwdOf(store.get(session)); return cwd ? leftHere(cwd) : { repository: false, files: [], commits: 0 } },
    wake: (session, text) => { if (store.get(session).archived) store.patch(session, { archived: 0 }); return store.enqueue(session, text, [], false, undefined, 'plain') },
    nudge(session, who, message) {
      const before = nudged.get(message), row = store.get(session)
      if (before && (before.times > 5 || Date.now() - before.at < before.times * 60_000)) return
      if (!before) publishQueue(session)
      // After a restart nobody spoke yet, and the AI still has to see and decide about its fronts.
      if (!speakers.has(session)) speakers.set(session, trimmed(who))
      if (activeOf(session)) { if (!before) { nudged.set(message, { at: Date.now(), times: 1 }); void handOver(session) } return }
      // Whoever stopped it, or what it waits for, decides when it goes on. The message stays in the queue.
      if (busy(session) || governor.holdOf(session) || retries.of(session) || (row.situation === 'interrupted' && row.stoppedBy === 'user') || store.queue(session)[0]?.id !== message) return
      if (nudged.size > 200) nudged.clear()
      nudged.set(message, { at: Date.now(), times: (before?.times ?? 0) + 1 })
      const reason = governor.why(session)
      if (reason) return governor.hold(session, reason, false)
      void pump(session)
    },
    say: (session, text, data) => { store.append(session, 'system', text, Date.now(), data) },
    changed: session => { try { store.onSession(session) } catch { /* It is gone. */ } },
  })

  /** The name or the id of a model, as this machine knows them. One of another machine is checked there. */
  function modelNamed(agent: string, wanted: unknown, far: boolean): string {
    const { model } = parseExecutionOptions({ model: wanted }), clean = String(model ?? '').toLowerCase(), all = knownModels(agent)
    if (!model) return 'default'
    const exact = all.find(item => [item.id, item.label].some(name => name.toLowerCase() === clean)), near = all.filter(item => item.id.toLowerCase().includes(clean) || item.label.toLowerCase().includes(clean)), found = exact ?? (near.length === 1 ? near[0] : undefined)
    if (!found && all.length && !far) throw new HttpError(400, 'Modelo não encontrado: ' + model + '. Os que há: ' + all.map(item => item.id).join(', ') + '.')
    return found?.id ?? model
  }
  /** By whom and where a front is done. What was not said is as in the conversation that opens it. */
  const specFor = (session: Data, who: Principal, shared: boolean) => (item: Data): FrontInput['spec'] => {
    const project = usable(projectFor(item.project ?? session.project, who)), agent = item.agent === undefined ? String(session.agent) : string(item.agent, 'Agente', 40), own = agent === session.agent
    if (!AGENTS.includes(agent)) throw new HttpError(400, 'Agente desconhecido: ' + agent + '.')
    const { effort } = parseExecutionOptions(item), model = item.model === undefined ? own ? session.model ?? null : null : modelNamed(agent, item.model, item.machine !== undefined), known = repos.get(project.id) ?? [], chosen = fitted(agent, model === 'default' ? null : model, effort ?? (own ? session.effort ?? null : null))
    return { agent, ...chosen, mode: own ? session.mode ?? null : null, ...(item.priority ? { priority: item.priority } : {}), project: project.id, repo: known.length === 1 && !isRoot(project) ? known[0]! : null, ...(shared ? { shared: true as const } : {}) }
  }
  function teamPowers(session: Data, who: Principal, said: string) {
    const mother = String(session.id), general = session.kind === 'general'
    const limit = () => { const most = askedFor(said, 'sessions') ?? governor.rules().children; if (!most) throw new HttpError(409, 'As sub-sessões estão desligadas nesta máquina. A pessoa muda isso em Ajustes.'); return most }
    return {
      async split({ title, fronts }: { title: string; fronts: unknown }) {
        await teams.add(mother, who, { title, fronts: frontsOf(fronts, specFor(session, who, false)), wakes: true, most: limit() })
        return teams.viewOf(mother)!
      },
      async open(input: Data) {
        // From a general conversation it is the work itself, and not a part of something to be joined: it stays in the folder of the project.
        const [made] = await teams.add(mother, who, { title: brief(input.title, 100), fronts: frontsOf([input], specFor(session, who, general && input.machine === undefined)), wakes: !general || input.call_me === true, most: limit() })
        const front = await teams.begun(made!.id, 15_000)
        if (front?.state === 'failed') throw new HttpError(409, front.why ?? 'A sub-sessão não começou.')
        const far = front?.machine && front.machine.id !== machine.id, held = front?.session && !far && governor.holdOf(front.session)
        return { id: made!.id, title: made!.title, session: front?.session ?? null, machine: far ? front.machine!.name : null, waits: held ? 'Ela espera a máquina ter folga e começa sozinha.' : front?.session ? null : (front?.why ? front.why + ' ' : '') + 'Ela começa sozinha quando puder.' }
      },
      status: () => teams.viewOf(mother),
      decide: (front: string, action: string, prompt?: string) => teams.act(mother, who, { action, front, ...(prompt === undefined ? {} : { prompt }) }, { byAi: true }),
    }
  }

  /** The conversation that opened another hears that it ended. */
  function tellParent(row: Data) {
    try {
      if (!store.hasMessages(String(row.parent))) return
      store.append(String(row.parent), 'system', row.situation === 'done' ? 'Uma sub-sessão terminou.' : 'Uma sub-sessão parou e precisa de você.', Date.now(), { child: { id: row.id, title: row.title, done: row.situation === 'done' } })
    } catch { /* The one that opened it is gone. */ }
  }
  /** What the AI may do here is what the person who spoke last may do. After a restart somebody has to speak again. */
  function powersOf(session: Data, project: Project | undefined, said: string): Access | undefined {
    const who = speakers.get(session.id)
    if (!who) return
    const may = (can: Capability) => who.can.includes(can)
    return otgAccess({
      // After a restart it may be the OTG that wakes the conversation, and then nobody is there to confirm.
      ...(who.role === 'admin' && may('settings.manage') && domainsOf ? { domains: domainsFor({ call: domainsOf, who, session: String(session.id), waiting: waitingWord, spoke: () => spoke.get(session.id) ?? 0 }) } : {}),
      general: !project, ...(project && may('cards.create') && cardsMaker ? { cards: (drafts, sequence) => makeCards(session, project, drafts, 'ai', sequence) } : {}),
      ...(may('sessions.view') ? { report: () => resourcesFor(who) } : {}),
      ...(may('sessions.write') ? {
        change: input => {
          if (input.action === 'rules') throw new HttpError(403, 'Os limites só mudam em Ajustes.')
          // It would stop before telling that it did.
          if (input.action === 'pause' && input.sessions?.includes(String(session.id))) throw new HttpError(409, 'Você não pode pausar a própria conversa.')
          changeResources(input, who)
        },
        ...(session.front ? { done: (ok: boolean, summary: string) => { store.patch(session.id, { report: JSON.stringify({ ok, summary: summary.trim(), at: store.lastRequestOf(session.id)?.sequence ?? 0 }) }) } } : { team: teamPowers(session, who, said) }),
        read: id => {
          const front = teams.front(String(session.id), id)
          if (front && (!front.session || front.machine?.id !== machine.id)) return { title: front.title, state: front.seen?.text || front.why || 'Ainda não começou.', answer: front.seen?.answer ?? '' }
          const row = store.get(front?.session ?? id)
          if (row.parent !== session.id) throw new HttpError(404, 'Esta conversa não abriu essa sub-sessão.')
          const state = stateOf(row, busy(row.id))
          return { title: String(row.title), state: state.text || SITUATIONS[state.situation].label, answer: clip(String(store.lastText(row.id) ?? ''), 8000) }
        },
      } : {}),
    })
  }

  /** What the person asked last, with what went along with it, and whether the AI had begun to work on it. "since" is the first of those messages. */
  function lastRequest(sessionId: string): { how?: How; text: string; attachments: string[]; begun: boolean; since: number; /** The first request it left half done, when it stopped one. */ over?: number } | undefined {
    let begun = false
    for (let rows = store.page(sessionId, undefined, 100); rows.length; rows = store.page(sessionId, rows[0]!.sequence, 100)) {
      const at = rows.findLastIndex(row => row.role === 'user')
      begun ||= rows.slice(at + 1).some(row => row.role === 'assistant' || row.role === 'tool')
      if (at < 0) continue
      const since = Number(rows[at]!.since ?? rows[at]!.sequence)
      const all = rows[at]!.since === undefined ? [rows[at]!] : store.page(sessionId, Number(rows[at]!.sequence) + 1, 400).filter(row => row.role === 'user' && Number(row.sequence) >= since)
      return { text: all.map(row => String(row.text)).join('\n\n'), attachments: all.flatMap(row => row.attachments ?? []).map((item: Data) => String(item.id)), begun, since, how: all.some(row => row.how === 'voice') ? 'voice' : rows[at]!.how, ...(rows[at]!.over === undefined ? {} : { over: Number(rows[at]!.over) }) }
    }
  }
  const leftBefore = (sessionId: string, from: number, to = Infinity) => store.page(sessionId, undefined, 400).filter(row => row.role === 'user' && Number(row.sequence) >= from && Number(row.sequence) < to && !isCompact(String(row.text))).map(row => String(row.text)).filter(text => text.trim())
  /** The requests that were stopped half way, from the first one that no turn finished. The engine writes the requests of its own cards and knows where each stopped. */
  function leftOpen(session: Data, cut: Cut | undefined = session.situation === 'interrupted' && session.stoppedBy === 'user' ? 'stop' : undefined) {
    const last = cut && !extras.get(session.id)?.policy ? lastRequest(session.id) : undefined
    // What was stopped before the AI touched it was called off, not left half done.
    if (!cut || !last || (cut === 'stop' && !last.begun)) return undefined
    const over = last.over ?? last.since
    const requests = leftBefore(session.id, over)
    return requests.length ? { cut, over, requests, files: last.begun ? [] : filesOf(last.attachments) } : undefined
  }
  /** The files that came with a request may have expired; its words still go. */
  const filesOf = (ids: string[]) => { try { return uploads.use(ids) } catch { return [] } }

  /** A message of the person to a conversation with nothing at work. If it waited to go on, this takes its place, and brings what the AI did not hear: only this one goes from here. "elsewhere" is one that went on in a terminal, where what was missing was seen. */
  /** What was asked before a fall that the AI may not have heard. */
  function unheard(session: Data): Unheard | undefined {
    const fell = retries.of(session.id) || (session.situation === 'interrupted' && session.stoppedBy === 'restart') || session.situation === 'error'
    const asked = fell ? lastRequest(session.id) : undefined
    return asked && !asked.begun && !isCompact(asked.text) ? { text: asked.text, since: asked.since, how: asked.how, files: filesOf(asked.attachments) } : undefined
  }
  async function speak(session: Data, text: string, mode: 'normal' | 'resume', attachments: LocalAttachment[], elsewhere = false, how?: How) {
    const along = elsewhere ? undefined : unheard(session)
    const putBack = retries.hold(session.id)
    try { await run(session, text, mode, attachments, { along, how }) }
    catch (error) { putBack(); throw error }
  }

  function planResume(row: Data) {
    const open = lost.get(row.id)?.map(data => askState(data).text).join(' · ') ?? row.asked
    if (open) store.append(row.id, 'system', 'O serviço do OTG reiniciou antes da sua resposta. A IA vai perguntar de novo: ' + open)
    // The engine continues the sessions of its own cards.
    if (row.card) return
    // The answer was complete and only the end of the process was missing: asking again would repeat the work.
    const last = store.page(row.id, undefined, 10).findLast(message => message.role !== 'system')
    if (last?.role === 'assistant' && last.final && !store.restOf(row.id).length) {
      retries.cancel(row.id)
      store.settle(row.id, 'pronta', { situation: 'done' }, doneText(last.text))
      return later(timing.resume, () => { void pumpIfIdle(row.id) })
    }
    const reason = store.setting('autoResume') === 'off' ? 'a retomada automática está desligada'
      : row.kind !== 'general' && !projects.has(row.project) ? 'o projeto não está mais cadastrado nesta máquina' : undefined
    if (reason) { retries.cancel(row.id); return giveUp(row.id, 'restart', reason) }
    retries.plan(row.id, 'restart')
  }

  async function goOn(sessionId: string, cause: Cause) {
    const row = store.get(sessionId), asked = lastRequest(sessionId), open = lost.get(sessionId)
    if (!row.providerId) {
      // The AI had no conversation yet, so nothing was done and the same message goes again.
      if (!asked) throw new HttpError(409, 'a IA ainda não tinha começado')
      return run(row, asked.text, 'normal', filesOf(asked.attachments), { note: '', how: asked.how })
    }
    const behind = store.restOf(sessionId)
    const text = [GO_ON[cause], behind.length ? 'Isto rodava em segundo plano e pode ter sido cortado antes do fim: ' + behind.join(' · ') + '. Confira o resultado e rode de novo só o que faltou.' : '', open ? 'O pedido que estava aberto se perdeu; faça de novo se ainda precisar da resposta.' : '',
      asked && !asked.begun ? 'O pedido que estava começando, se ainda não chegou a você, era este:\n\n' + asked.text + (asked.over === undefined ? '' : unfinishedNote(leftBefore(sessionId, asked.over, asked.since), 'next')) : ''].filter(Boolean).join('\n\n')
    await run(row, text, 'normal', asked && !asked.begun ? filesOf(asked.attachments) : [], { note: WENT_ON[cause] })
  }

  function giveUp(sessionId: string, cause: Cause, reason: string) {
    dropLost(sessionId)
    const why = cause === 'network' ? 'O serviço da IA não respondeu' : cause === 'limit' ? 'O limite de uso da IA parou o trabalho' : cause === 'silent' ? 'O turno estava sem sinal' : cause === 'error' ? 'A IA parou com um erro' : 'O serviço reiniciou no meio do trabalho'
    const text = brief(why + ' e a conversa não continuou sozinha: ' + reason.replace(/\.$/, '') + '.', 300)
    store.append(sessionId, 'system', text + ' Mande uma mensagem para seguir.')
    if (cause === 'restart' || cause === 'silent') store.settle(sessionId, 'interrompida', { situation: 'interrupted', by: cause === 'restart' ? 'restart' : 'agent', reason: text }, cause === 'restart' ? 'Parou quando o serviço do OTG reiniciou.' : null)
    else store.settle(sessionId, 'erro', { situation: cause === 'limit' ? 'blocked' : 'error', reason: text }, null)
  }

  function folderOf(target: unknown, who: Principal): string {
    const data = object(target)
    if (data.session === undefined) return usable(projectFor(data.project, who)).cwd
    const sessionId = id(data.session, 'Sessão')
    const row = external.get(sessionId) ?? hooks().sessions.get(sessionId) ?? store.get(sessionId)
    if (!sees(who, row)) throw new HttpError(404, 'Sessão não encontrada.')
    if (row.project === HOME.id) throw new HttpError(403, HOME_ONLY)
    const cwd = row.cwd ? realDirectory(row.cwd) : usable(projectFor(row.project)).cwd
    if (!cwd) throw new HttpError(409, 'A pasta desta sessão não existe mais na máquina.')
    return cwd
  }

  /** Whether this person reaches everything in a folder, which decides what git may show and change of the repository there. */
  const coversFor = (who: Principal) => wholeMachine(who) ? undefined : (folder: string) => reaches(who, { path: folder })
    || [...projects.values()].some(project => (folder === project.cwd || folder.startsWith(project.cwd + sep)) && reaches(who, placeOfProject(project)))
  const gitCall = (data: Data, who: Principal) => gitAction(folderOf(data.target, who), data, coversFor(who))

  // Boards belong to the GitHub account, so they work without a project; issues need the project's repositories.
  const analysis = createIssueAnalysis({ apiKey: () => store.setting('claudeKey') })
  function githubCall(data: Data, who: Principal): Promise<Data> | Data {
    if (['analyze', 'analysis', 'analysis-stop'].includes(data.action)) {
      const project = usable(projectFor(data.project, who))
      return data.action === 'analyze' ? analysis.start(data, project) : data.action === 'analysis' ? analysis.read(data.job, project.id) : analysis.stop(data.job, project.id)
    }
    if (!wholeMachine(who) && (accountBoard(data) || data.project === undefined)) throw new HttpError(404, accountBoard(data) ? BOARD_NEEDS_ALL : 'Escolha um projeto.')
    return github(data.project === undefined ? homedir() : usable(projectFor(data.project, who)).cwd, data, store.setting('githubToken'), data.project === undefined)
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

  /** What the owner said is over, with the time of it: whatever happens in the conversation later shows again. */
  /** The copy made of each conversation that was open somewhere else, and how the original was then. */
  const copies = new Map<string, { id: string; stamp?: string }>((() => { try { return JSON.parse(store.setting('copies') || '[]') } catch { return [] } })())
  function noteCopy(from: string, made: { id: string; stamp?: string }) {
    copies.delete(from)
    copies.set(from, made)
    for (const old of copies.keys()) { if (copies.size <= 300) break; copies.delete(old) }
    store.configure('copies', JSON.stringify([...copies]))
  }
  const dismissed = new Map<string, number>((() => { try { return JSON.parse(store.setting('dismissed') || '[]') } catch { return [] } })())
  const RESTING: Situation[] = ['blocked', 'error', 'interrupted', 'done', 'queued', 'question', 'permission']
  function resting<T extends { situation: Situation; text: string; at: number; by?: unknown; parked?: true }>(sessionId: string, state: T): T & { dismissed?: true } {
    const at = dismissed.get(sessionId)
    return at === undefined || state.at > at || !(RESTING.includes(state.situation) || state.parked) ? state : { ...state, situation: 'idle', text: 'Você disse que já terminou.', by: undefined, dismissed: true }
  }
  /** The person says that a conversation is over. What it asked is not waited for any more, and work that goes on is only cut when they say so. */
  async function dismiss(sessionId: string, on: boolean, who: Principal, interrupt = false): Promise<Data> {
    const outside = external.get(sessionId) ?? hooks().sessions.get(sessionId), row = outside ?? store.get(sessionId)
    if (!sees(who, row)) throw new HttpError(404, 'Sessão não encontrada.')
    if (on) {
      const active = outside ? undefined : activeOf(row.id), asks = [...pending.values()].some(item => item.data.session === row.id)
      if (!interrupt && ((active && !asks) || (!active && terminal.get(watchKey(row))?.live === 'busy'))) throw new HttpError(409, 'A IA ainda trabalha nesta conversa. Encerrar agora interrompe o que ela faz.', { force: true })
      giveBack(watchKey(row))
      if (!active && terminal.get(watchKey(row))?.live === 'busy') {
        mayWork(row, who)
        await bringHere(row, true)
      } else if (active) {
        mayWork(row, who)
        halt(row.id, active)
        for (const until = Date.now() + 15_000; busy(row.id) && Date.now() < until;) await new Promise(resolve => setTimeout(resolve, 50))
      }
    }
    // One that would go on by itself must not come back after this.
    if (on && !outside && governor.drop(row.id)) store.settle(row.id, 'interrompida', { situation: 'interrupted', by: 'user', reason: 'Você interrompeu a IA.' }, null)
    if (on && !outside && retries.cancel(row.id)) { dropLost(row.id); store.settle(row.id, 'interrompida', { situation: 'interrupted', by: 'user', reason: 'Você interrompeu a IA.' }, null) }
    dismissed.delete(row.id)
    if (on) dismissed.set(row.id, Date.now())
    for (const old of dismissed.keys()) { if (dismissed.size <= 2000) break; dismissed.delete(old) }
    store.configure('dismissed', JSON.stringify([...dismissed]))
    if (outside) { tellExternal(outside); return externalView(outside) }
    announce(store.get(row.id))
    return decorate(store.get(row.id))
  }

  /** The same state for every screen: an open request, then the work here, then a terminal of the machine, then how the last turn ended. */
  function stateOf(row: Data, isRunning: boolean): Watched {
    const since = Number(row.situationAt ?? row.updated)
    if (isRunning) {
      const request = [...pending.values()].find(item => item.data.session === row.id)
      if (request) return { ...askState(request.data), at: since }
      const text = workingText(activity.get(row.id)), silent = silentSince(row.id)
      return { situation: 'working', text: silent ? brief('Sem sinal há ' + Math.floor((Date.now() - silent) / 60_000) + ' min. ' + text) : text, at: since }
    }
    const hold = governor.holdOf(row.id)
    if (hold) return { situation: 'queued', text: HELD_TEXT[hold.why][hold.started ? 1 : 0], at: hold.at }
    const wait = retries.of(row.id), state = wait && waitingState(wait)
    if (state) return { ...state, at: since }
    const outside = row.providerId ? terminal.get(watchKey(row)) : undefined
    if (outside && (outside.live === 'busy' || outside.live === 'waiting' || (outside.situation !== 'idle' && outside.at > since))) return outside
    const situation = row.situation in SITUATIONS ? row.situation as Situation : situationFrom(String(row.status))
    return { situation, text: row.situationText || SITUATIONS[situation].label, at: since, by: row.stoppedBy ?? undefined, live: outside?.live }
  }

  /** Since when a running turn gives no sign, once that is long enough to tell. One that waits for the person is not silent. */
  function silentSince(sessionId: string): number | undefined {
    const at = signs.get(sessionId)
    // What runs in background says nothing while it runs, and that is not a fall.
    if (at === undefined || !running.has(sessionId) || running.get(sessionId)!.rest || Date.now() - at < timing.silent || [...pending.values()].some(item => item.data.session === sessionId)) return
    return at
  }

  /** An unreadable conversation says so in its own line instead of emptying the list. */
  function line(row: Data): Data {
    try { return decorate(row) } catch (error) {
      note(`Conversa ${row.id} ilegível: ` + (error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida'))
      return { id: row.id, project: row.project, agent: row.agent, title: row.title, providerId: row.providerId ?? null, updated: row.updated, cwd: row.cwd ?? null, model: null, effort: null, mode: null,
        archived: Boolean(row.archived), pinned: Boolean(row.pinned), card: row.card ?? null, queued: 0, subagentsCount: 0, status: 'erro', state: 'error',
        situation: 'error', situationText: 'Não foi possível ler esta conversa na máquina.', situationAt: row.updated, stoppedBy: null, progress: progressOf([]), tests: null, cardRef: null, check: null, parent: null, team: null, front: null, priority: 'normal', ownPriority: null, hold: null, pausing: null }
    }
  }

  function decorate(row: Data, includeSubagents = false, messages?: Data[]) {
    const isRunning = busy(row.id)
    const current = resting(row.id, stateOf(row, isRunning)), retry = isRunning ? undefined : retries.of(row.id), silent = silentSince(row.id)
    const state = activity.get(row.id) ?? (isRunning ? { phase: 'starting', label: '', since: row.updated || Date.now() } : undefined)
    const subagents = includeSubagents ? subagentsFor(row.id, messages) : []
    const { usage: _usage, todos: _todos, compactAt: _compactAt, run: _run, front: _front, report: _report, ...visible } = row
    return {
      ...visible, ...lineUsage(row),
      ...LEGACY[current.situation],
      archived: Boolean(row.archived),
      pinned: Boolean(row.pinned),
      card: row.card ?? null,
      queued: store.queue(row.id).length,
      model: row.model ?? null,
      effort: row.effort ?? null,
      ...(current.live ? { live: current.live } : {}), openAt: isRunning ? null : openView(row),
      // Said also when there is nothing, because the screens join each new line to the one they had.
      retry: retry ?? null, silentSince: silent ?? null, askedAt: store.askedAt(row.id),
      parent: row.parent ?? null, team: teams.viewOf(row.id), front: frontView(row), priority: governor.priority(row.id), ownPriority: governor.own(row.id), hold: (isRunning ? undefined : governor.holdOf(row.id)) ?? null, pausing: governor.pausingOf(row.id)?.why ?? null,
      situation: current.situation, situationText: current.text, situationAt: current.at, stoppedBy: current.by ?? null, dismissed: current.dismissed ?? false,
      progress: progressOf(list(row.todos)), tests: report(row.tests), cardRef: cardRefs.get(row.id) ?? null, check: current.situation === 'done' ? checks.get(row.id) ?? null : null,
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

  /** Stopped by the person. On record before the answer: the program of the AI may take a while to close, and the service may fall before it does. */
  function halt(sessionId: string, active: Active) {
    active.paused = undefined
    governor.drop(sessionId)
    stop(active, 'user')
    store.noteStop(sessionId, 'stop')
  }
  function stop(active: Active, by: Outcome['by']) {
    active.stoppedBy ??= by
    active.cancel.abort()
  }

  /** The first of the queue goes now. An AI at work stops for it; one that only waits for what runs in background does not have to. */
  function sendFirst(sessionId: string, active: Active) {
    if (active.rest) return void handOver(sessionId, true)
    stopFor(sessionId, active)
  }
  function stopFor(sessionId: string, active: Active) {
    sendNext.add(sessionId)
    stop(active, 'user')
    store.noteStop(sessionId, 'next')
  }

  async function pumpIfIdle(sessionId: string) {
    if (!busy(sessionId) && store.get(sessionId).status === 'pronta') await pump(sessionId)
  }

  const skipsPermissions = () => store.setting('permissions') !== 'ask'
  /** The mode of a conversation in which nobody chose one. Who asked to review every command of Codex keeps being asked. */
  const usualMode = (agent: unknown) => skipsPermissions() && !(agent === 'codex' && store.setting('codexPolicy') === 'review') ? SKIP : 'default'

  function parseMode(data: Data): string | undefined {
    if (data.mode === undefined || data.mode === null) return undefined
    if (!MODES.has(data.mode)) throw new HttpError(400, 'Modo inválido.')
    return data.mode
  }

  /** Creates a card in the ideas of a project from a general conversation. The bridge with the board provides it, when there is one. */
  let cardMaker: CardMaker | undefined
  const makingCard = new Map<string, Promise<CardRef>>()
  async function toCard(session: Data, data: Data, who: Principal): Promise<Reply> {
    requireCapability(who, 'cards.create')
    if (session.kind !== 'general') throw new HttpError(409, 'Só uma conversa geral vira card por aqui.')
    const project = projectFor(data.project, who)
    const known = cardRefs.get(session.id)
    if (!known && !cardMaker) throw new HttpError(409, 'O Kanban não está ligado nesta máquina.')
    // Two taps at once are one card.
    let making = makingCard.get(session.id)
    if (!known && !making) {
      making = cardMaker!(session.id, project).then(card => { setCardRef(session.id, card); return card }).finally(() => makingCard.delete(session.id))
      makingCard.set(session.id, making)
    }
    const { id, number, title } = known ?? await making!
    return reply({ card: { id, number, title } })
  }

  let cardsMaker: CardsMaker | undefined
  let conversationTools: ConversationTools | undefined
  /** Who spoke last in each conversation: the AI there may only do what this person may. */
  const speakers = new Map<string, Principal>()
  /** When a person last wrote or answered in each conversation. */
  const spoke = new Map<string, number>()
  const remember = (session: string, who: Principal) => { speakers.set(session, who); spoke.set(session, performance.now()) }
  let domainsOf: DomainsCall | undefined
  const waitingWord: WaitingWords = new Map()

  async function makeCards(session: Data, project: Project, drafts: CardDraft[], from: Parameters<CardsMaker>[3], sequence = false): Promise<MadeCard[]> {
    if (!cardsMaker) throw new HttpError(409, 'O Kanban não está ligado nesta máquina.')
    const cards = await cardsMaker(session.id, project, drafts, from, sequence)
    // The conversation shows what came out of it, and each one opens from there.
    if (!closed && cards.length) store.append(session.id, 'system', cards.length === 1 ? 'Card criado em Ideias.' : cards.length + ' cards criados em Ideias.', Date.now(), { cards: cards.map(({ id, number, title }) => ({ id, number, title })) })
    return cards
  }

  /** Cards from the findings of a review, or from what a message says. The ones a finding already has are not made again. */
  async function cardsFrom(session: Data, data: Data, who: Principal): Promise<Reply> {
    requireCapability(who, 'cards.create')
    const project = session.kind === 'general' ? projectFor(data.project, who) : projectFor(session.project, who)
    const drafts = cardDrafts(data.cards), sequence = data.message === undefined ? undefined : Number(data.message)
    const findings: Data[] | undefined = sequence === undefined ? undefined : store.message(session.id, sequence)?.tool?.review?.findings
    const index = (data.cards as Data[]).map(item => item.finding === undefined ? undefined : Number(item.finding))
    if (index.some(at => at !== undefined && !findings?.[at])) throw new HttpError(404, 'Achado não encontrado nesta conversa.')
    const wanted = drafts.map((draft, at) => ({ draft, finding: index[at] })).filter(({ finding }) => finding === undefined || !findings![finding].card)
    const cards = wanted.length ? await makeCards(session, project, wanted.map(item => item.draft), findings ? 'review' : 'answer') : []
    if (findings && sequence !== undefined) {
      // Read again: the message may have changed while the board answered.
      const tool = store.message(session.id, sequence)?.tool
      if (tool?.review) {
        const done = new Map(wanted.flatMap(({ finding }, at) => finding === undefined || !cards[at] ? [] : [[finding, { id: cards[at].id, number: cards[at].number }] as const]))
        store.updateMessage(session.id, sequence, { tool: { ...tool, review: { ...tool.review, findings: tool.review.findings.map((item: Data, at: number) => done.has(at) ? { ...item, card: done.get(at) } : item) } } })
      }
    }
    return reply({ cards: cards.map(({ id, number, title }) => ({ id, number, title })) }, cards.length ? 201 : 200)
  }

  const slash = createSlash()
  async function slashFor(agent: string, cwd: string | undefined): Promise<SlashReport> {
    if (!cwd) return { agent, known: false, items: [] }
    return { agent, ...await slash.of(agent, cwd, store.setting('claudeKey')) }
  }
  const cwdOf = (row: Data) => (row.cwd ? realDirectory(row.cwd) : projects.get(row.project)?.cwd) ?? undefined
  const talk = createTalk()
  const beside = createBeside({
    store, tell: (session, aside: Aside) => tellAll('aside', { session, aside }, placeOfSession(session)), program: session => activeOf(session)?.program,
    place: row => {
      const cwd = cwdOf(row)
      if (!cwd) throw new HttpError(409, 'A pasta desta sessão não existe mais na máquina.')
      return { cwd, model: String(row.model ?? usageOf(row).used?.model ?? '') || undefined, apiKey: store.setting('claudeKey') }
    },
  })
  /** What costs apart from the plan only goes when the person said yes to it on the screen. */
  const paid = (text: string, data: Data) => { if (isPaid(text) && data.paid !== true) throw new HttpError(409, 'Esta revisão roda na nuvem e é cobrada fora do plano, de US$ 5 a 25. Confirme o custo na tela da conversa antes de enviar.') }

  /** The screen tells when what goes was spoken: a transcription is read in another way. */
  const spokenIn = (data: Data): How | undefined => data.voice === true ? 'voice' : undefined

  /** A new conversation, which begins now or when the machine has room for it. */
  async function openTalk({ who, project, general, agent, input, attachments = [], title, model, effort, mode, parent, priority, how, cwd, front }: { how?: How; who: Principal; cwd?: string; front?: { run: string; front: string }; project: Project | typeof GENERAL; general: boolean; agent: string; input: string; attachments?: LocalAttachment[]; title?: string
    model: string | null; effort: string | null; mode?: string; parent?: string; priority?: Priority }): Promise<Data> {
    // One write: a front that exists is always known by its run, or it could begin again.
    const session = store.atomic(() => { const made = store.create(project.id, agent, title || input.slice(0, 100) || (agent === 'claude' ? 'Claude Code' : agent === 'codex' ? 'Codex' : 'Antigravity'), null,
      general ? generalFolder(ownerOf(who)) : cwd ?? null, { owner: ownerOf(who), kind: general ? 'general' : 'project' }); if (front) store.patch(made.id, front); return made })
    if (model || effort) store.setExecutionOptions(session.id, model, effort)
    if (mode || parent || title) store.patch(session.id, { ...(mode ? { mode } : {}), ...(parent ? { parent } : {}), ...(title ? { titleBy: 'ai' } : {}) })
    remember(session.id, who)
    if (priority) governor.prefer({ sessions: [session.id] }, priority)
    const reason = input ? governor.why(session.id) : undefined
    if (reason) {
      store.enqueue(session.id, input, attachments.map(({ path: _path, ...item }) => item), false, { model, effort }, how)
      governor.hold(session.id, reason, false)
      return store.get(session.id)
    }
    try { await run(store.get(session.id), input, 'normal', attachments, { how }) } catch (error) {
      // What was asked stays in the conversation, which shows why it did not start.
      const reason = error instanceof Error ? error.message : 'falha desconhecida'
      store.append(session.id, 'user', input)
      store.append(session.id, 'system', reason)
      store.settle(session.id, 'erro', failure('Não começou: ' + reason), null)
      throw error
    }
    return store.get(session.id)
  }

  const inFlight = new Map<string, { fingerprint: string; result: Promise<Reply> }>()

  async function mutate(request: Call): Promise<Reply> {
    const data = object(request.body), who = request.principal
    if (request.path === '/v1/settings') {
      const key = String(data.key)
      if (!['geminiKey','openaiKey','claudeKey','githubToken','voiceKind','voiceModel','codexPolicy','permissions','transcription','autoResume','autoCards','sharpen','delivery','mend'].includes(key) || typeof data.value !== 'string' || data.value.length > 4096) throw new HttpError(400,'Configuração inválida.')
      if (key === 'voiceKind' && !['gemini','openai','claude'].includes(data.value)) throw new HttpError(400,'Provedor inválido.')
      if (key === 'transcription' && !['', 'off', 'local', 'gemini', 'openai'].includes(data.value)) throw new HttpError(400, 'Transcrição inválida.')
      if (key === 'autoCards' && !AUTO_CARDS.includes(data.value)) throw new HttpError(400, 'Opção inválida.')
      if (key === 'sharpen' && !isSharpen(data.value)) throw new HttpError(400, 'Opção inválida.')
      if (['delivery', 'mend'].includes(key) && !['on', 'off'].includes(data.value)) throw new HttpError(400, 'Opção inválida.')
      if (key === 'autoResume' && !['on', 'off'].includes(data.value)) throw new HttpError(400, 'Opção inválida.')
      if (key === 'permissions' && !['skip', 'ask'].includes(data.value)) throw new HttpError(400, 'Opção inválida.')
      if (key === 'codexPolicy' && !['review','default'].includes(data.value)) throw new HttpError(400,'Política inválida.')
      store.configure(key, data.value.trim())
      return reply({ ok: true })
    }
    if (request.path === '/v1/github') return reply(await githubCall(data, who))
    if (request.path === '/v1/start') {
      // The console of 0.3.1 knows nothing about the kind: it offers the reserved project like any other.
      refuseStopping()
      const general = data.kind === 'general' || (data.project === GENERAL.id && !projects.has(GENERAL.id))
      if (data.kind !== undefined && !['general', 'project'].includes(data.kind)) throw new HttpError(400, 'Tipo de conversa inválido.')
      if (general) requireCapability(who, 'sessions.general')
      const project = general ? GENERAL : usable(projectFor(data.project, who))
      const agent = string(data.agent, 'Agente')
      if (!['claude', 'codex', 'antigravity'].includes(agent)) throw new HttpError(400, 'Agente desconhecido.')
      const input = data.text ? string(data.text, 'Mensagem', 32_000) : ''
      if (agent === 'claude') paid(input, data)
      if (data.front !== undefined) {
        // A front of a work that is divided in another machine.
        if (general) throw new HttpError(400, 'Uma frente é sempre de um projeto.')
        const options = parseExecutionOptions(data), chosen = fitted(agent, options.model ?? null, options.effort ?? null), start = frontStart(data)
        if (agent === 'claude') await claudeSdk()
        return reply({ session: decorate(store.get((await openFront(who, project as Project, { agent, input: string(input, 'Pedido', 32_000), title: string(data.title, 'Título', 100), ...chosen, mode: parseMode(data), priority: isPriority(data.priority) ? data.priority : undefined }, start)).id)) }, 201)
      }
      const attachments = attachmentsOf(data.attachments, who)
      const mode = parseMode(data)
      const asked = parseExecutionOptions(data), { model, effort } = fitted(agent, asked.model ?? null, asked.effort ?? null)
      if (agent === 'claude') await claudeSdk()
      const parent = data.parent === undefined ? undefined : String(sessionFor(data.parent, who).id)
      if (data.priority !== undefined && !isPriority(data.priority)) throw new HttpError(400, 'Prioridade inválida.')
      const from = data.moved === undefined || general ? undefined : string(data.moved, 'Máquina', 64)
      // Nobody else may be working in the folder: the files would change under them.
      const fresh = from === undefined ? undefined : store.list().some(row => row.project === project.id && busy(row.id)) ? 'kept' : await syncDown((project as Project).cwd)
      const session = await openTalk({ who, project, general, agent, input, attachments, model, effort, mode, parent, priority: data.priority, how: spokenIn(data) })
      if (from !== undefined) store.append(session.id, 'system', 'Este pedido era para outra máquina, que estava cheia: ' + from + '. ' + (fresh === 'updated' ? 'O projeto foi atualizado aqui antes de começar.' : fresh === 'same' ? 'O projeto aqui já estava em dia.' : 'O projeto aqui ficou como estava: há mudanças nele, ou não deu para atualizar.'))
      return reply({ session: decorate(store.get(session.id)) }, 201)
    }
    if (request.path === '/v1/resume') {
      refuseStopping()
      const sessionId = id(data.session, 'Sessão')
      const asked = parseExecutionOptions(data)
      await discover()
      let original = external.get(sessionId) ?? hooks().sessions.get(sessionId)
      if (!original) {
        await discover(true)
        original = external.get(sessionId) ?? hooks().sessions.get(sessionId)
      }
      // A conversation of the OTG that was opened again in a terminal: the copy starts from what the agent saved.
      const own = original ? undefined : store.list().find(row => row.id === sessionId && row.providerId)
      if (own) original = { ...own, external: true, status: terminal.get(watchKey(own))?.live ? 'ativa fora do OTG' : 'histórico local' }
      if (!original || !sees(who, original)) throw new HttpError(404, 'Histórico local não encontrado.')
      mayWork(original, who)
      const fork = data.fork === true && original.agent === 'claude', take = data.take === true && !fork
      if (take) {
        await bringHere(original, data.interrupt === true)
        original = { ...original, ...external.get(sessionId), status: original.agent === 'claude' ? 'histórico local' : 'atividade desconhecida' }
      }
      const liveHere = hooks().sessions.has(original.id) || original.status === 'ativa fora do OTG'
      if (liveHere && !fork) {
        throw new HttpError(409, heldBy({ pid: 0, tty: opened.get(watchKey(original))?.tty ?? null }))
      }
      if (!fork && original.status === 'atividade desconhecida') {
        // Where the processes can be seen, the OTG itself finds out whether another program has it.
        if (data.closedOnPc !== true || (take && !seesPrograms() && data.interrupt !== true)) throw new HttpError(409, 'Confirme que a sessão original foi encerrada na máquina.', { force: true })
        if (original.agent === 'claude' && !(await liveClaude(0))) throw new HttpError(503, 'O Claude Code não conseguiu verificar o estado da sessão.')
      }
      // Before anything is created: a refusal leaves nothing behind.
      if (!fork) await onlyHere(original)
      const input = data.text ? string(data.text, 'Mensagem', 32_000) : ''
      if (original.agent === 'claude') paid(input, data)
      // The same conversation answered again, from another screen or before this one showed the copy, goes on in the copy that there is. With
      // something new said in the original since then, or when another one is asked for, a copy is made.
      const from = watchKey(original), stamp = fork ? stampFor(original) : undefined
      const existingNow = () => {
        if (!fork) return store.byProvider(original.agent, original.providerId)
        const made = data.another === true ? undefined : copies.get(from)
        const row = made && made.stamp === stamp ? store.list().find(item => item.id === made.id) : undefined
        return row && !row.archived && sees(who, row) ? row : undefined
      }
      let existing = existingNow()
      if (existing && !sees(who, existing)) throw new HttpError(404, 'Histórico local não encontrado.')
      // What was not chosen goes on as in the last answer, wherever it was given. Before anything is created: this may refuse.
      const last = await asUsed(original), chosen = await optionsFor(original, asked, last?.model ? last : { model: existing?.model ?? null, effort: existing?.effort ?? null })
      // Antigravity says it only through its own program, which may not offer it; then the conversation goes on with what is said from here.
      const history = existing ? [] : original.agent === 'antigravity' ? await transcript(original).catch(() => []) : await transcript(original)
      // Two answers at once: the first one may have made it while this one read the history. From here to the start nothing waits.
      existing ??= existingNow()
      if (existing && !sees(who, existing)) throw new HttpError(404, 'Histórico local não encontrado.')
      const session: Data = existing || store.create(original.project, original.agent, (fork && !/^Cópia · /.test(original.title) ? 'Cópia · ' : '') + original.title, original.providerId, original.cwd ?? null, { owner: ownerOf(who), kind: original.kind === 'general' ? 'general' : 'project' })
      if (!existing) {
        store.patch(session.id, { titleBy: original.titleBy ?? 'ai' })
        if (fork) noteCopy(from, { id: session.id, stamp })
        // The card of the conversation follows it from the terminal to the OTG; a copy is other work.
        const card = fork ? undefined : cardRefs.get(sessionId)
        if (card) setCardRef(session.id, card)
      }
      if (!existing && history.length) keepPart(session.id, { base: history.length, sent: [] })
      if (!existing) for (const entry of history as Data[]) store.append(session.id, String(entry.role), String(entry.text), entry.at ?? null, entry.tool ? { tool: entry.tool } : undefined)
      if (chosen.model !== (session.model ?? null) || chosen.effort !== (session.effort ?? null)) store.setExecutionOptions(session.id, chosen.model, chosen.effort)
      const mode = parseMode(data)
      if (mode) store.patch(session.id, { mode })
      const attachments = attachmentsOf(data.attachments, who)
      const fresh = store.get(session.id)
      remember(session.id, who)
      if (!existing) await run(fresh, input, fork ? 'fork' : 'resume', attachments, { how: spokenIn(data) })
      else if (input || attachments.length) {
        if (session.archived) store.patch(session.id, { archived: 0 })
        if (activeOf(session.id)) {
          store.enqueue(session.id, input, attachments.map(({ path: _path, ...item }) => item), false, chosen, spokenIn(data))
          publishQueue(session.id)
          void handOver(session.id)
        }
        // A copy that never got to begin still points to the original.
        else if (fork && fresh.providerId === original.providerId) await run(fresh, input, 'fork', attachments, { how: spokenIn(data) })
        else await speak(fresh, input, 'resume', attachments, !fork, spokenIn(data))
      }
      publish(live.rows)
      return reply({ session: decorate(store.get(session.id)) })
    }
    if (request.path === '/v1/message') {
      const session = mayWork(sessionFor(data.session, who), who)
      // With the AI at work the message waits in the queue, which is kept.
      const attachments = attachmentsOf(data.attachments, who)
      const text = attachments.length && !data.text ? '' : string(data.text, 'Mensagem', 32_000)
      // Asked at the side, written or spoken, from any screen: a watch, a notification or an app that does not know the command.
      const question = attachments.length ? undefined : asideOf(text)
      if (question !== undefined) return reply({ aside: beside.ask(session, string(question, 'Pergunta', 4000).trim()), session: decorate(store.get(session.id)) }, 202)
      if (session.agent === 'claude') paid(text, data)
      if (data.take === true && session.providerId && !busy(session.id)) await bringHere(session, data.interrupt === true)
      if (!busy(session.id)) refuseStopping()
      remember(session.id, who)
      // One that was put away and is written to again is in use: it works in sight.
      if (session.archived) store.patch(session.id, { archived: 0 })
      const mode = parseMode(data), asked = parseExecutionOptions(data)
      // Somebody went on with it in a terminal: what was used there stands, unless another choice came with the message.
      const used = usageOf(session).used, elsewhere = !busy(session.id) && used && Number(session.finished) > 0 && used.at > Number(session.finished) + 60_000
      const last = elsewhere ? await asUsed(session) : undefined
      // While the AI works, this message comes after the ones that wait, and goes on with what the last of them asked for.
      const ahead: QueueRun | undefined = busy(session.id) ? store.queue(session.id).findLast(item => item.run)?.run : undefined
      const chosen = await optionsFor(session, asked, last?.model ? last : ahead ?? { model: session.model ?? null, effort: session.effort ?? null })
      if (mode) store.patch(session.id, { mode })
      const active = activeOf(session.id)
      if (active) {
        retries.cancel(session.id)
        store.enqueue(session.id, text, attachments.map(({ path: _path, ...item }) => item), data.now === true, chosen, spokenIn(data))
        publishQueue(session.id)
        if (data.now === true) sendFirst(session.id, active)
        else void handOver(session.id)
        return reply({ session: decorate(store.get(session.id)), queued: true }, 202)
      }
      // Writing to one that a person paused, or asking for it now, makes it go.
      if (data.now === true || governor.holdOf(session.id)?.why === 'person') governor.drop(session.id)
      else {
        const reason = governor.holdOf(session.id)?.why ?? governor.why(session.id)
        if (reason) {
          store.enqueue(session.id, text, attachments.map(({ path: _path, ...item }) => item), false, chosen, spokenIn(data))
          // One that goes on by itself takes the queue with it.
          if (!governor.holdOf(session.id) && !retries.of(session.id)) governor.hold(session.id, reason, false)
          publishQueue(session.id)
          return reply({ session: decorate(store.get(session.id)), queued: true }, 202)
        }
      }
      if (chosen.model !== (session.model ?? null) || chosen.effort !== (session.effort ?? null)) store.setExecutionOptions(session.id, chosen.model, chosen.effort)
      await speak(store.get(session.id), text, 'normal', attachments, Boolean(elsewhere), spokenIn(data))
      return reply({ session: decorate(store.get(session.id)) }, 202)
    }
    if (request.path === '/v1/queue') {
      const session = mayWork(sessionFor(data.session, who), who)
      if (data.action === 'continue' || data.action === 'send') {
        // The queue that stopped with an error or with the person goes on, or one message of it goes before everything.
        const active = activeOf(session.id)
        if (!active) refuseStopping()
        if (data.action === 'send') {
          const item = id(data.id, 'Mensagem da fila'), first = store.queue(session.id)[0]
          if (first?.id !== item && !store.moveQueue(session.id, item, first?.id)) throw new HttpError(409, LEFT_QUEUE)
          if (active) sendFirst(session.id, active)
        }
        if (!store.queue(session.id).length) throw new HttpError(409, 'A fila desta conversa está vazia.')
        publishQueue(session.id)
        // Before the wait to go on is given up: it says whether the request before this one was heard.
        const before = active ? undefined : unheard(session)
        if (!active) governor.drop(session.id)
        if (!active) { retries.cancel(session.id); await pump(session.id, undefined, before) }
        return reply({ queue: queueView(session.id), session: decorate(store.get(session.id)) })
      }
      const item = id(data.id, 'Mensagem da fila')
      const done = data.action === 'remove' ? store.dequeue(session.id, item)
        : data.action === 'edit' ? store.editQueue(session.id, item, string(data.text, 'Mensagem', 32_000))
        : data.action === 'move' ? store.moveQueue(session.id, item, data.before === undefined || data.before === null ? undefined : id(data.before))
        : undefined
      if (done === undefined) throw new HttpError(400, 'Ação de fila desconhecida.')
      if (!done) throw new HttpError(409, LEFT_QUEUE)
      publishQueue(session.id)
      // Nothing is left to begin.
      if (data.action === 'remove' && !store.queue(session.id).length && governor.holdOf(session.id)?.started === false) governor.drop(session.id)
      if (data.action !== 'remove') void pumpIfIdle(session.id)
      return reply({ queue: queueView(session.id) })
    }
    if (request.path === '/v1/session') {
      if (data.action === 'dismiss' || data.action === 'restore') return reply({ session: await dismiss(id(data.session, 'Sessão'), data.action === 'dismiss', who, data.interrupt === true) })
      const session = mayWork(sessionFor(data.session, who), who)
      if (data.action === 'to-card') return await toCard(session, data, who)
      if (data.action === 'make-cards') return await cardsFrom(session, data, who)
      if (data.action === 'suggest-cards') {
        requireCapability(who, 'cards.create')
        const message = store.message(session.id, Number(data.message))
        if (message?.role !== 'assistant' || !String(message.text).trim()) throw new HttpError(404, 'Resposta não encontrada nesta conversa.')
        return reply({ cards: await suggestCards(String(message.text), store.setting('claudeKey')) })
      }
      if (data.action === 'ask') return reply({ aside: beside.ask(session, string(data.question, 'Pergunta', 4000).trim(), data.after === undefined ? undefined : id(data.after, 'Pergunta')) }, 202)
      if (data.action === 'forget-asides') { beside.forget(session.id, id(data.thread, 'Pergunta')); return reply({ ok: true }) }
      if (data.action === 'rename') store.patch(session.id, { title: string(data.title, 'Título', 240).trim(), titleBy: 'user' })
      else if (data.action === 'archive' || data.action === 'unarchive') store.patch(session.id, { archived: data.action === 'archive' ? 1 : 0 })
      else if (data.action === 'pin' || data.action === 'unpin') store.patch(session.id, { pinned: data.action === 'pin' ? 1 : 0 })
      else if (data.action === 'continue') {
        refuseStopping()
        const active = activeOf(session.id)
        if (active) {
          if (!silentSince(session.id)) throw new HttpError(409, 'A IA está trabalhando. Para parar, use Interromper.')
          // The engine continues the ones of its own cards.
          active.again = !session.card
          stop(active, 'agent')
        } else if (!retries.hurry(session.id)) throw new HttpError(409, 'Esta conversa não está esperando para continuar.')
      } else if (data.action === 'compact') {
        // It goes as a message, so with the AI at work it waits for its turn in the queue.
        if (!session.providerId) throw new HttpError(409, 'A conversa ainda não começou.')
        const keep = session.agent === 'claude' && data.keep ? string(data.keep, 'O que guardar', 2000).replace(/\s+/g, ' ').trim() : ''
        const text = '/compact' + (keep ? ' ' + keep : '')
        if (activeOf(session.id)) {
          if (store.queue(session.id).some(item => isCompact(item.text))) throw new HttpError(409, 'Já há um pedido para compactar na fila.')
          store.enqueue(session.id, text, [], false, undefined)
          publishQueue(session.id)
          void handOver(session.id)
          return reply({ session: decorate(store.get(session.id)), queued: true }, 202)
        }
        refuseStopping()
        // Compacting would pass for the answer to what a fall kept from it.
        if (unheard(session)) throw new HttpError(409, 'A IA ainda não ouviu a sua última mensagem. Continue a conversa antes de compactar.')
        await speak(session, text, 'normal', [])
      } else if (data.action === 'compact-at') {
        if (session.agent === 'antigravity') throw new HttpError(409, 'O Antigravity não deixa escolher quando a conversa se compacta sozinha.')
        const { at } = data
        if (at !== null && !(at === 'off' && session.agent === 'claude') && !(Number.isSafeInteger(at) && at >= COMPACT_MIN && at <= 10_000_000)) throw new HttpError(400, 'Ponto de compactação inválido.')
        store.patch(session.id, { compactAt: at === null ? null : String(at) })
        // An open program takes it now; if it does not, the next one does.
        void activeOf(session.id)?.program?.compactAt(compactOf(at)).catch(() => {})
      } else if (data.action === 'folder') {
        const reason = lostFolder(session)
        if (!reason) throw new HttpError(409, 'A pasta desta conversa continua no lugar.')
        if (session.card) throw new HttpError(409, 'Esta conversa é de um card. Retome o card, e o OTG prepara uma pasta nova.')
        if (busy(session.id)) throw new HttpError(409, 'Já há uma execução em andamento. Aguarde a resposta ou interrompa.')
        const project = usable(projectFor(data.project, who))
        moveTo(session, { project: project.id, cwd: null }, reason + ' A conversa continua em ' + project.name + ', na pasta ' + project.cwd + '.')
      } else throw new HttpError(400, 'Ação de sessão desconhecida.')
      return reply({ session: decorate(store.get(session.id)) })
    }
    if (request.path === '/v1/resources') { changeResources(data, who); return reply(resourcesFor(who) as unknown as Data) }
    if (request.path === '/v1/team') return reply({ team: await teams.act(String(mayWork(sessionFor(data.session, who), who).id), who, data) })
    if (request.path === '/v1/git') return reply(await gitCall(data, who))
    if (request.path === '/v1/files') return reply(filesCall(data.target, data, who))
    if (request.path === '/v1/devices') {
      // A phone that signed in with the password gets its own revocable credential, so it keeps working after the login ends.
      if (data.action === 'create') {
        const name = string(data.name, 'Nome do aparelho', 100)
        // Made in the relay, because it opens other machines too: only what it is recognized by comes here. Whoever calls this machine directly, without the
        // time only the relay writes, gets one of its own.
        if (request.at !== undefined && data.hash !== undefined) {
          const [hash, alias] = [data.hash, data.alias].map(value => { if (!/^[a-f0-9]{64}$/.test(String(value))) throw new HttpError(400, 'Aparelho inválido.'); return String(value) })
          store.addDevice({ hash, alias, name })
          return reply({ id: hash, machine }, 201)
        }
        const token = store.pair(store.issuePairing(), name)
        return reply({ token, id: digest(token), machine }, 201)
      }
      const hash = String(data.device ?? '')
      if (data.action === 'terminal' && store.allowTerminal(hash, data.allowed === true)) return reply({ ok: true })
      if (data.action === 'revoke' && store.revokeHash(hash)) return reply({ ok: true })
      if (data.action === 'approve' && store.approve(hash)) return reply({ ok: true })
      throw new HttpError(404, 'Aparelho não encontrado.')
    }
    if (request.path === '/v1/decision') {
      decision(data, who)
      return reply({ ok: true })
    }
    if (request.path === '/v1/interrupt') {
      const session = mayWork(sessionFor(data.session, who), who)
      interruptTalk(session.id)
      return reply({ ok: true }, 202)
    }
    throw new HttpError(404, 'Operação desconhecida.')
  }

  /** The subagents of a conversation or, with a name, everything one of them said and did. Only Claude Code keeps it. */
  /**
   * What a conversation made: the pictures its tools produced (kept as attachments) and the files it wrote that are still on the disk,
   * newest first. Only what the Files panel would open is listed: nothing outside the folder of the conversation, no credential, nothing
   * the .otgignore hides. A file written many times appears once, with the last time. Reading one is `POST files` with `fetch`.
   */
  function artifactsOf(row: Data, external: boolean): Data {
    const root = cwdOf(row), items = new Map<string, Data>()
    let base: string | undefined
    try { base = root ? realpathSync(root) : undefined } catch { /* The folder is gone: the pictures are still here. */ }
    for (const message of external ? [] : store.page(row.id, undefined, Number.MAX_SAFE_INTEGER)) {
      if (message.role === 'user') continue
      for (const item of (message.attachments ?? []) as Data[]) if (store.upload(String(item.id))) items.set('upload:' + item.id, { source: 'upload', id: item.id, name: item.name, mime: item.mime, size: item.size, at: message.at })
      for (const diff of (message.tool?.diff ?? []) as Data[]) {
        if (!base || typeof diff.path !== 'string' || !diff.path) continue
        try {
          const file = inside(base, relative(base, resolve(base, diff.path))), info = statSync(file)
          if (!info.isFile()) continue
          const path = file.slice(base.length + 1)
          items.delete('file:' + path)
          items.set('file:' + path, { source: 'file', path, name: basename(file), mime: typeOf(file), size: info.size, at: message.at })
        } catch { /* Removed since, outside the folder, a credential or hidden: not something to show. */ }
      }
    }
    const all = [...items.values()].reverse()
    return { known: true, items: all.slice(0, 500), ...(all.length > 500 ? { truncated: true } : {}), now: Date.now() }
  }

  function helpers(row: Data, agent?: string): Data {
    const cwd = row.cwd ?? projects.get(row.project)?.cwd, known = row.agent === 'claude' && row.providerId && cwd
    const working = busy(row.id) || atWork(watchKey(row))
    if (agent !== undefined) {
      if (!known) throw new HttpError(404, 'Subagente não encontrado nesta conversa.')
      return { ...subagentTalk(String(cwd), String(row.providerId), agent, working), now: Date.now() }
    }
    return { known: Boolean(known), items: known ? subagentsOf(String(cwd), String(row.providerId), working) : [], now: Date.now() }
  }

  async function fullDetail(row: Data, isExternal: boolean, before: string | undefined): Promise<Data> {
    if (before !== undefined && !/^\d{1,15}$/.test(before)) throw new HttpError(400, 'Página inválida.')
    // Said in a terminal while nobody looked. Antigravity takes a while to tell it, and then it arrives as events.
    if (!isExternal && before === undefined && row.providerId && !busy(row.id) && !atWork(watchKey(row))) { await Promise.race([caughtUp(row.id), new Promise(resolve => setTimeout(resolve, 1500))]); row = store.get(row.id) }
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
    const cwd = row.cwd ?? projects.get(row.project)?.cwd ?? null, problem = isExternal ? undefined : lostFolder(row)
    return {
      session: isExternal ? externalView(row) : decorate(row, true),
      messages, before: older ? messages[0].sequence : null, running: busy(row.id), draft: drafts.get(row.id) ?? null, now: Date.now(),
      epoch: hub.epoch, seq: hub.seq, activity: activity.get(row.id) ?? null, queue: isExternal ? [] : queueView(row.id),
      usage: usageOf(row).usage, todos: isExternal ? talks.get(watchKey(row))?.todos ?? [] : list(row.todos), mode: row.mode ?? usualMode(row.agent),
      cwd, branch: cwd ? await branchOf(cwd) : null, card: row.card ?? null, asides: isExternal ? [] : beside.list(row.id).filter(item => Date.now() - item.at < 6 * 3_600_000).slice(-3), ...(problem ? { folderProblem: problem } : {}),
      pending: [...allPending().map(item => item.data), ...(lost.get(row.id) ?? [])].filter(data => data.session === row.id).map(data => pendingView(data, false)),
    }
  }

  /** The window of each model, when the agent told it here at least once. */
  function withWindows(agent: AgentCapability): AgentCapability {
    if (asksModels && agent.id === 'claude' && agent.available) claudeKnown(600_000)
    if (!counting) return agent
    if (agent.id === 'claude') counting.learn('claude', claudeKnown().value?.windows ?? [])
    const known = counting.models(agent.id)
    return { ...agent, models: agent.models.map(model => { const window = (known.get(model.resolved ?? model.id) ?? [...known.values()].find(item => item.label === model.label))?.window; return window ? { ...model, contextWindow: window } : model }) }
  }

  const ownOf = (project: string) => { const own = ownDefaults(projects.get(project)!.cwd); return own.length ? { ownDefault: own } : {} }

  async function inventory({ principal: who }: Call): Promise<Reply> {
    if (config.claudeHooks) syncHooks()
    const refreshing = discover()
    const [agents] = await Promise.all([
      detectAgents(),
      discoveryAt ? Promise.resolve() : refreshing,
    ])
    const externalSessions = [...new Map([...external, ...hooks().sessions]).values()].filter(row => listed(row.project) && sees(who, row)).map(externalView)
    const known = !who.can.includes('sessions.view') ? [] : [...store.list().filter(row => (projects.has(row.project) || row.kind === 'general') && sees(who, row)), ...externalSessions] as Data[]
    const asked = who.can.includes('sessions.view') ? [...allPending().map(({ data }) => data), ...[...lost.values()].flat()].filter(data => reaches(who, placeOfRequest(data.session))) : []
    const waitingIds = new Set(asked.map(data => data.session))
    const rank = (row: Data) => waitingIds.has(row.id) ? 2 : busy(row.id) || row.live ? 1 : 0
    const sessions = known.sort((a, b) => rank(b) - rank(a) || Number(b.updated) - Number(a.updated)).slice(0, INVENTORY_LIMIT)
      .map(row => row.external ? row : line(row))
    return reply({
      sessionsTotal: known.length, resources: governor.brief(),
      machine: machineFor(who, machineInfo()), protocol: PROTOCOL, settings: { codexPolicy: store.setting('codexPolicy') || 'default', permissions: skipsPermissions() ? 'skip' : 'ask', transcription: store.setting('transcription') || 'off', autoResume: store.setting('autoResume') || 'on', autoCards: store.setting('autoCards') || 'all', sharpen: store.setting('sharpen') || 'all', delivery: store.setting('delivery') || 'off', mend: store.setting('mend') || 'off', voiceKind: store.setting('voiceKind') || voice?.kind, voiceModel: store.setting('voiceModel') || voice?.model, effective: inEffect(),
        configured: who.can.includes('settings.manage') ? ['geminiKey','openaiKey','claudeKey','githubToken'].filter(key => store.setting(key)) : [] }, discovering: Boolean(discovery), now: Date.now(),
      agents: who.can.includes('sessions.write') ? agents.map(withWindows).map(agent => ({ ...agent, capabilities: { ...agent.capabilities, usualMode: usualMode(agent.id) } })) : [], capabilities: abilities(),
      projects: [...[...projects.values()].filter(project => reaches(who, placeOfProject(project))).map(project => { const { id, name } = project; return { id, name, repos: repos.get(id) ?? [], available: !unusable.has(id), reason: unusable.get(id) ?? null, ...(isRoot(project) ? { root: true } : {}), ...ownOf(id) } }),
        ...(sessions.some(row => row.project === HOME.id) ? [{ id: HOME.id, name: HOME.name, repos: [], available: false, reason: HOME_ONLY }] : []),
        ...(sessions.some(row => row.kind === 'general') ? [{ ...GENERAL, repos: [], available: true, reason: null }] : []), ...(wholeMachine(who) ? rejected : [])],
      sessions,
      pending: asked.map(data => pendingView(data, true)),
      // Absent is not the same as none: a machine without the measures says nothing.
      ...(who.can.includes('machines.view') && context.services.metrics ? { alerts: alertsFor(who, context.services.metrics.alerts(), pathOf) } : {}),
    })
  }

  function search({ principal: who, query }: Call): Reply {
    const term = string(query?.q, 'Busca', 200).trim().toLocaleLowerCase()
    // What this person does not see is taken out before the cut: the conversations of somebody else never push theirs out of the answer.
    let rows: Data[] = [], limit = 200
    for (;; limit *= 4) {
      const all = store.search(term, limit)
      rows = all.filter(row => (projects.has(row.project) || row.kind === 'general') && sees(who, row)).slice(0, 50)
      if (rows.length === 50 || all.length < limit) break
    }
    const found = rows.map(({ text, kind: _kind, owner: _owner, cwd: _cwd, ...row }) => {
      const at = text ? String(text).toLocaleLowerCase().indexOf(term) : -1
      return { ...row, snippet: at < 0 ? '' : (at > 60 ? '…' : '') + String(text).slice(Math.max(0, at - 60), at + term.length + 100).replace(/\s+/g, ' ') }
    })
    const local = [...external.values()].filter(row => sees(who, row) && row.title.toLocaleLowerCase().includes(term)).slice(0, 50)
      .map(row => ({ session: row.id, title: row.title, project: row.project, agent: row.agent, at: row.updated, snippet: '' }))
    return reply({ items: [...found, ...local].sort((a: Data, b: Data) => b.at - a.at).slice(0, 80) })
  }

  async function detail({ principal: who, query, params: { id: sessionId, cursor } }: Call): Promise<Reply> {
    if (config.claudeHooks) syncHooks()
    const externalSession = hooks().sessions.get(sessionId) ?? external.get(sessionId)
    // No conversation has this id: it is the only answer about usage that fits in the routes of the contract.
    if (!externalSession && sessionId === 'usage') return reply(usageReport(who, query) as unknown as Data)
    if (!externalSession && sessionId === 'commands') {
      if (!AGENTS.includes(String(query?.agent))) throw new HttpError(400, 'Agente desconhecido.')
      return reply(await slashFor(String(query!.agent), query?.project ? projectFor(query.project, who).cwd : homedir()) as unknown as Data)
    }
    const rawSession = externalSession ?? store.get(sessionId)
    if (!sees(who, rawSession)) throw new HttpError(404, 'Sessão não encontrada.')
    if (!rawSession.card && rawSession.kind !== 'general' && !listed(rawSession.project)) projectFor(rawSession.project)
    if (query?.usage === '1') return reply(await usageDetail(rawSession) as unknown as Data)
    if (query?.context === '1') return reply(await contextFor(rawSession, Boolean(externalSession)) as unknown as Data)
    if (query?.commands === '1') return reply(await slashFor(String(rawSession.agent), cwdOf(rawSession)) as unknown as Data)
    if (query?.asides === '1') return reply({ items: externalSession ? [] : beside.list(rawSession.id) })
    if (query?.agents === '1' || query?.agent !== undefined) return reply(helpers(rawSession, query.agent))
    if (query?.front === '1') { if (externalSession) throw new HttpError(404, 'Sessão não encontrada.'); return reply({ front: await frontSeen(rawSession) }) }
    if (query?.artifacts === '1') return reply(artifactsOf(rawSession, Boolean(externalSession)))
    // An old conversation is only read when somebody opens it; what is found arrives as an event.
    if (rawSession.providerId && query?.before === undefined) void counting?.touch(String(rawSession.agent), String(rawSession.providerId))
    if (query?.full === '1') return reply(await fullDetail(rawSession, Boolean(externalSession), query.before))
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

  /** The runtime as one person sees it: a program, a container or a tunnel out of reach does not exist. */
  async function runtimeFor(who: Principal) {
    const state = await runtime.inspect()
    if (wholeMachine(who)) return state
    const mine = (projectId: string | null) => { const project = projectId && projects.get(projectId); return Boolean(project) && reaches(who, placeOfProject(project as Project)) }
    const servers = state.servers.filter(server => mine(server.projectId)), ports = new Set(servers.map(server => server.port))
    return { ...state, servers, containers: state.containers.filter(item => mine(item.projectId)), managed: state.managed.filter(item => mine(item.project)), tunnels: state.tunnels.filter(item => ports.has(item.localPort)) }
  }

  async function runtimeAction(call: Call): Promise<Reply> {
    const data = object(call.body), who = call.principal
    if (data.action === 'start-dev') usable(projectFor(data.project, who))
    else if (!wholeMachine(who)) {
      const state = await runtimeFor(who), wanted = String(data.id ?? '')
      const container = state.containers.some(item => item.id && (item.name === wanted || item.id === wanted || wanted.startsWith(item.id)))
      const found = data.action === 'container' || (data.action === 'logs' && data.kind === 'container') ? container
        : data.action === 'logs' || (data.action === 'stop-process' && data.id !== undefined) ? state.managed.some(item => item.id === wanted)
        : data.action === 'stop-process' ? state.servers.some(server => server.pid === Number(data.pid))
        : data.action === 'tunnel-open' ? state.servers.some(server => server.port === Number(data.localPort)) : state.tunnels.some(item => item.id === wanted)
      if (!found) throw new HttpError(404, 'Não encontrado nos projetos ao seu alcance.')
    }
    // Starting a server or opening a tunnel twice is not the same as once; reading the log is.
    return data.action === 'logs' || !call.requestId ? reply(await runtime.action(data)) : await once(call, data, async () => reply(await runtime.action(data)))
  }

  // ---- What the models used. Counted from the histories of the agents, so a conversation of a terminal counts like the others.

  /** The conversation of an agent as the list shows it. */
  const rowOf = (agent: string, providerId: string): Data | undefined => store.byProvider(agent, providerId) ?? [...external.values()].find(row => row.agent === agent && row.providerId === providerId)
  // A database in memory is a test, and the histories of whoever runs it are not part of it.
  const counting = config.usage === true || (config.usage !== false && !temporary) ? createUsage({ file: join(stateDir, 'usage.db'), note, changed: (agent, providerId) => {
    const row = closed || !watched() ? undefined : rowOf(agent, providerId)
    if (!row) return
    tellAll('usage', { session: row.id, usage: usageOf(row).usage }, placeOfRow(row))
    if (row.external) publishSession(externalView(row)); else store.onSession(row.id)
  } }) : undefined

  /** The history has everything, also what was done in a terminal; what the turn in course tells is newer, and only it knows the cost. */
  function usageOf(row: Data): SessionSummary {
    let found = counting?.summary(String(row.agent), row.providerId)
    const own: SessionUsage = row.external ? {} : store.usageOf(row.id)
    if (!found) return { usage: own, used: null }
    // Compacted after the last answer: the history only has the size of before.
    if (own.compactedAt && own.contextTokens && own.compactedAt > Number(found.used?.at ?? 0)) found = { ...found, usage: { ...found.usage, contextTokens: own.contextTokens, compactedAt: own.compactedAt } }
    if (busy(row.id)) {
      const now = fresh.get(row.id) ?? {}, usage: SessionUsage = { ...found.usage, ...now }
      // This turn already answered without saying how much fits, and it may use another model than the one of the history.
      if (now.contextTokens !== undefined && now.contextWindow === undefined) {
        const model = row.model ? optionOf(String(row.agent), String(row.model))?.resolved ?? String(row.model) : found.used?.model
        const size = model === found.used?.model ? found.usage.contextWindow : model ? counting?.models(String(row.agent)).get(model)?.window : undefined
        if (size && size >= now.contextTokens) usage.contextWindow = size; else delete usage.contextWindow
      }
      return { usage, used: found.used }
    }
    // Work done elsewhere after the last turn of the OTG has no cost here, and the old total would be a wrong one.
    const later = Number(row.finished) > 0 && Number(found.used?.at) > Number(row.finished) + 60_000
    const window = [found.usage.contextWindow, later ? undefined : own.contextWindow].find(size => size && size >= (found.usage.contextTokens ?? 0))
    return { usage: { ...found.usage, ...(window ? { contextWindow: window } : {}), ...(typeof own.costUsd === 'number' && !later ? { costUsd: own.costUsd } : {}) }, used: found.used }
  }
  const lineUsage = (row: Data) => { const { usage, used } = usageOf(row); return { ...(Object.keys(usage).length ? { usage } : {}), used } }

  /**
   * The choices that keep a conversation as it is: the model and the effort of its last answer. Without this, a conversation of a terminal
   * would go on with the default of the agent, which may be another one.
   */
  async function asUsed(row: Data): Promise<{ model: string | null; effort: string | null } | undefined> {
    const used = usageOf(row).used
    if (!used) return undefined
    // The exact model, and not a short name like "opus", which moves to the next version. Antigravity only takes the names of its own list.
    const options = row.agent === 'antigravity' ? (await detectAgents()).find(item => item.id === row.agent)?.models ?? [] : undefined
    const model = options ? (options.find(item => item.id === used.model) ?? options.find(item => used.label && item.label === used.label))?.id ?? null : MODEL_RE.test(used.model) ? used.model : null
    return { model, effort: model && used.effort && EFFORTS.has(used.effort) ? used.effort : null }
  }

  /**
   * The model and the effort of the next turn. "Padrão" in a conversation that goes on becomes a model by name: when resumed without one, the agents
   * keep the model of before, and the change would not happen.
   */
  async function optionsFor(row: Data, asked: ReturnType<typeof parseExecutionOptions>, now: QueueRun): Promise<QueueRun> {
    const agent = String(row.agent)
    let model = asked.hasModel ? asked.model ?? null : now.model
    if (asked.hasModel && !model && (now.model || usageOf(row).used)) {
      const cwd = row.cwd ? realDirectory(row.cwd) : row.kind === 'general' ? undefined : projects.get(row.project)?.cwd
      model = cwd && await defaultModel(agent, cwd) || null
      if (!model) throw new HttpError(409, 'O agente não disse qual é o modelo padrão dele. Escolha o modelo pelo nome.')
    }
    return fitted(agent, model, asked.hasEffort ? asked.effort ?? null : now.effort)
  }

  // The last list of models of each agent stays on the disk: one that is slow after a restart does not leave the screens without models.
  const asksModels = config.models === undefined ? Boolean(counting) : config.models === true
  if (asksModels) keepListsIn(join(stateDir, 'modelos.json'))
  async function askAgents({ body }: Call): Promise<Reply> {
    if (body?.action !== 'models') throw new HttpError(400, 'Ação inválida.')
    const agent = string(body.agent, 'Agente', 40)
    return reply({ agent, listing: await relist(agent) })
  }

  const AGENTS = ['claude', 'codex', 'antigravity']
  /** Which project each folder belongs to. The cards work in folders of their own, so their conversations tell. */
  function usageReport(who: Principal, query: Request['query']): UsageReport {
    const now = Date.now(), wanted = Number(query?.today), day = 86_400_000
    // The day begins when it does for whoever looks.
    const today = wanted > now - 2 * day && wanted <= now ? wanted : new Date(now).setHours(0, 0, 0, 0)
    const whole = wholeMachine(who), names = new Map<string, string>(), rows = new Map<string, UsageRow>()
    const cards = new Map(store.list().filter(row => row.cwd && projects.has(row.project)).map(row => [String(row.cwd), String(row.project)]))
    const generals = realDirectory(generalRoot) ?? generalRoot, mine = join(generals, digest(who.id).slice(0, 16)), places = new Map<string, { id: string; name: string } | undefined>()
    const place = (cwd: string) => {
      if (isGeneral(cwd)) return whole || cwd === mine ? GENERAL : undefined
      const project = projects.get(cards.get(cwd) ?? '') ?? projectAt(cwd)
      if (project) return reaches(who, placeOfProject(project)) ? project : undefined
      return whole ? realDirectory(cwd) === HOME.cwd ? HOME : OTHERS : undefined
    }
    const labels = new Map(AGENTS.map(agent => [agent, counting?.models(agent)]))
    for (const item of counting?.totals(today, today - 6 * day, today - 29 * day) ?? []) {
      if (!places.has(item.cwd)) places.set(item.cwd, place(item.cwd))
      const project = places.get(item.cwd)
      if (!project) continue
      names.set(project.id, project.name)
      const key = JSON.stringify([item.agent, item.model, project.id]), row = rows.get(key)
      if (row) for (const period of ['today', 'week', 'month'] as const) row[period] = addTokens(row[period], item[period])
      else rows.set(key, { agent: item.agent, model: item.model, label: (item.model && labels.get(item.agent)?.get(item.model)?.label) || null, project: project.id, today: item.today, week: item.week, month: item.month })
    }
    const agents = AGENTS.flatMap((agent): AgentUsage[] => {
      const here = installed(agent === 'antigravity' ? 'agy' : agent), used = [...rows.values()].some(row => row.agent === agent)
      if (!here && !used) return []
      const plan = !whole ? { limits: null, why: 'Os limites são da conta inteira. Só quem vê a máquina toda vê.' } : !here ? { limits: null, why: 'O agente não está instalado nesta máquina.' }
        : agent === 'claude' && store.setting('claudeKey') ? { limits: null, why: 'As conversas daqui usam uma chave de API, que não tem limite de plano.' } : planOf(agent)
      return [{ agent, limits: plan.limits, ...(plan.why ? { limitsWhy: { text: plan.why } } : {}), ...('at' in plan && plan.at ? { limitsAt: plan.at } : {}),
        ...(used ? {} : { missing: { text: counting ? 'Nenhum uso registrado nos últimos 30 dias.' : 'A contagem de uso está desligada nesta máquina.' } }) }]
    })
    counting?.refresh()
    return { at: now, reading: counting?.reading() ?? null, whole, agents, rows: [...rows.values()], projects: [...names].map(([id, name]) => ({ id, name })) }
  }

  /** What the context is made of, and what may be done about it. */
  async function contextFor(row: Data, outside: boolean): Promise<SessionContext> {
    const { usage, used } = usageOf(row), agent = String(row.agent), chosen = outside ? null : compactOf(row.compactAt)
    const cwd = row.cwd ? realDirectory(row.cwd) : projects.get(row.project)?.cwd, started = Boolean(row.providerId), window = usage.contextWindow ?? 0
    const base: SessionContext = { known: false, total: usage.contextTokens ?? 0, window, parts: [], auto: chosen, chosen, ...(usage.compactedAt ? { compactedAt: usage.compactedAt } : {}), can: { now: false, keep: false, off: false } }
    if (agent === 'antigravity') return { ...base, can: outside ? { ...base.can, why: { text: 'Esta conversa está em um terminal. Continue pelo OTG para mudar isto, ou use /compact lá.' } } : { ...base.can, now: started, why: { text: 'O Antigravity não deixa escolher quando a conversa se compacta sozinha.' } }, why: { text: 'O Antigravity não conta do que o contexto é feito.' } }
    base.can = outside ? { ...base.can, why: { text: 'Esta conversa está em um terminal. Continue pelo OTG para mudar isto, ou use /compact lá.' } } : { now: started, keep: agent === 'claude', off: agent === 'claude', at: { min: COMPACT_MIN, max: Math.max(COMPACT_MIN, (window || 200_000) - RESERVE) } }
    if (agent !== 'claude') return { ...base, why: { text: 'O Codex não conta do que o contexto é feito.' } }
    if (!started || !cwd) return { ...base, why: { text: 'A conversa ainda não começou.' } }
    try {
      const program = activeOf(row.id)?.program, model = String(row.model ?? used?.model ?? '') || undefined
      const found = contextOf(program ? await program.context() : await readContext(cwd, String(row.providerId), { model, apiKey: store.setting('claudeKey') }))
      // A chosen point makes the window told by the agent smaller than the real one.
      const real = Math.max(window, found.window)
      return { ...base, ...found, known: true, window: real, auto: chosen ?? found.auto, ...(base.can.at ? { can: { ...base.can, at: { min: COMPACT_MIN, max: Math.max(COMPACT_MIN, real - RESERVE) } } } : {}) }
    } catch (error) { return { ...base, why: { text: error instanceof HttpError ? error.message : 'O Claude Code não respondeu do que o contexto é feito.' } } }
  }

  async function usageDetail(row: Data): Promise<SessionUsageDetail> {
    if (row.providerId) await counting?.touch(String(row.agent), String(row.providerId))
    const known = row.providerId && counting ? counting.detail(String(row.agent), String(row.providerId)) : { turns: [], turnsTotal: 0, models: [] }
    return { ...usageOf(row), ...known, ...(known.turns.length ? {} : { why: { text: counting ? 'O histórico do agente não traz o uso desta conversa.' : 'A contagem de uso está desligada nesta máquina.' } }) }
  }

  const pathOf = (project: string) => projects.get(project)?.cwd
  function events(request: Call): Reply {
    const { principal: who, token, query } = request
    let counted = false
    const terminal = () => request.elevated === true || store.terminalAllowed(token)
    return eventStream(hub, query, () => request.principal !== undefined && (!isLocal(who) || store.authorized(token)), () => { localWatchers += counted ? -1 : 1; counted = true },
      item => (!String(item.type).startsWith('terminal') || terminal()) && (eventFor(who, item, { v3: knows(query, item), pathOf }) ?? false))
  }

  const saved = (call: Call) => once(call, object(call.body), () => mutate(call))
  const reading = (actions: string[], read: (call: Call) => Promise<Data> | Data) => async (call: Call) => actions.includes(call.body?.action) ? reply(await read(call)) : saved(call)
  /** The conversations and what already existed before version 3. The rest is in the modules. */
  const core: HostModule = {
    routes: {
      'GET inventory': inventory,
      'GET events': events,
      'POST agents': askAgents,
      'GET search': search,
      'GET sessions/:id': detail,
      'GET sessions/:id/before/:cursor': detail,
      'GET runtime': async call => reply(await runtimeFor(call.principal)),
      'GET dns': async () => reply(await dns.status()),
      'GET devices': () => reply({ items: store.devices().map(row => ({ id: row.hash, name: row.name, terminal: Boolean(row.terminal), ...(row.pending ? { pending: true } : {}) })) }),
      'GET uploads/:id': call => reply(uploads.status(uploadFor(call.params.id, call.principal))),
      'GET uploads/:id/content': async call => {
        const uploadId = uploadFor(call.params.id, call.principal)
        return reply(call.query?.size === 'thumb' ? await miniature(uploadId) : uploads.content(uploadId, call.query?.part))
      },
      'POST pair': () => { throw new HttpError(404, 'Operação desconhecida.') },
      'POST uploads': call => reply(uploads.open(object(call.body), ownerOf(call.principal)), 201),
      'POST uploads/:id/part': call => reply(uploads.part(uploadFor(call.params.id, call.principal, true), object(call.body))),
      'POST uploads/:id/complete': call => reply(uploads.complete(uploadFor(call.params.id, call.principal, true))),
      'POST uploads/:id/cancel': call => reply(uploads.cancel(uploadFor(call.params.id, call.principal, true))),
      'POST start': saved, 'POST resume': saved, 'POST message': saved, 'POST queue': saved, 'POST decision': saved, 'POST interrupt': saved, 'POST session': saved, 'POST resources': saved, 'POST team': saved,
      'GET resources': call => reply(resourcesFor(call.principal) as unknown as Data),
      'POST command': async call => reply(await interpret(interpreter(), string(call.body?.text, 'Comando', 4000), store.setting('claudeKey'), call.body?.names)),
      'POST voice': async call => {
        const data = object(call.body)
        if (data.action === 'say') return reply(await talk.say(data.text, data.lang, data.voice))
        const { ready, reason } = abilities().transcription, kind = transcription(true)
        if (!kind || !ready) throw new HttpError(503, reason!, { setup: true })
        // Opening the model takes seconds, so it begins when the person opens the conversation by voice and not at the first sentence.
        if (data.action === 'open') { if (kind === 'local') talk.open(); return reply({ ok: true }) }
        if (data.action !== 'hear') throw new HttpError(400, 'Ação inválida.')
        return reply({ text: await hearSpoken(data.audio, kind === 'local' ? talk.hear : path => transcriber(true)!({ path } as LocalAttachment)) })
      },
      'POST transcribe': async call => {
        const listen = async () => reply({ text: await dictated(call.body?.upload, call.principal) })
        // The relay gives up on an answer after some seconds: the same request sent again waits for the work already going on.
        return call.requestId ? await once(call, object(call.body), listen) : await listen()
      },
      'POST revoke': call => { store.revoke(call.token); return reply({ ok: true }) },
      'POST devices': saved, 'POST settings': saved,
      'POST github': reading(['issues', 'boards', 'cards', 'hub-boards', 'hub-board', 'hub-item', 'hub-states', 'hub-inbox', 'analysis'], call => githubCall(object(call.body), call.principal)),
      'POST git': reading(['status', 'diff', 'log', 'branches'], call => gitCall(object(call.body), call.principal)),
      'POST files': reading(['list', 'read', 'fetch'], call => filesCall(call.body?.target, object(call.body), call.principal)),
      'POST runtime': runtimeAction,
      'POST dns': async call => reply(await dns.action(object(call.body))),
    },
  }

  // ---- What the modules see of this host.

  const locks = () => locksOf(config.remote)
  const refsOf = (): ProjectPlace[] => [...projects.values()].map(({ id, name, cwd }) => ({ id, name, path: cwd }))
  const projectListeners = new Set<() => void>()
  function projectsChanged() {
    for (const listener of [...projectListeners]) try { listener() } catch (error) { note('Aviso de projetos: ' + (error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida')) }
    hub.publish('projects')
  }

  /** "search" looks for the repositories inside of it too. */
  function addProject({ path, name }: { path: string; name?: string }, search = true): ProjectPlace {
    if (!isAbsolute(string(path, 'Pasta do projeto', 4096))) throw new HttpError(400, 'Falta o caminho completo da pasta do projeto.')
    const reason = folderProblem(path)
    if (reason) throw new HttpError(409, reason)
    const cwd = realpathSync(path)
    if (cwd === '/') throw new HttpError(400, 'A raiz do sistema não pode ser um projeto.')
    if (ignored(cwd)) throw new HttpError(409, HIDDEN)
    const known = [...projects.values()].find(project => project.cwd === cwd)
    if (known) return { id: known.id, name: known.name, path: cwd }
    // A folder that was already a project comes back as the same one, with its conversations, its links and who may see it: first by the id
    // of host.json, which is the one of the next start, then by the one it had when it was taken out.
    const listed = (Array.isArray(config.projects) ? config.projects as Data[] : []).find(entry => typeof entry?.cwd === 'string' && isAbsolute(entry.cwd) && realOf(entry.cwd) === cwd && typeof entry.id === 'string' && /^[a-z0-9][a-z0-9._-]{0,127}$/i.test(entry.id)), before = store.panelProjects().find(row => row.path === cwd)
    const title = name === undefined ? String(before?.name ?? (typeof listed?.name === 'string' && listed.name.trim() ? listed.name.trim().slice(0, 240) : basename(cwd))) : string(name, 'Nome do projeto', 240).trim()
    // The same id the search for repositories gives, so conversations saved before stay in the project.
    const slug = basename(cwd).normalize('NFD').replace(/[^\w.-]+/g, '').replace(/^[^a-z0-9]+/i, '').slice(0, 60) || 'repo'
    const project: Project = { id: [listed?.id, before?.id].find(item => item && !projects.has(item)) ?? slug.toLowerCase() + '-' + digest(cwd).slice(0, 6), name: title, cwd }
    store.savePanelProject({ path: cwd, id: project.id, name: title, hidden: false })
    hidden.delete(cwd)
    configured.set(project.id, cwd)
    projects.set(project.id, project)
    titles.set(project.id, title)
    scan(project)
    if (search) registerRepositories()
    projectsChanged()
    return { id: project.id, name: project.name, path: cwd }
  }

  function removeProject(projectId: string) {
    const project = projectFor(projectId)
    store.savePanelProject({ path: project.cwd, id: project.id, name: titles.get(project.id) ?? project.name, hidden: true })
    hidden.add(project.cwd)
    projects.delete(project.id); configured.delete(project.id); unusable.delete(project.id); repos.delete(project.id); titles.delete(project.id); owned.delete(project.id)
    nameAll()
    projectsChanged()
  }

  let relayChannels: ChannelUse[] | undefined
  const newest = createOtgLatest(stateDir, () => hub.publish('machine', { machine: machineInfo() }), config.versions !== false)
  const context: HostContext = {
    config, stateDir, db: store.db, machine: () => machineInfo(), projects: refsOf, addProject: item => addProject(item), removeProject, locks, relayChannels: () => relayChannels,
    folder(target: TerminalTarget, who: Principal) {
      const { machine: whole, ssh } = object(target)
      if (ssh !== undefined) throw new HttpError(400, 'Este destino não é uma pasta desta máquina.')
      if (whole !== true) return folderOf(target, who)
      if (!wholeMachine(who)) throw new HttpError(404, 'Este destino pede a máquina inteira.')
      return HOME.cwd
    },
    publish: (type, data, scope) => { hub.publish(type, scope ? { ...data, scope } : data) },
    live: event => { if (watched()) hub.live(event) },
    watched,
    sessions: () => store.list().map(row => ({ id: String(row.id), title: String(row.title), project: String(row.project), running: busy(String(row.id)), owner: row.owner ?? null, ...(row.kind === 'general' ? { general: true } : {}) })),
    activity: activityOf,
    save() { if (!closed) for (const [session, timer] of keeping) { clearTimeout(timer); keeping.delete(session); store.keepDraft(session, drafts.get(session) ?? null) } },
    services: {
      talks: {
        check(body, who) {
          refuseStopping()
          if (!['claude', 'codex', 'antigravity'].includes(string(body.agent, 'Agente'))) throw new HttpError(400, 'Agente desconhecido.')
          const input = body.text ? string(body.text, 'Mensagem', 32_000) : ''
          if (body.agent === 'claude') paid(input, body)
          attachmentsOf(body.attachments, who); parseMode(body); parseExecutionOptions(body)
          if (body.priority !== undefined && !isPriority(body.priority)) throw new HttpError(400, 'Prioridade inválida.')
        },
        async start(call, { kind: _kind, moved: _moved, parent: _parent, front: _front, ...body }, note) {
          const { body: { session } } = await mutate({ ...call, path: '/v1/start', body })
          store.append(session.id, 'system', note)
          return String(session.id)
        },
      },
      board: { async card(project, draft) { const at = projects.get(project); return at && cardsMaker ? (await cardsMaker('', at, [draft], 'ai'))[0]?.number : undefined } },
    },
  }
  const modules = [core, ...moduleFactories.map(create => create(context))]
  const dispatch = createDispatch(modules, { locks, released: token => store.terminalAllowed(token), refuse: (route, body) => refuseLeaving(route, body, context.services) })

  const FEATURES: Record<Feature, string> = {
    metrics: 'medidas', docker: 'contêineres', services: 'serviços', caddy: 'sites', updates: 'atualizações', ops: 'operações', inspect: 'a leitura com root',
    admin: 'as mudanças com root', terminal: 'terminal', desktop: 'área de trabalho', devices: 'aparelhos por adb', dependencies: 'dependências', gitlab: 'GitLab',
  }
  /** Who this machine is and what can be done on it. The modules fill what they measure; a closed lock stands over all of them. */
  function machineInfo(): MachineInfo {
    const open = locks(), found: Partial<Record<Feature, Ready>> = Object.assign({ terminal: abilities().terminal }, ...modules.map(module => module.features?.() ?? {}))
    const features = Object.fromEntries(Object.keys(FEATURES).map(name => [name, open[name as Lock] === false ? { ready: false, reason: LOCKED_HERE }
      : found[name as Feature] ?? { ready: false, reason: 'Esta versão do OTG ainda não informa ' + FEATURES[name as Feature] + '.' }])) as Record<Feature, Ready>
    const role = process.env.TERMUX_VERSION ? 'phone' : ['dev', 'deploy', 'other', 'phone'].includes(config.role) ? config.role : 'dev'
    return Object.assign({
      ...machine, role, user: (() => { try { return userInfo().username } catch { return undefined } })(),
      os: { id: platform(), name: systemName(), version: release(), arch: arch() }, cores: availableParallelism(), bootedAt: Math.round((Date.now() - uptime() * 1000) / 60_000) * 60_000,
      limits: ALERT_LIMITS,
    }, ...modules.map(module => module.info?.() ?? {}), { id: machine.id, otg: { version: VERSION, protocol: PROTOCOL, teams: 1, ...(newest.version() ? { latest: newest.version() } : {}) }, features }) as MachineInfo
  }

  function activityOf(): Activity {
    const talks: Activity['talks'] = [], limit = pendingHours * 3_600_000, now = Date.now()
    const asked = new Map<string, number>()
    for (const { data } of allPending()) asked.set(data.session, Math.max(asked.get(data.session) ?? 0, Number(data.expiry)))
    const add = (row: Data, state: Activity['talks'][number]['state'], since: unknown, until?: number) => {
      if (until === undefined || until > now) talks.push({ id: String(row.id), title: brief(row.title, 80), project: row.kind === 'general' ? null : String(row.project), owner: row.owner ?? null, general: row.kind === 'general', card: row.card ?? cardRefs.get(row.id)?.id ?? null, state,
        ...(Number(since) > 0 ? { since: Number(since) } : {}), ...(until === undefined ? {} : { until }) })
    }
    const told = new Set<string>()
    for (const sessionId of governor.held()) if (!busy(sessionId)) {
      told.add(sessionId)
      const hold = governor.holdOf(sessionId)!
      // One that a person paused only goes on with a person.
      add(store.get(sessionId), hold.why === 'person' ? 'queued' : 'waiting', hold.at, hold.why === 'person' ? hold.at + limit : undefined)
    }
    for (const sessionId of new Set([...running.keys(), ...starting.keys(), ...retries.sessions()])) {
      if (told.has(sessionId)) continue
      told.add(sessionId)
      const row = store.get(sessionId)
      add(row, !busy(sessionId) ? 'waiting' : asked.has(sessionId) ? 'asking' : 'working', row.situationAt ?? row.updated, busy(sessionId) ? asked.get(sessionId) : undefined)
    }
    // After an error the queue waits for the person; one between two turns, or with nothing against it, goes by itself.
    for (const row of store.waitingToSend()) if (!told.has(String(row.id))) {
      told.add(String(row.id))
      if (row.status === 'entre turnos' || (row.status === 'pronta' && !row.card)) add(row, 'waiting', row.updated)
      else add(row, 'queued', row.updated, Number(row.updated) + limit)
    }
    const outside = new Map([...external.values()].map(row => [watchKey(row), row]))
    for (const [key, state] of terminal) if (state.live === 'busy' || state.live === 'waiting') {
      const [agent] = key.split(':'), own = store.byProvider(agent!, key.slice(agent!.length + 1)), row = own ?? outside.get(key)
      if (own && told.has(String(own.id))) continue
      add(row ? own ? row : externalView(row) : { id: key, title: 'Sem nome', project: HOME.id }, state.live === 'busy' ? 'working' : 'asking', state.at, state.live === 'busy' ? undefined : Math.max(asked.get(String(row?.id)) ?? 0, state.at + limit))
    }
    return { talks, ...runtime.working() }
  }

  const UNKNOWN = { unknown: 'pending' } as const
  const measured = (): Metrics => context.services.metrics?.now() ?? { at: Date.now(), load: UNKNOWN, cpu: UNKNOWN, ram: UNKNOWN, swap: UNKNOWN, disks: UNKNOWN, net: UNKNOWN }
  /** What goes to the relay with a poll, so it can tell about this machine even when it is off. */
  const pollInfo = (): PollInfo => {
    const boot = bootId(), cloud = cloudIdentity(), work = context.services.work?.now()
    return {
      protocol: PROTOCOL, info: machineInfo(), metrics: measured(), alerts: context.services.metrics?.alerts() ?? [],
      projects: refsOf().map(({ id, path }) => ({ id, path })), pendingDevices: store.pendingHashes(),
      ...(boot ? { bootId: boot } : {}), ...(cloud ? { cloud } : {}), ...(work ? { work: forPoll(work) } : {}),
    }
  }
  /** The last answer of the relay stands until another one comes, also after a restart and on the local network. */
  function relayAnswered({ protocol, approvePairing, channels }: Partial<PollReply>) {
    const before = relayChannels?.includes('devices') ?? true
    relayChannels = Array.isArray(channels) ? channels : []
    // What this machine offers depends on it, and the next whole reading may be half a minute away.
    if (relayChannels.includes('devices') !== before) hub.publish('machine', { machine: machineInfo() })
    const approve = Number(protocol) >= 3 && approvePairing === true
    if (approve !== (store.setting('approvePairing') === '1')) store.configure('approvePairing', approve ? '1' : '')
  }

  /** The only person of a host that answers by itself, or through a relay that does not know people. */
  const localOwner = (request: Request): Principal => ({
    id: LOCAL_OWNER, name: 'Dono', role: 'admin', can: [...CAPABILITIES] as Capability[], projects: '*', folders: [], language: 'pt-BR',
    credential: digest(request.token), ...(request.ip ? { ip: request.ip } : {}),
  })
  const PENDING = 'Espere um administrador aprovar este aparelho.'

  async function handle(request: Request, authenticatedByRelay = false): Promise<Reply> {
    try {
      const { method, path } = request
      if (method === 'GET' && path === '/health') return reply({ ok: true })
      if (method === 'GET' && path === '/v1/access') return reply({ passwordLogin: false, protocol: PROTOCOL, accounts: false })
      if (method === 'POST' && path === '/v1/pair') {
        const body = object(request.body), pending = store.setting('approvePairing') === '1'
        return reply({ token: store.pair(string(body.code, 'Código', 100), string(body.name, 'Dispositivo', 100), pending), machine, ...(pending ? { pending: true } : {}) })
      }
      // On the local network a device made in the relay may still say its own token. It goes on by the name the relay uses, so the same request by the two ways is one.
      const alias = digest(machine.id + ':' + request.token)
      if (!authenticatedByRelay && !request.principal && request.token && store.isAlias(alias)) request = { ...request, token: alias }
      // A device paired here answers for itself even when the relay has not heard yet that it was removed.
      if (request.principal ? request.principal.paired && !store.authorized(request.token) : !authenticatedByRelay && !store.authorized(request.token)) {
        throw store.isPending(request.token) ? new HttpError(403, PENDING, { pending: true }) : new HttpError(401, 'Dispositivo não pareado.')
      }
      const who = request.principal ?? localOwner(request)
      if (!request.principal && method === 'GET' && path === '/v1/me') return reply(me() as unknown as Data)
      if (!request.principal && method === 'GET' && path === '/v1/machines') return reply({ items: me().machines })
      return await dispatch(request, who)
    } catch (error) {
      return errorReply(error)
    }
  }

  /** Without a relay the console finds the same answers here: one person, the owner, and this machine. */
  function me(): Me {
    const { info, metrics, alerts } = pollInfo()
    const only: Machine = { ...info, state: 'online', seenAt: Date.now(), can: [...CAPABILITIES], metrics, alerts }
    return { user: { id: LOCAL_OWNER, name: 'Dono', email: null, role: 'admin', language: 'pt-BR', groups: [], grants: [], state: 'active', secondFactor: false }, machines: [only], can: [...CAPABILITIES] }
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
  const bodyLimit = (method: string, path: string, token: string) => !store.authorized(token) ? STRANGER_LIMIT
    : method === 'POST' && /^\/v1\/uploads\/[a-f0-9-]{36}\/part$/.test(path) ? 2 * 1024 * 1024 : method === 'POST' && path === '/v1/voice' ? SPOKEN_LIMIT : undefined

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

  /** Whether the work of a conversation that stopped really ended. Null: nothing to say about it. */
  function setCheck(sessionId: string, check: Check | null) {
    if (JSON.stringify(checks.get(sessionId) ?? null) === JSON.stringify(check)) return
    if (check) checks.set(sessionId, check)
    else checks.delete(sessionId)
    const outside = external.get(sessionId)
    if (outside) publishSession(externalView(outside))
    else store.onSession(sessionId)
  }

  const timers = [
    every(timing.observe, 'Terminais da máquina', observe),
    every(60_000, 'Pastas dos projetos', checkProjects),
    // Nothing happens in a silent turn, so its line is told again as the minutes pass.
    every(Math.min(60_000, timing.silent), 'Turnos sem sinal', () => { for (const session of running.keys()) if (silentSince(session)) store.onSession(session) }),
    every(600_000, 'Repositórios', registerRepositories),
    ...(counting ? [every(counting.every, 'Contagem de uso', () => counting.scan())] : []),
    ...(config.claudeHooks ? [every(1500, 'Pedidos do terminal', syncHooks)] : []),
  ]
  for (const module of modules) module.start?.()
  teams.start()
  if (counting) later(timing.resume, () => { void counting.scan() })
  if (asksModels) void cleared.then(() => closed ? undefined : watchModels()).catch(() => {})
  retries.restore(new Set(interrupted.map(row => String(row.id))), session => { const row = store.get(session); return !row.card && store.setting('autoResume') !== 'off' && ['erro', 'interrompida'].includes(row.status) })
  for (const row of interrupted) try { store.atomic(() => { planResume(row); store.planned(row.id) }) } catch (error) { note('Retomada: ' + (error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida')) }
  // A request only stays while its conversation is going to go on.
  for (const session of [...lost.keys()]) if (!retries.of(session) && !interrupted.some(row => row.id === session)) dropLost(session)

  for (const row of between) {
    // The engine continues the sessions of its own cards, with the restrictions of each one.
    if (row.card) { endTurn(row.id, { situation: 'interrupted', by: 'restart' }); continue }
    endTurn(row.id, { situation: 'done' })
  }
  for (const session of store.unsent()) later(timing.resume, () => { void pumpIfIdle(session) })
  /** The machine was going to stop and stays on: what was held goes on. */
  context.services.work?.onCalm(() => {
    if (closed) return
    for (const row of store.waitingToSend()) if (!busy(row.id)) void (row.status === 'entre turnos' ? pump(row.id, { situation: 'done' }) : row.card ? undefined : pumpIfIdle(row.id))
  })

  /** Lets the automation run a session as if the owner had started it, in a folder it prepared. */
  const automation = {
    /** `created` runs before the agent starts, so the caller can record the session and never start it twice. */
    async start(options: { project: string; cwd: string; agent: string; title: string; card: string; text: string; model?: string; effort?: string; mode?: string; extras: TurnExtras }, created: (id: string) => void = () => {}): Promise<Data> {
      const session = store.create(options.project, options.agent, options.title.slice(0, 240), null, realpathSync(options.cwd))
      const chosen = fitted(options.agent, !options.model || options.model === 'default' ? null : options.model, options.effort ?? null)
      store.setExecutionOptions(session.id, chosen.model, chosen.effort)
      store.patch(session.id, { card: options.card, mode: options.mode ?? null, titleBy: 'user' })
      extras.set(session.id, { ...options.extras, trustedCwd: true })
      created(session.id)
      await run(store.get(session.id), options.text, 'normal')
      return store.get(session.id)
    },
    async send(sessionId: string, text: string, turn: TurnExtras) {
      extras.set(sessionId, { ...turn, trustedCwd: true })
      if (busy(sessionId)) { store.enqueue(sessionId, text, []); publishQueue(sessionId); void handOver(sessionId) }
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
    online: onlineFor,
    stopping,
    /** A new card waits while the machine is short of memory, processor or disk. */
    tight: () => governor.tight(),
    /** Whether the agent did anything about the last message ("heard"), and about any of them ("begun"). */
    progress(sessionId: string): { heard: boolean; begun: boolean } {
      const heard = lastRequest(sessionId)?.begun ?? false
      return { heard, begun: heard || store.page(sessionId, undefined, 400).some(row => row.role === 'assistant' || row.role === 'tool') }
    },
    /** Every answer of the last turn; empty while the agent has said nothing yet. */
    lastAnswer(sessionId: string) {
      const rows = store.page(sessionId, undefined, 400)
      return rows.slice(rows.findLastIndex(row => row.role === 'user') + 1).filter(row => row.role === 'assistant').map(row => row.text).join('\n\n')
    },
    pendingTitle: (sessionId: string): string | undefined => { const data = [...pending.values()].find(item => item.data.session === sessionId)?.data; return data && String(data.summary ?? data.title ?? data.questions?.[0]?.question ?? 'Pergunta') },
    queued: (sessionId: string) => store.queue(sessionId).length,
    /** A turn runs, begins or is still leaving, whatever the last news of the conversation said. */
    busy,
    /** Makes the AI go back to a request it ended before the delivery, or only says what is left of it. False when the conversation has moved on meanwhile. */
    finishDelivery(sessionId: string, request: number, text: string | null, told: string): boolean {
      const row = store.get(sessionId)
      if (closed || stopping() || busy(sessionId) || row.situation !== 'done' || store.queue(sessionId).length || governor.holdOf(sessionId) || retries.of(sessionId) || store.lastRequestOf(sessionId)?.sequence !== request) return false
      // Its fronts still work, and it is called back when they end.
      const team = teams.viewOf(sessionId)
      if (team && !team.ended) return false
      if (text === null) store.append(sessionId, 'system', told, Date.now(), { resumed: true })
      else void run(row, text, 'normal', [], { note: told }).catch(error => note('Entrega: ' + (error instanceof Error ? error.message.slice(0, 200) : String(error))))
      return true
    },
    onFinish(listener: (session: Data) => void) { finished.add(listener); return () => { finished.delete(listener) } },
    /** Called after every change of a conversation, also of the ones open in a terminal. It starts with the ones that may have changed while nobody listened. */
    onSession(listener: (change: SessionChange) => void) {
      watchers.add(listener)
      for (const row of store.list()) if (busy(row.id) || cardRefs.has(row.id) || interrupted.some(item => item.id === row.id)) store.onSession(row.id)
      return () => { watchers.delete(listener) }
    },
    setCardRef, setCheck,
    /** Who creates the card of a general conversation, when the owner asks for it. */
    onCards(maker: CardsMaker, tools?: ConversationTools) { cardsMaker = maker; conversationTools = tools; return () => { if (cardsMaker === maker) { cardsMaker = undefined; conversationTools = undefined } } },
    /** Whoever takes to the panel what a conversation asks of the domains. */
    onDomains(call: DomainsCall) { domainsOf = call; return () => { if (domainsOf === call) domainsOf = undefined } },
    /** Whoever asks the panel about the other machines. */
    onPanel(panel: Panel) { panelOf = panel; teams.kick(); return () => { if (panelOf === panel) panelOf = undefined } },
    onToCard(maker: CardMaker) { cardMaker = maker; return () => { if (cardMaker === maker) cardMaker = undefined } },
    /** A better name from the AI. It never replaces the one the owner wrote. */
    setTitle: renameByAgent,
  }

  return {
    handle, bodyLimit, projectAt, hub, mark, automation, dns, projects, resync, context, modules, pollInfo, relayAnswered, newest,
    /** Folders where the repositories of the cards are looked for, and the ones taken out of the panel. */
    roots: () => [...projects.values()].map(project => project.cwd).filter((cwd, _index, all) => !all.some(other => other !== cwd && cwd.startsWith(other === '/' ? '/' : other + sep))),
    isHidden: (cwd: string) => hidden.has(cwd),
    onProjects(listener: () => void) { projectListeners.add(listener); return () => { projectListeners.delete(listener) } },
    setRemoteWatch: (value: boolean) => { remoteWatchers = value },
    close: () => {
      closed = true
      if (asksModels) stopWatchingModels()
      retries.close()
      teams.close()
      governor.close()
      // What the AI was writing belongs to the conversation. The agents only answer after the database is closed, so it is kept here, for all of them.
      for (const session of running.keys()) { const text = drafts.get(session); if (text?.trim()) try { store.append(session, 'assistant', text, Date.now(), { interrupted: true }) } catch { /* Everything else still has to stop. */ } }
      for (const entry of [...pending.values()]) entry.finish({ cancelled: true })
      for (const timer of timers) clearInterval(timer)
      for (const timer of [touching, ...draftTimers.values(), ...keeping.values(), ...retelling.values(), ...timersOnce]) clearTimeout(timer)
      store.onSession = () => {}
      store.onMessage = () => {}
      for (const active of [...running.values(), ...starting.values()]) active.cancel.abort()
      for (const module of modules) void Promise.resolve(module.close?.()).catch(() => {})
      beside.close()
      analysis.close()
      talk.close()
      runtime.close(); dns.close(); newest.close(); counting?.close()
      if (temporary) rmSync(stateFolder, { recursive: true, force: true })
    },
  }
}
