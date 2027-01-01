import { isIP } from 'node:net'
import { HttpError, object, string, type Data } from '../common.ts'
import { SITUATIONS, type Check, type Progress, type Situation, type TestReport } from '../contract.ts'
import { changeOf } from '../../shared/forge.ts'
import type { CardSource } from '../../shared/github.ts'
import { holdsNext, waitText, type CardBefore } from '../../shared/sequence.ts'
import { savedCommand } from './command.ts'
import { clip, mask } from './text.ts'

// Pure rules: no clock, database or network. Every function receives a state and returns the next one.

export const COLUMNS = ['ideas', 'todo', 'coding', 'ready', 'review', 'delivered'] as const
export const STAGES = ['idle', 'queued', 'preparing', 'coding', 'testing', 'opening_pr', 'waiting_review', 'reviewing', 'merging',
  'waiting_publish', 'publishing', 'checking', 'done'] as const
export const PRIORITIES = ['low', 'normal', 'high'] as const
export const ACTIONS = ['start', 'pause', 'resume', 'take_over', 'retry', 'cancel', 'publish', 'archive', 'conclude', 'reopen'] as const
export const EVENT_KINDS = ['comment', 'plan', 'decision', 'blocker', 'state', 'pr', 'tests', 'review', 'merge', 'publish', 'evidence'] as const
export const AUTHORS = ['user', 'coder', 'reviewer', 'system'] as const
/** Codex depends on a sandbox of the machine, so it is only accepted where the machine said it works. */
const AGENTS = ['claude', 'antigravity', 'codex'] as const
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

export type Column = typeof COLUMNS[number]
export type Stage = typeof STAGES[number]
export type Flag = null | 'needs_you' | 'paused' | 'failed'
export type Action = typeof ACTIONS[number]
export type Agent = { agent: string; model: string | null; effort: string | null }
export type Criterion = { text: string; done: boolean }
/** Why a card is waiting. It decides what "resume" means. */
export type Hold = null | 'paused' | 'taken_over' | 'interrupted' | 'question' | 'pending' | 'limit' | 'quota' | 'sensitive' | 'secret' | 'spec_changed'
  | 'publish_uncertain' | 'unhealthy' | 'deploy' | 'other'

export type Pr = { number: number; url: string; state: 'open' | 'merged' | 'closed' }
export type Evidence = { state: string; summary: string; sha: string; [key: string]: any }
export type Tests = Partial<TestReport> & Pick<TestReport, 'state' | 'summary'> & { sha?: string }
/** What a session told last. In a card of the board it only says which kind of answer the session waits for. */
export const DOCS = ['card', 'off'] as const
/** What the engine saw about the documentation of the change: files that went along, the reason to go without, or neither. */
export type CardDocs = { state: 'updated'; files: string[] } | { state: 'waived'; reason: string } | { state: 'missing' }
export type Signal = { situation: Situation; text: string; extern?: boolean; stoppedBy?: 'user' | 'other'
  /** Only with "done". Missing when the machine is of a version that does not check. */
  check?: Check }
export type Image = { id: string; width: number; height: number; caption: string; mime: string }

export type Card = {
  id: string; number: number; version: number; title: string; spec: string; acceptance: Criterion[]
  priority: typeof PRIORITIES[number]; column: Column; stage: Stage; flag: Flag; flagReason: string | null; position: number
  projectId: string; coder: Agent | null; reviewer: Agent | null; autoReview: boolean | null; autoPublish: boolean | null
  attempt: number; sessionHost: string | null; sessionId: string | null; reviewSession: string | null
  branch: string | null; worktree: string | null; pr: Pr | null; tests: Tests | null; review: Evidence | null; deployment: Data | null; docs: CardDocs | null
  /** Null while no agent told what it spent: agy and Codex never do. */
  costUsd: number | null
  url: string | null; createdAt: number; updatedAt: number; archivedAt: number | null
  /** Text the agents are working from; editing the card does not touch it. */
  snapshot: Data | null; contentVersion: number; runVersion: number
  hold: Hold; holdKey: string | null; approvals: string[]
  /** Grows on every new start or retry, so comments and limits of a new round are not confused with the old ones. */
  round: number; cycle: number; publishRequested: boolean
  /** A person asked for it to begin now, so it does not wait for the usage limit to end. */
  released: boolean
  /** Somebody put it in A fazer: it begins by itself when its turn comes. False in the ones that were already there when this was born. */
  queued: boolean
  /** The card that comes before this one in the sequence, as it was asked for. What counts now is "Before". */
  afterId: string | null
  fence: number; leaseUntil: number | null
  /** "session" cards follow a conversation the owner started; the engine never touches them. */
  /** The issue, pull request or draft of GitHub this card was made from. */
  source: CardSource | null
  origin: 'board' | 'session'; titleBy: 'auto' | 'ai' | 'user'; environment: 'main' | 'dev'
  /** Task list of the agent, highest percentage of this round and what the agent is doing. */
  tasks: Progress | null; percent: number | null; doing: string | null
  signal: Signal | null; retryAt: number | null; archivedBy: 'user' | 'auto' | null
  /** As last published; "situationOf" is the truth. */
  situation: Situation | null; situationText: string | null; situationAt: number | null
}

/** The card that this one waits for, or waited: the nearest one before it that was not put away without being concluded. */
export type Before = CardBefore

export type Project = {
  id: string; host: string; path: string; name: string; repo: string | null; available: boolean; enabled: boolean; pausedReason: string | null
  targetBranch: string; testCommand: string | null; deployCommand: string | null; url: string | null
  detectedUrl: string | null; detectedTest: string | null
  autoStart: boolean; autoReview: boolean; autoPublish: boolean; coder: Agent; reviewer: Agent
  maxAttempts: number; maxMinutes: number; budgetUsd: number | null; failedCards: string[]
  devEnabled: boolean; devBranch: string; devDeployCommand: string | null; devUrl: string | null
  agents: Record<string, { coder: boolean; reviewer: boolean; reason: string | null }>
  /** Whether each card brings the documentation of what it changed. */
  docs: typeof DOCS[number]
}

export type Entry = {
  key?: string; author: typeof AUTHORS[number]; kind: typeof EVENT_KINDS[number]; text: string; url?: string | null; important?: boolean; images?: Image[]
}
export type Change = { card: Card; events: Entry[]; command?: 'pause' | 'cancel' | 'take_over'; /** With "pause": the person accepted that the publication stays halfway. */ halfway?: boolean }

export class Conflict extends HttpError {
  extra: Data
  constructor(message: string, extra: Data = {}) {
    super(409, message)
    this.extra = extra
  }
}

const one = <T extends string>(value: unknown, options: readonly T[], label: string): T => {
  if (typeof value !== 'string' || !options.includes(value as T)) throw new HttpError(400, label + ' inválido.')
  return value as T
}
const bool = (value: unknown, label: string) => {
  if (typeof value !== 'boolean') throw new HttpError(400, label + ' inválido.')
  return value
}

export function agentOf(value: unknown, label: string): Agent {
  const data = object(value)
  const model = data.model ?? null
  if (model !== null && (typeof model !== 'string' || !/^[a-z0-9][a-z0-9._:/ -]{0,79}$/i.test(model))) throw new HttpError(400, label + ': modelo inválido.')
  return {
    agent: one(data.agent, AGENTS, label), model,
    effort: data.effort === undefined || data.effort === null ? null : one(data.effort, EFFORTS, label + ': esforço'),
  }
}

/** Refuses an agent that this machine cannot run in that role, with the reason the machine gave. */
export function ensureAgent(project: Project, agent: Agent | null | undefined, role: 'coder' | 'reviewer') {
  if (agent?.agent !== 'codex' || project.agents.codex?.[role]) return
  throw new Conflict('O Codex não pode ' + (role === 'coder' ? 'programar' : 'revisar') + ' cards nesta máquina: ' + (project.agents.codex?.reason || 'a máquina ainda não confirmou que ele funciona.'))
}

/** Conservative subset of git check-ref-format; a leading dash would be read as an option. */
export function branchName(value: unknown, label = 'Branch'): string {
  const name = string(value, label, 120)
  if (!/^[a-z0-9][a-z0-9._/-]*$/i.test(name) || /\.\.|\/\/|\/\.|\.lock(\/|$)|[./]$/.test(name) || name === 'HEAD') throw new HttpError(400, label + ' inválida.')
  return name
}

export function webUrl(value: unknown, label = 'Endereço'): string {
  let url: URL
  try { url = new URL(string(value, label, 2048)) } catch { throw new HttpError(400, label + ' inválido.') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new HttpError(400, label + ' inválido.')
  return url.href
}

/** An address reported by an agent may only point to the public internet. */
export function publicWebUrl(value: unknown, label = 'Endereço'): string {
  const url = new URL(webUrl(value, label))
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) || !host.includes('.') || /\.(local|localhost|internal|lan|home|arpa)$/i.test(host)) throw new HttpError(400, label + ' precisa ser público.')
  return url.href
}

export function criteria(value: unknown): Criterion[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 50) throw new HttpError(400, 'Critérios de aceite inválidos.')
  return value.map(item => typeof item === 'string'
    ? { text: string(item, 'Critério', 500), done: false }
    : { text: string(object(item).text, 'Critério', 500), done: object(item).done === true })
}

export type CardInput = Partial<Pick<Card, 'title' | 'spec' | 'acceptance' | 'priority' | 'coder' | 'reviewer' | 'autoReview' | 'autoPublish' | 'projectId' | 'afterId'>>

const TITLE_MAX = 200
export function cardInput(data: Data): CardInput {
  const out: CardInput = {}
  if (data.title !== undefined) {
    if (typeof data.title === 'string' && data.title.length > TITLE_MAX) throw new HttpError(400, `O título tem ${data.title.length} caracteres e o limite é ${TITLE_MAX}. Encurte o título e ponha o resto na descrição.`)
    out.title = string(data.title, 'Título', TITLE_MAX).trim()
  }
  if (data.spec !== undefined) {
    if (typeof data.spec !== 'string' || data.spec.length > 40_000) throw new HttpError(400, 'Descrição inválida.')
    out.spec = data.spec
  }
  if (data.acceptance !== undefined) out.acceptance = criteria(data.acceptance)
  if (data.priority !== undefined) out.priority = one(data.priority, PRIORITIES, 'Prioridade')
  if (data.coder !== undefined) out.coder = data.coder === null ? null : agentOf(data.coder, 'Programador')
  if (data.reviewer !== undefined) out.reviewer = data.reviewer === null ? null : agentOf(data.reviewer, 'Revisor')
  if (data.automation !== undefined) {
    const automation = data.automation === null ? { review: null, publish: null } : object(data.automation)
    if (automation.review !== undefined) out.autoReview = automation.review === null ? null : bool(automation.review, 'Review automática')
    if (automation.publish !== undefined) out.autoPublish = automation.publish === null ? null : bool(automation.publish, 'Publicação automática')
  }
  if (data.project !== undefined) {
    const project = typeof data.project === 'string' ? data.project : object(data.project).id
    out.projectId = uuid(project, 'Projeto')
  }
  if (data.after !== undefined) out.afterId = data.after === null ? null : uuid(data.after, 'Card anterior')
  return out
}

export function uuid(value: unknown, label = 'ID'): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) throw new HttpError(400, label + ' inválido.')
  return value.toLowerCase()
}

export function projectInput(data: Data): Partial<Project> {
  const out: Partial<Project> = {}
  const nullable = <K extends 'testCommand' | 'deployCommand' | 'url' | 'budgetUsd'>(key: K, parse: (value: unknown) => Project[K]) => {
    if (data[key] !== undefined) out[key] = (data[key] === null || data[key] === '' ? null : parse(data[key])) as Project[K]
  }
  const command = (label: string) => (value: unknown) => savedCommand(value, label)
  for (const key of ['enabled', 'autoStart', 'autoReview', 'autoPublish'] as const) if (data[key] !== undefined) out[key] = bool(data[key], key)
  if (data.docs !== undefined) out.docs = one(data.docs, DOCS, 'Documentação')
  if (data.targetBranch !== undefined) out.targetBranch = branchName(data.targetBranch, 'Branch de destino')
  nullable('testCommand', command('Comando de teste'))
  nullable('deployCommand', command('Comando de publicação'))
  nullable('url', value => webUrl(value))
  if (data.coder !== undefined) out.coder = agentOf(data.coder, 'Programador')
  if (data.reviewer !== undefined) out.reviewer = agentOf(data.reviewer, 'Revisor')
  const integer = (value: unknown, label: string, max: number) => {
    if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > max) throw new HttpError(400, label + ' inválido.')
    return value as number
  }
  if (data.maxAttempts !== undefined) out.maxAttempts = integer(data.maxAttempts, 'Limite de tentativas', 10)
  if (data.maxMinutes !== undefined) out.maxMinutes = integer(data.maxMinutes, 'Limite de minutos', 1440)
  nullable('budgetUsd', value => {
    if (typeof value !== 'number' || !(value > 0 && value <= 10_000)) throw new HttpError(400, 'Limite de custo inválido.')
    return value
  })
  if (data.dev !== undefined) {
    const dev = object(data.dev)
    const empty = (value: unknown) => value === null || value === ''
    if (dev.enabled !== undefined) out.devEnabled = bool(dev.enabled, 'Ambiente de dev')
    if (dev.branch !== undefined) out.devBranch = branchName(dev.branch, 'Branch de dev')
    if (dev.deployCommand !== undefined) out.devDeployCommand = empty(dev.deployCommand) ? null : command('Comando de publicação em dev')(dev.deployCommand)
    if (dev.url !== undefined) out.devUrl = empty(dev.url) ? null : webUrl(dev.url, 'Endereço de dev')
  }
  if (out.enabled) { out.pausedReason = null; out.failedCards = [] }
  return out
}

/** A half-filled dev environment could publish unfinished work over production, so it is all or nothing. */
export function checkDev(project: Project) {
  if (!project.devEnabled) return
  if (!project.devDeployCommand || !project.devUrl) throw new HttpError(400, 'Para ligar o ambiente de dev, informe branch, comando de publicação e endereço.')
  if (project.devBranch === project.targetBranch) throw new HttpError(400, 'A branch de dev precisa ser diferente da branch de produção.')
  const address = (value: string | null) => { try { return value && new URL(value).host } catch { return null } }
  if ([project.url, project.detectedUrl].some(url => url && address(url) === address(project.devUrl))) throw new HttpError(400, 'O endereço de dev precisa ser diferente do de produção.')
  if (project.devDeployCommand === project.deployCommand) throw new HttpError(400, 'O comando de publicação em dev precisa ser diferente do de produção.')
}

/** The project as this card sees it: branch, publishing and address of the environment where the card was born. */
export function inEnvironment(card: Card, project: Project): Project {
  if (card.environment !== 'dev') return project
  return { ...project, targetBranch: project.devBranch, deployCommand: project.devDeployCommand, url: project.devUrl, detectedUrl: null }
}

const copy = (card: Card): Card => ({ ...card, approvals: [...card.approvals] })
export const live = (card: Card, now: number) => card.leaseUntil !== null && card.leaseUntil > now
/** Whether a card in A fazer may begin without anybody else saying so. The switch of the project only makes a difference for the ones that were there before moving meant releasing. */
const allowed = (card: Card, project: Project) => card.released || card.queued || project.autoStart
/** PR or MR, as the one who keeps the repository of this card calls it. */
const kindOf = (card: Card) => card.pr ? changeOf(card.pr).kind : 'PR'
export const merged = (card: Card) => card.pr?.state === 'merged'
export const autoReview = (card: Card, project: Project) => card.autoReview ?? project.autoReview
export const autoPublish = (card: Card, project: Project) => card.autoPublish ?? project.autoPublish

/** The user's order wins over the engine at once: the old fence stops being accepted before the machine even hears about it. */
function halt(card: Card) {
  card.fence++
  card.leaseUntil = null
}
function unflag(card: Card) {
  card.flag = null
  card.flagReason = null
  card.hold = null
  card.holdKey = null
  card.retryAt = null
  if (card.origin === 'board') card.signal = null
}
function clearWork(card: Card) {
  card.tests = null
  card.review = null
  card.docs = null
  card.attempt = 0
  card.publishRequested = false
  restart(card)
}
/** The work starts over: this is the only way the progress goes back. */
function restart(card: Card) {
  card.percent = null
  card.tasks = null
  card.doing = null
  card.acceptance = card.acceptance.map(item => ({ ...item, done: false }))
}

// ---- Progress

const STAGE_PERCENT: Partial<Record<Stage, number>> = {
  preparing: 3, coding: 5, testing: 60, opening_pr: 70, waiting_review: 73, reviewing: 80, merging: 88, waiting_publish: 94, publishing: 96, checking: 98,
}

/** Share of the coding that is done, from 0 to 1: the agent's own tasks weigh 0.7 and the acceptance criteria 0.3. */
function share(card: Card): number {
  const tasks = card.tasks?.total ? (card.tasks.percent ?? 0) / 100 : null
  const criteria = card.acceptance.length ? card.acceptance.filter(item => item.done).length / card.acceptance.length : null
  if (tasks === null) return criteria ?? 0
  return criteria === null ? tasks : tasks * 0.7 + criteria * 0.3
}

/** Where the facts put the card now. "settle" keeps the highest value of the round. */
function measured(card: Card): number | null {
  if (card.column === 'delivered') return 100
  if (card.origin === 'session') return card.column === 'ready' ? 95 : card.tasks?.total ? Math.min(90, card.tasks.percent ?? 0) : null
  if (card.column === 'ideas' || card.column === 'todo') return 0
  if (card.stage === 'coding') return 5 + Math.round(50 * share(card))
  if (card.stage === 'reviewing' && card.review?.state === 'approved' && card.review.sha === card.tests?.sha) return 88
  return STAGE_PERCENT[card.stage] ?? 0
}

/** Last touch of every change: the progress never goes back in a round, and nothing keeps "running" without somebody running it. */
export function settle(card: Card): Card {
  const next = { ...card }
  if (next.origin === 'board' && next.leaseUntil === null) {
    next.doing = null
    if (next.tests?.state === 'running') next.tests = null
  }
  const now = measured(next)
  if (now !== null) next.percent = Math.max(next.percent ?? 0, now)
  return next
}

// ---- What is going on, in the vocabulary of shared/situations.json

/** Facts that are not in the card: the clock, the general stop and whether the machine still calls. */
export type Context = { now: number; paused: boolean; reason: string | null; seen: (host: string) => boolean }

const DOING: Partial<Record<Stage, string>> = {
  preparing: 'Preparando a pasta', coding: 'Em andamento', testing: 'Rodando os testes', opening_pr: 'Abrindo o PR', reviewing: 'Revisando a mudança', merging: 'Fazendo o merge',
  publishing: 'Publicando', checking: 'Conferindo o endereço',
}
const line = (value: string) => clip(value.replace(/\s+/g, ' ').trim(), 140)

/** Short text of the work in progress, or null when nothing is running. */
function doing(card: Card): string | null {
  return ['coding', 'reviewing'].includes(card.stage) && card.doing ? card.doing : DOING[card.stage] ?? null
}

export function situationOf(card: Card, project: Project, context: Context, before: Before | null = null): { situation: Situation; text: string } {
  const is = (situation: Situation, text?: string | null) => ({ situation, text: line(text || SITUATIONS[situation].label) })
  // The board does not know why it is silent, nor its name: the console says whether it was stopped, and which one it is.
  const away = 'A máquina não responde agora.'
  if (card.column === 'delivered') return is('delivered', card.deployment?.healthy ? 'No ar e respondendo.' : null)
  if (card.origin === 'session') {
    if (card.column === 'ready') return is('done', card.signal?.text)
    const check = card.signal?.situation === 'done' ? card.signal.check : undefined
    if (!context.seen(card.sessionHost!) && (check?.state === 'checking' || ['working', 'question', 'permission'].includes(card.signal?.situation ?? 'working'))) return is('offline', away)
    if (check) return check.state === 'checking' ? is('working', 'Conferindo se terminou mesmo') : is('blocked', check.items.join(' '))
    return is(card.signal?.situation ?? 'working', card.signal?.text)
  }
  if (card.flag === 'failed') return is('error', card.flagReason)
  if (card.flag === 'paused') return is(card.hold === 'interrupted' ? 'interrupted' : 'paused', card.flagReason)
  // A machine that stopped calling is off, even before its reservation ends.
  const lost = card.leaseUntil !== null && (card.leaseUntil <= context.now || !context.seen(project.host))
  if (card.flag && lost) return is('offline', away)
  if (card.flag) {
    if (card.hold === 'question') return is('question', card.flagReason)
    return is(card.hold === 'pending' ? card.signal?.situation ?? 'permission' : 'blocked', card.flagReason)
  }
  if (card.column === 'ideas') return is('idle', 'Ainda é uma ideia.')
  const stopped = context.paused ? 'Parada geral' + (context.reason ? ': ' + context.reason : '.') : !project.enabled ? project.pausedReason ?? 'A automação deste projeto está desligada.' : null
  const queued = (text: string) => stopped ? is('paused', stopped) : is('queued', context.seen(project.host) ? text : 'Na fila. ' + away)
  if (card.column === 'todo') {
    if (!allowed(card, project)) return is('idle', 'Espera você liberar.')
    // Which card it waits for says more than the state of the machine, which the other card already tells.
    return holdsNext(before) && !stopped ? is('queued', waitText(before!).replace('{{number}}', String(before!.number))) : queued('Na fila para programar.')
  }
  if (card.stage === 'waiting_review') return autoReview(card, project) || card.column === 'review' ? queued('Na fila para a review.') : is('review', 'Pronto para sua review.')
  if (card.stage === 'waiting_publish') return card.publishRequested || autoPublish(card, project) ? queued('Na fila para publicar.') : is('publish', 'Mesclado. Falta publicar.')
  if (live(card, context.now) && !lost) return is('working', doing(card))
  if (lost || (!stopped && !context.seen(project.host))) return is('offline', away)
  return queued('Esperando vaga para continuar.')
}

const LABEL: Partial<Record<Stage, string>> = { ...DOING, waiting_review: 'Esperando review', waiting_publish: 'Esperando publicação', done: 'Concluído' }

/** What the agent is fixing, with the attempt when the failure was its own. */
function correcting(card: Card, project: Project): string | undefined {
  if (card.origin !== 'board' || card.stage !== 'coding') return
  const what = card.tests?.state === 'failed' ? 'os testes' : card.review?.state === 'rejected' ? 'o que a review apontou' : card.attempt > 1 ? 'a mudança' : undefined
  return what && 'Corrigindo ' + what + (card.attempt > 1 ? ', tentativa ' + card.attempt + ' de ' + project.maxAttempts : '')
}

const CHECKED: Record<Check['state'], string> = { checking: 'Conferindo se terminou mesmo', complete: 'Falta você concluir', pending: 'Falta terminar', unsure: 'Confira antes de concluir' }

function progressView(card: Card, project: Project): Progress {
  const criteria = { done: card.acceptance.filter(item => item.done).length, total: card.acceptance.length }
  const { done, total } = card.tasks?.total ? card.tasks : criteria
  const label = card.column === 'delivered' ? 'Concluído' : correcting(card, project)
    ?? (card.origin === 'session' && (card.column === 'ready' || card.signal?.situation === 'done') ? CHECKED[card.signal?.check?.state ?? 'unsure'] : (card.stage === 'coding' && card.tasks?.label)
      // Without a task list there is no percentage to show, and the label says so.
      || (card.origin === 'session' ? 'Em andamento' : LABEL[card.stage]) || '')
  return { percent: card.percent, done, total, label }
}

export function edit(before: Card, input: CardInput): Change {
  const card = copy(before)
  if (before.origin === 'session' && (['coder', 'reviewer', 'autoReview', 'autoPublish', 'projectId', 'afterId'] as const).some(key => input[key] !== undefined)) throw new Conflict(FOLLOWS)
  const changed = (['title', 'spec'] as const).some(key => input[key] !== undefined && input[key] !== before[key])
    || (input.acceptance !== undefined && JSON.stringify(input.acceptance.map(item => item.text)) !== JSON.stringify(before.acceptance.map(item => item.text)))
  if (input.projectId && input.projectId !== before.projectId && (!['ideas', 'todo'].includes(before.column) || before.branch)) {
    throw new Conflict('O projeto só pode mudar antes de a IA começar o card.')
  }
  Object.assign(card, input)
  // A title written by a person is never replaced by the one the agent suggests.
  if (input.title !== undefined && input.title !== before.title) card.titleBy = 'user'
  card.version++
  if (changed) card.contentVersion++
  const running = changed && ['coding', 'ready', 'review'].includes(card.column) && !merged(card)
  return {
    card,
    events: running ? [{ author: 'user', kind: 'decision', important: true,
      text: 'Card editado durante a execução. A IA continua com a versão anterior e o merge vai esperar sua decisão: “Tentar de novo” aplica o texto novo; “Retomar” aceita o que foi feito.' }] : [],
  }
}

/**
 * Puts a card after another one, or takes it out of the sequence. "chain" is everything that comes before the other one, put away or not:
 * a card put away may come back, and then the circle would close. A card of a conversation may come before, since it ends, but never after: nobody starts it.
 */
export function order(before: Card, target: Card | null, chain: Pick<Card, 'id'>[] = []): Entry[] {
  if (before.origin === 'session') throw new Conflict(FOLLOWS)
  if (before.afterId === (target?.id ?? null)) return []
  if (!['ideas', 'todo'].includes(before.column)) throw new Conflict('A ordem só muda antes de a IA começar o card.')
  if (!target) return [{ author: 'user', kind: 'state', text: 'Saiu da sequência.' }]
  if (target.id === before.id) throw new Conflict('Um card não pode vir depois dele mesmo.')
  if (target.archivedAt) throw new Conflict('O card #' + target.number + ' está arquivado.')
  if (chain.some(card => card.id === before.id)) throw new Conflict('O card #' + target.number + ' já vem depois deste. A sequência daria a volta e nenhum dos dois começaria.')
  return [{ author: 'user', kind: 'state', text: 'Vem depois do card #' + target.number + '.' }]
}

const FOLLOWS = 'Este card acompanha uma conversa. Use Concluir, Reabrir ou Arquivar, ou escreva para a conversa.'

export function move(before: Card, column: unknown, now: number): Change {
  const to = one(column, COLUMNS, 'Coluna')
  if (before.origin === 'session' && to !== before.column) throw new Conflict(FOLLOWS)
  const from = before.column
  const card = copy(before)
  if (from === to) return { card, events: [] }
  const state = (text: string): Entry => ({ author: 'user', kind: 'state', text })
  card.version++
  card.column = to
  if (['coding', 'ready', 'delivered'].includes(to)) throw new Conflict('Só o motor coloca cards nesta coluna.')
  if (to === 'ideas') {
    if (live(before, now) || (from === 'coding' && !before.flag)) throw new Conflict('Pause o card antes de devolvê-lo para Ideias.')
    halt(card)
    if (from === 'delivered' || merged(before)) {
      // What was merged stays merged: a new pass needs its own branch and PR.
      card.cycle++
      card.branch = null; card.worktree = null; card.pr = null; card.deployment = null
      card.sessionHost = null; card.sessionId = null; card.reviewSession = null
      clearWork(card)
    }
    unflag(card)
    card.stage = 'idle'
    card.released = card.queued = false
    return { card, events: [state('Card devolvido para Ideias.')] }
  }
  if (to === 'todo' && from === 'ideas') {
    card.stage = 'idle'
    card.queued = true
    return { card, events: [state('Card movido para A fazer.')] }
  }
  if (to === 'todo' && (from === 'ready' || from === 'review')) {
    if (merged(before)) throw new Conflict('O ' + kindOf(before) + ' deste card já foi mesclado. Crie outro card para continuar.')
    if (before.stage === 'merging' && live(before, now)) throw new Conflict('O merge está em andamento. Pause o card antes.')
    halt(card)
    unflag(card)
    clearWork(card)
    card.stage = 'idle'
    card.released = true
    return { card, command: 'cancel', events: [state('Card devolvido para refazer.')] }
  }
  if (to === 'review' && from === 'ready') {
    if (before.flag) throw new Conflict('Resolva a pendência do card antes de mandar para Review.')
    card.stage = 'waiting_review'
    return { card, events: [{ ...state('Review e merge autorizados.'), kind: 'decision' }] }
  }
  throw new Conflict('Movimento não permitido.')
}

/** Text and people as they are now; from here on edits do not reach the agents. */
function snapshot(card: Card, project: Project) {
  card.snapshot = { title: card.title, spec: card.spec, acceptance: card.acceptance.map(item => item.text),
    coder: card.coder ?? project.coder, reviewer: card.reviewer ?? project.reviewer,
    // Who works on it has to know that these are the words of somebody outside.
    ...(card.source ? { source: { kind: card.source.kind, url: card.source.url, author: card.source.author } } : {}) }
  card.runVersion = card.contentVersion
}

/** Why the end of a conversation is not proven, or undefined when it is. One that was interrupted or failed already says so, and does not look finished. */
function unproven(card: Card): string | undefined {
  const { situation, check } = card.signal ?? {}
  if (situation !== 'done') return
  if (!check) return 'Esta máquina não conferiu se a IA terminou tudo.'
  if (check.state === 'checking') return 'O OTG ainda confere se a IA terminou tudo.'
  if (check.state === 'pending') return 'Ainda falta: ' + check.items.join(' ')
  if (check.state === 'unsure') return 'Não dá para garantir que terminou: ' + check.items.join(' ')
}

/** Where the card of a conversation stays when its turn ended: a proven end concludes it, unless the person took it back ("held"). "ready" is for the end that nobody can check. */
function rest(card: Card, signal: Signal | null, held = false) {
  const check = signal?.situation === 'done' ? signal.check : undefined
  if (check?.state === 'complete' && !held) return void Object.assign(card, { column: 'delivered', stage: 'done', flag: null, flagReason: null, hold: null })
  if (!check || check.state === 'complete') return void Object.assign(card, { column: 'ready', stage: 'waiting_review', flag: null, flagReason: null, hold: null })
  Object.assign(card, { column: 'coding', stage: 'coding' }, check.state === 'checking' ? { flag: null, flagReason: null, hold: null } : { flag: 'needs_you', flagReason: check.items.join(' '), hold: 'other' })
}

export function act(before: Card, value: unknown, project: Project, now: number, force = false): Change {
  let action = one(value, ACTIONS, 'Ação')
  const card = copy(before)
  const done = (text: string, command?: Change['command'], important = false): Change => {
    card.version++
    return { card, command, events: [{ author: 'user', kind: 'state', text, important }] }
  }
  const same: Change = { card: before, events: [] }
  const working = ['coding', 'ready', 'review'].includes(card.column)
  if (action === 'archive') {
    if (live(card, now)) throw new Conflict('Pause ou cancele o card antes de arquivar.')
    if (card.origin === 'board') halt(card)
    card.archivedAt = now
    card.archivedBy = 'user'
    return done('Card arquivado.')
  }
  if (action === 'conclude' || action === 'reopen') {
    if (card.origin !== 'session') throw new Conflict('Só cards de conversa são concluídos ou reabertos à mão.')
    if (action === 'conclude') {
      if (card.column === 'delivered') return same
      // The machine may be gone in the middle of the work, and then nobody will ever tell how it ended: who confirms is believed.
      if (!force && card.column === 'coding' && card.signal?.situation === 'working') throw new Conflict('A última notícia desta conversa é que a IA estava trabalhando. Espere terminar, ou confirme para concluir mesmo assim.', { force: true })
      const asked = card.signal?.situation
      if (!force && (asked === 'question' || asked === 'permission')) {
        throw new Conflict('A conversa ainda espera ' + (asked === 'question' ? 'a resposta de uma pergunta' : 'uma permissão') + '. Responda antes, ou confirme para concluir mesmo assim.', { force: true })
      }
      const open = unproven(card)
      if (!force && open) throw new Conflict(open + ' Olhe a conversa, ou confirme para concluir mesmo assim.', { force: true })
      unflag(card)
      card.column = 'delivered'
      card.stage = 'done'
      return done(open ? 'Concluído por você, sem a confirmação de que tudo terminou.' : 'Concluído por você.')
    }
    if (card.column !== 'delivered') return same
    card.percent = null
    rest(card, card.signal, true)
    return done('Card reaberto.')
  }
  if (card.origin === 'session') throw new Conflict(FOLLOWS)
  if (card.column === 'todo' && ['start', 'resume', 'retry'].includes(action)) {
    if (!project.enabled) throw new Conflict('Ative o projeto antes de liberar o card.')
    if (card.released && !card.flag) return same
    unflag(card)
    card.released = true
    return done('Card liberado para a IA.')
  }
  if (action === 'start') throw new Conflict('Só cards em A fazer podem ser iniciados.')
  if (action === 'pause') {
    if (!working && card.column !== 'todo') throw new Conflict('Não há execução para pausar.')
    if (card.flag === 'paused') return same
    if (card.flag === 'failed') throw new Conflict('O card já está parado por falha.')
    if (card.stage === 'publishing') {
      if (!force) throw new Conflict('A publicação está rodando e termina sozinha. Pausar agora a encerra no meio, e o que está no ar pode ficar pela metade.', { force: true })
      halt(card)
      Object.assign(card, { flag: 'paused', flagReason: 'Você parou a publicação no meio. O que está no ar pode ter ficado pela metade. Retomar publica de novo.', hold: 'paused', holdKey: null })
      if (card.deployment) card.deployment = { ...card.deployment, state: 'failed' }
      return { ...done('Publicação parada por você, no meio.', 'pause', true), halfway: true }
    }
    halt(card)
    Object.assign(card, { flag: 'paused', flagReason: 'Pausado por você.', hold: 'paused', holdKey: null })
    return done('Card pausado.', 'pause')
  }
  if (action === 'take_over') {
    if (!working || merged(card)) throw new Conflict('Não há trabalho em andamento para assumir.')
    if (!card.sessionId && !card.worktree) throw new Conflict('A IA ainda não criou a sessão deste card.')
    halt(card)
    Object.assign(card, { flag: 'paused', flagReason: 'Assumido por você.', hold: 'taken_over', holdKey: null })
    return done('Você assumiu o card. Sessão, branch e pasta foram mantidas.' + (card.worktree ? ' Pasta: ' + card.worktree : ''), 'take_over', true)
  }
  if (action === 'cancel') {
    if (merged(card) || card.column === 'delivered') throw new Conflict('O ' + kindOf(card) + ' deste card já foi mesclado.')
    if (card.column === 'ideas') return same
    halt(card)
    unflag(card)
    clearWork(card)
    card.column = 'ideas'
    card.stage = 'idle'
    card.released = card.queued = false
    return done('Execução cancelada. Branch, pasta e PR foram mantidos.', 'cancel', true)
  }
  if (action === 'publish') {
    if (card.column !== 'review' || card.stage !== 'waiting_publish') throw new Conflict('O card não está esperando publicação.')
    if (card.publishRequested && !card.flag) return same
    unflag(card)
    card.publishRequested = true
    return done('Publicação autorizada.')
  }
  if (!working) throw new Conflict('Não há execução para retomar.')
  if (action === 'resume' && card.flag === 'failed') action = 'retry'
  if (action === 'resume' && !card.flag) return same
  if (live(card, now)) throw new Conflict(card.hold === 'pending' ? 'Responda à pendência na sessão do card.' : 'O card já está em execução.')
  if (action === 'resume') {
    // Resuming a question about specific content approves that content only, never what comes after it.
    if (card.holdKey && !card.approvals.includes(card.holdKey)) card.approvals = [...card.approvals.slice(-19), card.holdKey]
    if (card.hold === 'spec_changed') card.runVersion = card.contentVersion
    if (card.hold === 'limit') card.round++
    unflag(card)
    return done(before.holdKey ? clip('Aprovado por você: ' + before.flagReason, 1000) : 'Card retomado.', undefined, Boolean(before.holdKey))
  }
  const changed = card.runVersion !== card.contentVersion
  unflag(card)
  card.round++
  card.attempt = 0
  card.percent = null
  if (!merged(card)) {
    snapshot(card, project)
    card.review = null
    if (card.column === 'coding' || changed || before.flag === 'failed') rework(card)
    else card.stage = 'waiting_review'
  } else if (card.stage === 'checking') card.stage = 'publishing'
  return done('Nova tentativa pedida.')
}

/** Back to the coder, in the same branch and folder. */
function rework(card: Card) {
  card.column = 'coding'
  card.stage = 'preparing'
  card.tests = null
  card.review = null
  card.docs = null
  restart(card)
}

export type Delivered = 'now' | 'next_round' | 'reopened'

/** Where a message to the agent goes. It is either delivered or refused with the reason; never accepted and lost. */
export function message(before: Card, project: Project, context: Context): { card: Card; delivered: Delivered } {
  const card = copy(before)
  const keep = (delivered: Delivered) => ({ card, delivered })
  if (card.origin === 'session') {
    if (card.signal?.extern) throw new Conflict('Esta conversa é do terminal da máquina. Abra a conversa para continuar por aqui.')
    // While the conversation waits for an answer to its own request, the message stays in its queue.
    const waits = card.signal !== null && ['question', 'permission'].includes(card.signal.situation)
    return keep(!context.seen(card.sessionHost!) || waits ? 'next_round' : card.column === 'delivered' ? 'reopened' : 'now')
  }
  if (card.column === 'delivered' || merged(card)) throw new Conflict('O ' + kindOf(card) + ' deste card já foi mesclado. Crie outro card com o pedido.')
  if (['ideas', 'todo'].includes(card.column)) return keep('next_round')
  // Pausing and spending more are decisions of their own: a message does not take them.
  if (card.flag === 'paused' && card.hold !== 'interrupted') return keep('next_round')
  if (card.hold === 'limit' || card.hold === 'quota') return keep('next_round')
  const running = live(card, context.now)
  if (card.flag !== 'failed' && ['preparing', 'coding'].includes(card.stage)) {
    // Answering is what the session was waiting for. An open request is answered in the session itself.
    const waits = card.hold === 'pending' && running
    if (card.flag && !waits) { unflag(card); card.version++ }
    return keep(!waits && !context.paused && project.enabled && context.seen(project.host) ? 'now' : 'next_round')
  }
  if (card.stage === 'merging' && running) throw new Conflict('O merge está em andamento. Pause o card antes.')
  halt(card)
  unflag(card)
  card.version++
  card.round++
  card.attempt = 0
  card.publishRequested = false
  snapshot(card, project)
  rework(card)
  return keep('reopened')
}

/** What a machine may reserve now. The SQL that lists candidates mirrors this rule, and each one is checked again here. */
export function claimable(card: Card, project: Project, now: number, held = false, before: Before | null = null): boolean {
  if (card.origin !== 'board' || card.archivedAt || !project.enabled || !project.available || (live(card, now) && !held)) return false
  if (card.column === 'todo' && holdsNext(before)) return false
  // A request dies with the run that made it, and a usage limit ends by itself; everything else waits for a person.
  if (card.flag) return card.hold === 'pending' || (card.hold === 'quota' && card.retryAt !== null && card.retryAt <= now)
  if (card.column === 'todo') return allowed(card, project)
  if (card.column === 'coding') return true
  if (card.column === 'ready') return autoReview(card, project)
  if (card.column === 'review') return card.stage !== 'waiting_publish' || card.publishRequested || autoPublish(card, project)
  return false
}

/** An agent of a machine that reached its usage limit, until when, as told by the card that found it out. */
export type Limit = { agent: string; model: string | null; at: number }

/**
 * Until when a card that would begin by itself waits, because the agent it needs is at its limit in that machine. Without this the whole
 * queue would begin only to stop, one card after the other. What a person released goes on: they may know better.
 */
export function limited(card: Card, project: Project, limits: Limit[]): number | null {
  if (!['todo', 'ready'].includes(card.column) || card.flag || card.released) return null
  const who = card.column === 'todo' ? card.coder ?? project.coder : (card.snapshot?.reviewer as Agent | undefined) ?? card.reviewer ?? project.reviewer
  return limits.find(limit => limit.agent === who.agent && limit.model === who.model)?.at ?? null
}

export function claim(before: Card, project: Project, leaseUntil: number): Change {
  if (before.origin !== 'board') throw new Conflict(FOLLOWS)
  const card = copy(before)
  const events: Entry[] = []
  card.fence++
  card.leaseUntil = leaseUntil
  if (card.flag) { unflag(card); card.version++ }
  if (card.column === 'todo') {
    card.version++
    card.column = 'coding'
    card.stage = 'preparing'
    card.released = card.queued = false
    card.round++
    clearWork(card)
    // Marks made by the owner before the first start are kept.
    if (card.round === 1) card.acceptance = before.acceptance
    // Work that already has a branch stays in the environment where it was born.
    if (!card.branch) card.environment = project.devEnabled ? 'dev' : 'main'
    snapshot(card, project)
    events.push({ key: 'r' + card.round + ':start', author: 'system', kind: 'state', text: 'Programação iniciada em ' + project.host + '.' })
  } else if (card.column === 'ready' || (card.column === 'review' && card.stage === 'waiting_review')) {
    if (card.column === 'ready') card.version++
    card.column = 'review'
    card.stage = 'reviewing'
    events.push({ key: 'r' + card.round + ':a' + card.attempt + ':review', author: 'system', kind: 'state', text: 'Review iniciada.' })
  } else if (card.stage === 'waiting_publish') {
    card.stage = 'publishing'
    card.publishRequested = false
  }
  return { card, events }
}

const NEXT: Record<Stage, Stage[]> = {
  idle: [], queued: [],
  preparing: ['coding'],
  coding: ['testing'],
  testing: ['coding', 'opening_pr', 'reviewing'],
  opening_pr: ['waiting_review'],
  waiting_review: ['reviewing'],
  reviewing: ['testing', 'coding', 'merging', 'waiting_publish', 'publishing', 'done'],
  merging: ['reviewing', 'coding', 'waiting_publish', 'publishing', 'done'],
  waiting_publish: ['publishing'],
  publishing: ['checking'],
  checking: ['done'],
  done: [],
}
const AFTER_MERGE: Stage[] = ['waiting_publish', 'publishing', 'checking', 'done']

export type Report = {
  stage?: Stage; attempt?: number; release?: boolean
  flag?: 'needs_you' | 'failed' | 'paused' | null; flagReason?: string; hold?: Hold; holdKey?: string | null
  /** With hold "pending", what the session waits for; with "quota", when the limit ends. */
  waiting?: 'question' | 'permission'; retryAt?: number | null
  tasks?: Progress; doing?: string | null
  /** Commit the engine is about to merge and, if it touches protected files, the digest of that part of the diff. */
  sha?: string; sensitiveKey?: string | null; sensitive?: string[]
  patch?: Partial<Pick<Card, 'sessionId' | 'reviewSession' | 'branch' | 'worktree' | 'pr' | 'tests' | 'review' | 'deployment' | 'docs' | 'url' | 'costUsd'>>
  criteria?: Criterion[]
  events?: Entry[]
}

/** Applies what the engine did. The relay repeats the merge rules here so that a faulty engine cannot skip them. */
export function advance(before: Card, report: Report, project: Project, ctx: { leaseUntil: number; stopped: boolean; unread?: boolean }): Change & { stopped: boolean } {
  if (before.origin !== 'board') throw new Conflict(FOLLOWS)
  const card = copy(before)
  const events = [...report.events ?? []]
  card.leaseUntil = ctx.leaseUntil
  Object.assign(card, report.patch ?? {})
  if (report.patch?.sessionId) card.sessionHost = project.host
  if (merged(before) && !merged(card)) card.pr = before.pr
  if (report.attempt !== undefined) card.attempt = report.attempt
  observe(card, report)
  for (const item of report.criteria ?? []) {
    card.acceptance = card.acceptance.map(current => current.text === item.text ? { ...current, done: item.done } : current)
  }
  const wait = (flag: Flag, hold: Hold, reason: string, holdKey: string | null = null) => {
    Object.assign(card, { flag, flagReason: clip(reason, 1000), hold, holdKey, retryAt: hold === 'quota' ? report.retryAt ?? null : null })
    if (hold === 'pending') card.signal = { situation: report.waiting ?? 'permission', text: '' }
    card.version++
    // A permission request keeps the session alive; everything else gives the slot back.
    if (hold !== 'pending') card.leaseUntil = null
  }
  let next = report.stage
  // A message that arrived while the engine moved on is read before anything is sent, reviewed or merged.
  const back = ctx.unread && !merged(card) && next !== undefined && next !== card.stage && ['opening_pr', 'reviewing', 'merging'].includes(next)
  if (back) {
    next = 'coding'
    events.push({ author: 'system', kind: 'state', text: 'Mensagem sua chegou. A IA vai ler antes de seguir.' })
  }
  if (next && next !== card.stage) {
    if (!NEXT[card.stage].includes(next)) throw new Conflict('Etapa fora de ordem: ' + card.stage + ' → ' + next + '.')
    if (AFTER_MERGE.includes(next) !== merged(card)) throw new Conflict('O ' + kindOf(card) + (merged(card) ? ' deste card já foi mesclado.' : ' ainda não foi mesclado.'))
    if (next === 'opening_pr' && (card.tests?.state !== 'passed' || card.column !== 'coding')) throw new Conflict('Testes não aprovados.')
    if (next === 'waiting_review' && card.pr?.state !== 'open') throw new Conflict('O PR ainda não foi aberto.')
    if (next === 'reviewing' && card.column !== 'review') throw new Conflict('A review ainda não foi autorizada.')
    if (next === 'merging') {
      const ok = report.sha && card.tests?.state === 'passed' && card.tests.sha === report.sha && card.review?.state === 'approved' && card.review.sha === report.sha
      if (!ok) throw new Conflict('Este commit não tem testes e review aprovados.')
    }
    if (ctx.stopped) {
      // The step that finished stays recorded; the next one only starts when the pause ends.
      card.leaseUntil = null
      return { card, events, stopped: true }
    }
    if (next === 'merging' && card.contentVersion !== card.runVersion) {
      wait('needs_you', 'spec_changed', 'O card foi editado depois que a IA começou. Retome para aceitar o que foi feito, ou tente de novo para aplicar o texto novo.')
    } else if (next === 'merging' && report.sensitiveKey && !card.approvals.includes(report.sensitiveKey)) {
      wait('needs_you', 'sensitive', 'A mudança altera arquivos protegidos: ' + (report.sensitive ?? []).slice(0, 15).join(', ') + '. Retome para aprovar.', report.sensitiveKey)
    } else {
      if (next === 'coding' && card.column !== 'coding') { card.column = 'coding'; card.version++ }
      if (next === 'waiting_review') { card.column = 'ready'; card.version++ }
      if (next === 'done') { card.column = 'delivered'; card.version++ }
      if (['waiting_review', 'waiting_publish', 'done'].includes(next)) card.leaseUntil = null
      card.stage = next
    }
  }
  if (report.flag) wait(report.flag, report.hold ?? 'other', report.flagReason || 'A IA precisa de você.', report.holdKey ?? null)
  else if (report.flag === null && card.flag === 'needs_you' && card.hold === 'pending') { unflag(card); card.version++ }
  if (card.flag && card.flag !== before.flag) {
    // A question of the agent is told in its own name; everything else that stops a card comes from the engine.
    const asked = report.flag === card.flag && report.waiting === 'question'
    events.push({ author: asked ? 'coder' : 'system', kind: card.flag === 'paused' ? 'state' : 'blocker', text: (asked ? 'Pergunta da IA: ' : '') + card.flagReason!, important: true })
  }
  if (report.release) {
    card.leaseUntil = null
    // The session was interrupted with the run, so there is no request left to answer.
    if (card.hold === 'pending') { unflag(card); card.version++ }
  }
  return { card, events, stopped: ctx.stopped }
}

/** Facts about the work in progress, which change often and are not worth an event of the card. */
export function observe(card: Card, seen: Pick<Report, 'tasks' | 'doing'>) {
  if (seen.tasks) card.tasks = seen.tasks.total ? seen.tasks : null
  if (seen.doing !== undefined) card.doing = seen.doing
}

// ---- Cards of conversations

export type SessionReport = {
  session: string; title: string; titleBy: 'auto' | 'ai'; spec: string; agent: Agent; extern: boolean; situation: Situation; situationText: string
  progress: Progress | null; tests: Tests | null; now: string | null; costUsd: number | null; events: Entry[]
  /** Who cut an interrupted conversation. */
  stoppedBy?: 'user' | 'other'
  /** Whether what ended is really finished. A machine of an older version does not say. */
  check?: Check
  /** The person put the conversation away. */
  archived?: boolean
}

/** Lets go a card that waited for the owner to say something, when the owner said it in the conversation. An approval is only given in the card. */
export function spoke(before: Card, session: string, now: number): Change | undefined {
  const waits = before.hold === 'interrupted' || (before.stage === 'coding' && before.flag === 'needs_you' && !before.holdKey && ['question', 'other'].includes(before.hold!))
  if (before.origin !== 'board' || !waits || live(before, now) || ![before.sessionId, before.reviewSession].includes(session)) return
  const card = copy(before)
  unflag(card)
  card.version++
  return { card, events: [{ author: 'user', kind: 'state', text: 'Você escreveu na conversa. A IA continua o card.' }] }
}

const ACTIVE: Situation[] = ['working', 'question', 'permission']
/** Shows in the card what happened in the conversation. The conversation leads; the card never starts or stops anything. */
export function follow(before: Card, report: SessionReport): Change {
  if (before.origin !== 'session') throw new Conflict('Este card foi criado no Kanban, não por uma conversa.')
  const card = copy(before)
  const events: Entry[] = []
  const signal: Signal = { situation: report.situation, text: report.situationText, extern: report.extern, ...(report.stoppedBy ? { stoppedBy: report.stoppedBy } : {}), ...(report.situation === 'done' && report.check ? { check: report.check } : {}) }
  const rested = card.column !== 'coding'
  // The same state told again, for example after the machine restarts, is not new work.
  const repeated = report.situation !== 'working' && card.signal?.situation === signal.situation && card.signal.text === signal.text
  // The first real name stays: the owner looks for the card by the name they saw.
  if (card.titleBy === 'auto') Object.assign(card, { title: report.title, titleBy: report.titleBy })
  if (!card.spec && report.spec) card.spec = report.spec
  if (report.archived && !ACTIVE.includes(report.situation)) {
    if (card.column === 'delivered') return { card, events }
    unflag(card)
    Object.assign(card, { column: 'delivered', stage: 'done', signal, doing: null })
    card.version++
    return { card, events: [{ author: 'user', kind: 'state', text: 'Conversa arquivada: o card foi concluído.' }] }
  }
  // Concluded while it still worked or asked: how that same turn ended, or was cut, is no news for the owner.
  if (card.column === 'delivered' && card.signal && ACTIVE.includes(card.signal.situation) && report.situation !== 'question' && report.situation !== 'permission') {
    if (report.situation !== 'working') card.signal = signal
    return { card, events }
  }
  // Neither is one that stopped without having worked again.
  if (report.situation === 'idle' || (card.column === 'delivered' && (repeated || ['blocked', 'interrupted', 'error'].includes(report.situation)))) return { card, events }
  if (report.situation === 'done') {
    // A machine that began again and still checks does not take back what it had already told.
    if (repeated && signal.check?.state === 'checking' && card.signal!.check) signal.check = card.signal!.check
    const known = card.column === 'coding' ? card.signal?.check : undefined, { check } = signal
    if (card.column === 'delivered') { card.round++; card.percent = null }
    // Reopened by the person: the same end told again does not conclude it again.
    rest(card, signal, before.column === 'ready' && repeated && before.signal?.check?.state === 'complete')
    // It looked finished and is not: the progress of before does not stand.
    if (before.column === 'ready' && card.column === 'coding') card.percent = null
    if (card.column === 'delivered') events.push({ author: 'system', kind: 'state', text: 'A IA terminou, e o OTG conferiu que nada ficou em aberto.' })
    else if (card.column === 'ready') { if (before.column !== 'ready') events.push({ author: 'system', kind: 'state', text: 'A IA terminou. Falta você concluir.' }) }
    else if (check && check.state !== 'checking' && (known?.state !== check.state || known.items.join() !== check.items.join())) {
      events.push({ author: 'system', kind: 'blocker', important: true, text: (check.state === 'pending' ? 'A IA parou, mas ainda falta: ' : 'A IA parou, e não dá para garantir que terminou: ') + check.items.join(' ') })
    }
  } else if (rested && !repeated) {
    card.column = 'coding'
    card.stage = 'coding'
    card.round++
    card.percent = null
    events.push({ author: 'system', kind: 'state', text: 'A conversa continuou.' })
  }
  // The list left from the previous round is already complete and says nothing about the new one.
  const old = card.percent === null && card.round > 1 && report.progress?.percent === 100
  card.tasks = report.progress?.total && !old ? report.progress : null
  if (report.situation !== 'done' && (!rested || !repeated)) {
    const kind = report.situation
    Object.assign(card, kind === 'question' || kind === 'permission' || kind === 'blocked'
      ? { flag: 'needs_you', flagReason: signal.text, hold: kind === 'question' ? 'question' : kind === 'permission' ? 'pending' : 'other' }
      : kind === 'error' ? { flag: 'failed', flagReason: signal.text, hold: 'other' }
        : kind === 'interrupted' ? { flag: 'paused', flagReason: signal.text, hold: 'interrupted' } : { flag: null, flagReason: null, hold: null })
  }
  card.signal = signal
  card.doing = report.situation === 'working' ? report.now : null
  if (report.tests) card.tests = report.tests
  if (card.tests?.state === 'running' && report.situation !== 'working') card.tests = null
  if (report.costUsd !== null) card.costUsd = report.costUsd
  if (card.column !== before.column || card.flag !== before.flag) card.version++
  return { card, events }
}

/** Three different cards failing in a row stop the project until somebody looks at it. */
export function projectAfter(project: Project, before: Card, after: Card): Partial<Project> | undefined {
  if (after.flag === 'failed' && before.flag !== 'failed') {
    const failedCards = [...project.failedCards.filter(id => id !== after.id), after.id]
    if (failedCards.length < 3) return { failedCards }
    return { failedCards, enabled: false, pausedReason: 'Pausado automaticamente: 3 cards seguidos falharam.' }
  }
  if (after.column !== before.column && ['ready', 'delivered'].includes(after.column) && project.failedCards.length) return { failedCards: [] }
}

const text = (value: unknown, max: number) => typeof value === 'string' ? clip(mask(value), max) : ''

export function sha(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{40,64}$/.test(value)) throw new HttpError(400, 'Commit inválido.')
  return value
}

const count = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : null
const time = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0 && (value as number) < 8e15 ? value as number : null

export function testsInput(value: unknown, source: TestReport['source']): Tests {
  const raw = object(value)
  return {
    state: one(raw.state, ['running', 'passed', 'failed'] as const, 'Testes'), total: count(raw.total), passed: count(raw.passed), failed: count(raw.failed), skipped: count(raw.skipped),
    failures: (Array.isArray(raw.failures) ? raw.failures : []).slice(0, 5).map((item: unknown) => text(item, 200)).filter(Boolean),
    summary: text(raw.summary, 4000), command: text(raw.command, 2000), startedAt: time(raw.startedAt), at: time(raw.at) ?? 0, durationMs: count(raw.durationMs), source,
  }
}

export function progressInput(value: unknown): Progress | null {
  if (value === null || value === undefined) return null
  const raw = object(value)
  const total = count(raw.total) ?? 0, done = Math.min(total, count(raw.done) ?? 0)
  const percent = typeof raw.percent === 'number' && raw.percent >= 0 && raw.percent <= 100 ? Math.round(raw.percent) : null
  return { percent: total ? percent ?? Math.round(done / total * 100) : null, done, total, label: text(raw.label, 140) }
}

function entriesInput(value: unknown, authors: readonly Entry['author'][]): Entry[] {
  if (!Array.isArray(value) || value.length > 50) throw new HttpError(400, 'Eventos inválidos.')
  return value.map(raw => {
    const item = object(raw)
    return { key: string(item.key, 'Chave do evento', 200), author: one(item.author, authors, 'Autor'),
      kind: one(item.kind, EVENT_KINDS, 'Tipo'), text: text(item.text, 16_000), url: item.url ? webUrl(item.url) : null, important: item.important === true }
  })
}

function docsInput(value: unknown): CardDocs {
  const raw = object(value), state = one(raw.state, ['updated', 'waived', 'missing'] as const, 'Documentação')
  if (state === 'missing') return { state }
  if (state === 'waived') return { state, reason: string(text(raw.reason, 300), 'Motivo', 300) }
  if (!Array.isArray(raw.files) || !raw.files.length) throw new HttpError(400, 'Documentação inválida.')
  return { state, files: raw.files.slice(0, 50).map((item: unknown) => text(item, 300)).filter(Boolean) }
}

const cost = (value: unknown) => {
  if (typeof value !== 'number' || !(value >= 0 && value < 1e6)) throw new HttpError(400, 'Custo inválido.')
  return value
}

function checkInput(value: unknown): Check {
  const raw = object(value), state = one(raw.state, ['checking', 'complete', 'pending', 'unsure'] as const, 'Conferência')
  const items = (Array.isArray(raw.items) ? raw.items : []).slice(0, 6).map((item: unknown) => line(text(item, 300))).filter(Boolean)
  // One that says nothing about what is open would leave the owner without a reason.
  return { state, items: ['pending', 'unsure'].includes(state) && !items.length ? ['A última resposta não deixa claro se tudo foi feito.'] : items, at: time(raw.at) ?? 0, ...(state === 'pending' && raw.owner === true ? { owner: true as const } : {}) }
}

export function sessionInput(data: Data): SessionReport & { path: string; startedAt: number | null; card: string | null } {
  const path = string(data.path, 'Pasta', 4096)
  if (!path.startsWith('/')) throw new HttpError(400, 'Pasta inválida.')
  return {
    session: string(data.session, 'Sessão', 128), card: data.card ? uuid(data.card, 'Card') : null, path,
    title: line(mask(string(data.title, 'Título', 2000))).slice(0, 60).trim() || 'Conversa', titleBy: data.titleBy === 'ai' ? 'ai' : 'auto', spec: text(data.spec, 16_000),
    agent: agentOf({ agent: data.agent, model: data.model, effort: data.effort }, 'Agente'), extern: data.extern === true,
    situation: one(data.situation, ['working', 'question', 'permission', 'blocked', 'interrupted', 'error', 'done', 'idle'] as const, 'Estado'), situationText: line(text(data.situationText, 400)),
    ...(data.archived === true ? { archived: true } : {}),
    ...(data.situation === 'done' && data.check ? { check: checkInput(data.check) } : {}),
    ...(data.situation === 'interrupted' ? { stoppedBy: data.stoppedBy === 'user' ? 'user' as const : 'other' as const } : {}),
    progress: progressInput(data.progress), tests: data.tests ? testsInput(data.tests, 'agent') : null, now: data.now ? line(text(data.now, 400)) : null,
    costUsd: data.costUsd === undefined || data.costUsd === null ? null : cost(data.costUsd), startedAt: time(data.startedAt),
    events: data.events === undefined ? [] : entriesInput(data.events, ['user', 'coder', 'system']),
  }
}

/** What the engine saw since the last call, without an event of the card. */
export function observedInput(data: Data): Pick<Report, 'tasks' | 'doing'> {
  return { ...(data.progress === undefined ? {} : { tasks: progressInput(data.progress) ?? { percent: null, done: 0, total: 0, label: '' } }),
    ...(data.now === undefined ? {} : { doing: data.now === null ? null : line(text(data.now, 400)) }) }
}

/** Validates what came from the machine: the credential proves which machine it is, not that its content is well formed. */
export function reportInput(data: Data): Report {
  const out: Report = {}
  if (data.stage !== undefined) out.stage = one(data.stage, STAGES, 'Etapa')
  if (data.attempt !== undefined) {
    if (!Number.isInteger(data.attempt) || data.attempt < 0 || data.attempt > 1000) throw new HttpError(400, 'Tentativa inválida.')
    out.attempt = data.attempt
  }
  out.release = data.release === true
  if (data.flag === null) out.flag = null
  else if (data.flag !== undefined) out.flag = one(data.flag, data.hold === 'interrupted' ? ['paused'] as const : ['needs_you', 'failed'] as const, 'Selo')
  if (data.flagReason !== undefined) out.flagReason = text(data.flagReason, 1000)
  if (data.hold) out.hold = one(data.hold, ['interrupted', 'question', 'pending', 'limit', 'quota', 'secret', 'publish_uncertain', 'unhealthy', 'deploy', 'other'] as const, 'Motivo')
  if (data.holdKey) out.holdKey = string(data.holdKey, 'Chave', 128)
  if (data.waiting) out.waiting = one(data.waiting, ['question', 'permission'] as const, 'Pendência')
  if (data.retryAt) out.retryAt = time(data.retryAt)
  Object.assign(out, observedInput(data))
  if (data.sha !== undefined) out.sha = sha(data.sha)
  if (data.sensitiveKey) out.sensitiveKey = string(data.sensitiveKey, 'Chave', 128)
  if (Array.isArray(data.sensitive)) out.sensitive = data.sensitive.slice(0, 50).map(item => text(item, 300))
  if (data.patch !== undefined) {
    const raw = object(data.patch)
    const patch: NonNullable<Report['patch']> = {}
    for (const key of ['sessionId', 'reviewSession'] as const) if (raw[key]) patch[key] = string(raw[key], 'Sessão', 128)
    if (raw.branch) patch.branch = branchName(raw.branch)
    if (raw.worktree) patch.worktree = string(raw.worktree, 'Pasta', 4096)
    if (raw.pr) {
      if (!Number.isSafeInteger(raw.pr.number) || raw.pr.number < 1) throw new HttpError(400, 'PR inválido.')
      patch.pr = { number: raw.pr.number, url: webUrl(raw.pr.url), state: one(raw.pr.state, ['open', 'merged', 'closed'] as const, 'Estado do PR') }
    }
    if (raw.tests) {
      patch.tests = { ...testsInput(raw.tests, 'engine'), sha: sha(raw.tests.sha) }
    }
    if (raw.review) {
      patch.review = { state: one(raw.review.state, ['approved', 'rejected'] as const, 'Review'), summary: text(raw.review.summary, 4000), sha: sha(raw.review.sha), at: Number(raw.review.at) || 0 }
    }
    if (raw.docs) patch.docs = docsInput(raw.docs)
    if (raw.deployment) {
      patch.deployment = { state: one(raw.deployment.state, ['publishing', 'published', 'failed'] as const, 'Publicação'),
        url: raw.deployment.url ? webUrl(raw.deployment.url) : null, sha: sha(raw.deployment.sha),
        healthy: typeof raw.deployment.healthy === 'boolean' ? raw.deployment.healthy : null, checkedAt: Number(raw.deployment.checkedAt) || null }
    }
    if (raw.url) patch.url = webUrl(raw.url)
    if (raw.costUsd !== undefined) patch.costUsd = raw.costUsd === null ? null : cost(raw.costUsd)
    out.patch = patch
  }
  if (data.criteria !== undefined) out.criteria = criteria(data.criteria)
  if (data.events !== undefined) out.events = entriesInput(data.events, ['coder', 'reviewer', 'system'])
  return out
}

/** Marks a result that belongs to the attempt before the one going on. */
const earlier = <T extends object>(result: T | null, before: boolean) => result && before ? { ...result, previous: true } : result

export function cardView(card: Card, base: Project, full: boolean, context: Context, before: Before | null = null): Data {
  const project = inEnvironment(card, base)
  const state = situationOf(card, base, context, before)
  const running = card.origin === 'session' ? state.situation === 'working' : live(card, context.now) && context.seen(base.host)
  const again = card.origin === 'board' && ['preparing', 'coding'].includes(card.stage)
  const queued = card.column === 'todo' && !card.flag && project.enabled && allowed(card, project)
  return {
    id: card.id, number: card.number, version: card.version, title: card.title,
    // A shortened spec must never be mistaken for the real one and saved back.
    ...(full ? { spec: card.spec } : { excerpt: clip(card.spec, 280) }),
    acceptance: card.acceptance, priority: card.priority, column: card.column, stage: queued ? 'queued' : card.stage,
    flag: card.flag, flagReason: card.flagReason, hold: card.hold, position: card.position,
    project: { id: project.id, name: project.name, repo: project.repo, host: project.host, path: project.path },
    coder: card.coder ?? project.coder, reviewer: card.reviewer ?? project.reviewer,
    automation: { review: autoReview(card, project), publish: autoPublish(card, project) },
    inherits: { coder: !card.coder, reviewer: !card.reviewer, review: card.autoReview === null, publish: card.autoPublish === null },
    after: before, release: card.column !== 'todo' ? null : card.released ? 'now' : allowed(card, project) ? 'turn' : null,
    attempt: card.attempt, maxAttempts: project.maxAttempts,
    session: card.sessionId ? { host: card.sessionHost, id: card.sessionId } : null,
    reviewSession: card.reviewSession ? { host: project.host, id: card.reviewSession } : null,
    origin: card.origin, titleBy: card.titleBy, environment: card.branch || !['ideas', 'todo'].includes(card.column) ? card.environment : base.devEnabled ? 'dev' : 'main',
    situation: state.situation, situationText: state.text, situationAt: card.situation === state.situation ? card.situationAt : context.now,
    stoppedBy: state.situation !== 'interrupted' ? null : card.origin === 'session' ? card.signal?.stoppedBy ?? 'other' : 'user',
    progress: progressView(card, project), now: running ? line(state.text) : null, retryAt: card.retryAt,
    branch: card.branch, worktree: card.worktree, pr: card.pr, tests: earlier(card.tests?.state === 'running' && !running ? null : card.tests, again), review: earlier(card.review, again || card.review?.sha !== card.tests?.sha || (card.review?.state === 'rejected' && !card.flag)), deployment: card.deployment, docs: card.docs,
    check: card.origin === 'session' && card.signal?.situation === 'done' ? card.signal.check ?? null : null,
    source: card.source ?? null,
    edited: card.origin === 'board' && ['coding', 'ready', 'review'].includes(card.column) && card.contentVersion !== card.runVersion,
    url: card.deployment?.url ?? card.url ?? project.url ?? project.detectedUrl, costUsd: card.costUsd, createdAt: card.createdAt, updatedAt: card.updatedAt,
  }
}

export function projectView(project: Project): Data {
  const { detectedUrl, detectedTest, failedCards, devEnabled, devBranch, devDeployCommand, devUrl, ...rest } = project
  return { ...rest, dev: { enabled: devEnabled, branch: devBranch, deployCommand: devDeployCommand, url: devUrl }, url: project.url ?? detectedUrl, urlDetected: !project.url && Boolean(detectedUrl), detectedTestCommand: detectedTest, failures: failedCards.length }
}
