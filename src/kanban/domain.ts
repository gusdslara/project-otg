import { isIP } from 'node:net'
import { HttpError, object, string, type Data } from '../common.ts'
import { parseCommand } from './command.ts'
import { clip, mask } from './text.ts'

// Pure rules: no clock, database or network. Every function receives a state and returns the next one.

export const COLUMNS = ['ideas', 'todo', 'coding', 'ready', 'review', 'delivered'] as const
export const STAGES = ['idle', 'queued', 'preparing', 'coding', 'testing', 'opening_pr', 'waiting_review', 'reviewing', 'merging',
  'waiting_publish', 'publishing', 'checking', 'done'] as const
export const PRIORITIES = ['low', 'normal', 'high'] as const
export const ACTIONS = ['start', 'pause', 'resume', 'take_over', 'retry', 'cancel', 'publish', 'archive'] as const
export const EVENT_KINDS = ['comment', 'plan', 'decision', 'blocker', 'state', 'pr', 'tests', 'review', 'merge', 'publish'] as const
export const AUTHORS = ['user', 'coder', 'reviewer', 'system'] as const
// Codex stays out until its adapter can run with a clean environment and a read-only reviewer.
const AGENTS = ['claude', 'antigravity'] as const
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

export type Column = typeof COLUMNS[number]
export type Stage = typeof STAGES[number]
export type Flag = null | 'needs_you' | 'paused' | 'failed'
export type Action = typeof ACTIONS[number]
export type Agent = { agent: string; model: string | null; effort: string | null }
export type Criterion = { text: string; done: boolean }
/** Why a card is waiting. It decides what "resume" means. */
export type Hold = null | 'paused' | 'taken_over' | 'question' | 'pending' | 'limit' | 'sensitive' | 'secret' | 'spec_changed'
  | 'publish_uncertain' | 'unhealthy' | 'deploy' | 'other'

export type Pr = { number: number; url: string; state: 'open' | 'merged' | 'closed' }
export type Evidence = { state: string; summary: string; sha: string; [key: string]: any }

export type Card = {
  id: string; number: number; version: number; title: string; spec: string; acceptance: Criterion[]
  priority: typeof PRIORITIES[number]; column: Column; stage: Stage; flag: Flag; flagReason: string | null; position: number
  projectId: string; coder: Agent | null; reviewer: Agent | null; autoReview: boolean | null; autoPublish: boolean | null
  attempt: number; sessionHost: string | null; sessionId: string | null; reviewSession: string | null
  branch: string | null; worktree: string | null; pr: Pr | null; tests: Evidence | null; review: Evidence | null; deployment: Data | null
  url: string | null; costUsd: number; createdAt: number; updatedAt: number; archivedAt: number | null
  /** Text the agents are working from; editing the card does not touch it. */
  snapshot: Data | null; contentVersion: number; runVersion: number
  hold: Hold; holdKey: string | null; approvals: string[]
  /** Grows on every new start or retry, so comments and limits of a new round are not confused with the old ones. */
  round: number; cycle: number; released: boolean; publishRequested: boolean
  fence: number; leaseUntil: number | null
}

export type Project = {
  id: string; host: string; path: string; name: string; repo: string | null; available: boolean; enabled: boolean; pausedReason: string | null
  targetBranch: string; testCommand: string | null; deployCommand: string | null; url: string | null
  detectedUrl: string | null; detectedTest: string | null
  autoStart: boolean; autoReview: boolean; autoPublish: boolean; coder: Agent; reviewer: Agent
  maxAttempts: number; maxMinutes: number; budgetUsd: number | null; failedCards: string[]
}

export type Entry = {
  key?: string; author: typeof AUTHORS[number]; kind: typeof EVENT_KINDS[number]; text: string; url?: string | null; important?: boolean
}
export type Change = { card: Card; events: Entry[]; command?: 'pause' | 'cancel' | 'take_over' }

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

export type CardInput = Partial<Pick<Card, 'title' | 'spec' | 'acceptance' | 'priority' | 'coder' | 'reviewer' | 'autoReview' | 'autoPublish' | 'projectId'>>

export function cardInput(data: Data): CardInput {
  const out: CardInput = {}
  if (data.title !== undefined) out.title = string(data.title, 'Título', 200).trim()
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
  const command = (label: string) => (value: unknown) => { parseCommand(value, label); return (value as string).trim() }
  for (const key of ['enabled', 'autoStart', 'autoReview', 'autoPublish'] as const) if (data[key] !== undefined) out[key] = bool(data[key], key)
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
  if (out.enabled) { out.pausedReason = null; out.failedCards = [] }
  return out
}

const copy = (card: Card): Card => ({ ...card, approvals: [...card.approvals] })
export const live = (card: Card, now: number) => card.leaseUntil !== null && card.leaseUntil > now
export const merged = (card: Card) => card.pr?.state === 'merged'
export const autoReview = (card: Card, project: Project) => card.autoReview ?? project.autoReview
export const autoPublish = (card: Card, project: Project) => card.autoPublish ?? project.autoPublish

/** The user's order wins over the engine at once: the old fence stops being accepted before the PC even hears about it. */
function halt(card: Card) {
  card.fence++
  card.leaseUntil = null
}
function unflag(card: Card) {
  card.flag = null
  card.flagReason = null
  card.hold = null
  card.holdKey = null
}
function clearWork(card: Card) {
  card.tests = null
  card.review = null
  card.attempt = 0
  card.publishRequested = false
}

export function edit(before: Card, input: CardInput): Change {
  const card = copy(before)
  const changed = (['title', 'spec'] as const).some(key => input[key] !== undefined && input[key] !== before[key])
    || (input.acceptance !== undefined && JSON.stringify(input.acceptance.map(item => item.text)) !== JSON.stringify(before.acceptance.map(item => item.text)))
  if (input.projectId && input.projectId !== before.projectId && (!['ideas', 'todo'].includes(before.column) || before.branch)) {
    throw new Conflict('O projeto só pode mudar antes de a IA começar o card.')
  }
  Object.assign(card, input)
  card.version++
  if (changed) card.contentVersion++
  const running = changed && ['coding', 'ready', 'review'].includes(card.column) && !merged(card)
  return {
    card,
    events: running ? [{ author: 'user', kind: 'decision', important: true,
      text: 'Card editado durante a execução. A IA continua com a versão anterior e o merge vai esperar sua decisão: “Tentar de novo” aplica o texto novo; “Retomar” aceita o que foi feito.' }] : [],
  }
}

export function move(before: Card, column: unknown, now: number): Change {
  const to = one(column, COLUMNS, 'Coluna')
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
    card.released = false
    return { card, events: [state('Card devolvido para Ideias.')] }
  }
  if (to === 'todo' && from === 'ideas') {
    card.stage = 'idle'
    return { card, events: [state('Card movido para A fazer.')] }
  }
  if (to === 'todo' && (from === 'ready' || from === 'review')) {
    if (merged(before)) throw new Conflict('O PR deste card já foi mesclado. Crie outro card para continuar.')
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
    coder: card.coder ?? project.coder, reviewer: card.reviewer ?? project.reviewer }
  card.runVersion = card.contentVersion
}

export function act(before: Card, value: unknown, project: Project, now: number): Change {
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
    halt(card)
    card.archivedAt = now
    return done('Card arquivado.')
  }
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
    if (merged(card) || card.column === 'delivered') throw new Conflict('O PR deste card já foi mesclado.')
    if (card.column === 'ideas') return same
    halt(card)
    unflag(card)
    clearWork(card)
    card.column = 'ideas'
    card.stage = 'idle'
    card.released = false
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
  if (!merged(card)) {
    snapshot(card, project)
    card.review = null
    if (card.column === 'coding' || changed || before.flag === 'failed') {
      card.column = 'coding'
      card.stage = 'preparing'
      card.tests = null
    } else card.stage = 'waiting_review'
  } else if (card.stage === 'checking') card.stage = 'publishing'
  return done('Nova tentativa pedida.')
}

/** What a PC may reserve now. The SQL that lists candidates mirrors this rule, and each one is checked again here. */
export function claimable(card: Card, project: Project, now: number, held = false): boolean {
  if (card.archivedAt || !project.enabled || !project.available || (live(card, now) && !held)) return false
  if (card.flag) return held && card.hold === 'pending'
  if (card.column === 'todo') return card.released || project.autoStart
  if (card.column === 'coding') return true
  if (card.column === 'ready') return autoReview(card, project)
  if (card.column === 'review') return card.stage !== 'waiting_publish' || card.publishRequested || autoPublish(card, project)
  return false
}

export function claim(before: Card, project: Project, leaseUntil: number): Change {
  const card = copy(before)
  const events: Entry[] = []
  card.fence++
  card.leaseUntil = leaseUntil
  if (card.flag) { unflag(card); card.version++ }
  if (card.column === 'todo') {
    card.version++
    card.column = 'coding'
    card.stage = 'preparing'
    card.released = false
    card.round++
    clearWork(card)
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
  flag?: 'needs_you' | 'failed' | null; flagReason?: string; hold?: Hold; holdKey?: string | null
  /** Commit the engine is about to merge and, if it touches protected files, the digest of that part of the diff. */
  sha?: string; sensitiveKey?: string | null; sensitive?: string[]
  patch?: Partial<Pick<Card, 'sessionId' | 'reviewSession' | 'branch' | 'worktree' | 'pr' | 'tests' | 'review' | 'deployment' | 'url' | 'costUsd'>>
  criteria?: Criterion[]
  events?: Entry[]
}

/** Applies what the engine did. The relay repeats the merge rules here so that a faulty engine cannot skip them. */
export function advance(before: Card, report: Report, project: Project, ctx: { leaseUntil: number; stopped: boolean }): Change & { stopped: boolean } {
  const card = copy(before)
  const events = [...report.events ?? []]
  card.leaseUntil = ctx.leaseUntil
  Object.assign(card, report.patch ?? {})
  if (report.patch?.sessionId) card.sessionHost = project.host
  if (merged(before) && !merged(card)) card.pr = before.pr
  if (report.attempt !== undefined) card.attempt = report.attempt
  for (const item of report.criteria ?? []) {
    card.acceptance = card.acceptance.map(current => current.text === item.text ? { ...current, done: item.done } : current)
  }
  const wait = (flag: Flag, hold: Hold, reason: string, holdKey: string | null = null) => {
    Object.assign(card, { flag, flagReason: clip(reason, 1000), hold, holdKey })
    card.version++
    // A permission request keeps the session alive; everything else gives the slot back.
    if (hold !== 'pending') card.leaseUntil = null
  }
  const next = report.stage
  if (next && next !== card.stage) {
    if (!NEXT[card.stage].includes(next)) throw new Conflict('Etapa fora de ordem: ' + card.stage + ' → ' + next + '.')
    if (AFTER_MERGE.includes(next) !== merged(card)) throw new Conflict(merged(card) ? 'O PR deste card já foi mesclado.' : 'O PR ainda não foi mesclado.')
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
  if (card.flag && card.flag !== before.flag) events.push({ author: 'system', kind: 'blocker', text: card.flagReason!, important: true })
  if (report.release) card.leaseUntil = null
  return { card, events, stopped: ctx.stopped }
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

/** Validates what came from the PC: the credential proves which machine it is, not that its content is well formed. */
export function reportInput(data: Data): Report {
  const out: Report = {}
  if (data.stage !== undefined) out.stage = one(data.stage, STAGES, 'Etapa')
  if (data.attempt !== undefined) {
    if (!Number.isInteger(data.attempt) || data.attempt < 0 || data.attempt > 1000) throw new HttpError(400, 'Tentativa inválida.')
    out.attempt = data.attempt
  }
  out.release = data.release === true
  if (data.flag === null) out.flag = null
  else if (data.flag !== undefined) out.flag = one(data.flag, ['needs_you', 'failed'] as const, 'Selo')
  if (data.flagReason !== undefined) out.flagReason = text(data.flagReason, 1000)
  if (data.hold) out.hold = one(data.hold, ['question', 'pending', 'limit', 'secret', 'publish_uncertain', 'unhealthy', 'deploy', 'other'] as const, 'Motivo')
  if (data.holdKey) out.holdKey = string(data.holdKey, 'Chave', 128)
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
      patch.tests = { state: one(raw.tests.state, ['passed', 'failed'] as const, 'Testes'), summary: text(raw.tests.summary, 4000), sha: sha(raw.tests.sha),
        command: text(raw.tests.command, 2000), at: Number(raw.tests.at) || 0, durationMs: Number(raw.tests.durationMs) || 0 }
    }
    if (raw.review) {
      patch.review = { state: one(raw.review.state, ['approved', 'rejected'] as const, 'Review'), summary: text(raw.review.summary, 4000), sha: sha(raw.review.sha), at: Number(raw.review.at) || 0 }
    }
    if (raw.deployment) {
      patch.deployment = { state: one(raw.deployment.state, ['publishing', 'published', 'failed'] as const, 'Publicação'),
        url: raw.deployment.url ? webUrl(raw.deployment.url) : null, sha: sha(raw.deployment.sha),
        healthy: typeof raw.deployment.healthy === 'boolean' ? raw.deployment.healthy : null, checkedAt: Number(raw.deployment.checkedAt) || null }
    }
    if (raw.url) patch.url = webUrl(raw.url)
    if (raw.costUsd !== undefined) {
      if (typeof raw.costUsd !== 'number' || !(raw.costUsd >= 0 && raw.costUsd < 1e6)) throw new HttpError(400, 'Custo inválido.')
      patch.costUsd = raw.costUsd
    }
    out.patch = patch
  }
  if (data.criteria !== undefined) out.criteria = criteria(data.criteria)
  if (data.events !== undefined) {
    if (!Array.isArray(data.events) || data.events.length > 50) throw new HttpError(400, 'Eventos inválidos.')
    out.events = data.events.map(raw => {
      const item = object(raw)
      return { key: string(item.key, 'Chave do evento', 200), author: one(item.author, ['coder', 'reviewer', 'system'] as const, 'Autor'),
        kind: one(item.kind, EVENT_KINDS, 'Tipo'), text: text(item.text, 16_000), url: item.url ? webUrl(item.url) : null, important: item.important === true }
    })
  }
  return out
}

export function cardView(card: Card, project: Project, full: boolean): Data {
  const queued = card.column === 'todo' && !card.flag && project.enabled && (card.released || project.autoStart)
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
    attempt: card.attempt, maxAttempts: project.maxAttempts,
    session: card.sessionId ? { host: card.sessionHost, id: card.sessionId } : null,
    reviewSession: card.reviewSession ? { host: project.host, id: card.reviewSession } : null,
    branch: card.branch, worktree: card.worktree, pr: card.pr, tests: card.tests, review: card.review, deployment: card.deployment,
    edited: ['coding', 'ready', 'review'].includes(card.column) && card.contentVersion !== card.runVersion,
    url: card.deployment?.url ?? card.url ?? project.url ?? project.detectedUrl, costUsd: card.costUsd, createdAt: card.createdAt, updatedAt: card.updatedAt,
  }
}

export function projectView(project: Project): Data {
  const { detectedUrl, detectedTest, failedCards, ...rest } = project
  return { ...rest, url: project.url ?? detectedUrl, urlDetected: !project.url && Boolean(detectedUrl), detectedTestCommand: detectedTest, failures: failedCards.length }
}
