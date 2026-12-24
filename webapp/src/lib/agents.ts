import type { AgentCapabilities, AgentInfo, AttachmentKind, Capability, Choice, Device, Inventory, Mode, PcCapabilities, Session } from './types'
import { clock, dayKey, when } from './time'
import type { Tone } from '@/components/ui/basics'

export const agentNames: Record<string, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }
export const agentFullNames: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' }
export const modes = [
  { id: 'default', label: 'Pedir permissão', hint: 'Pergunta antes de editar ou executar' },
  { id: 'acceptEdits', label: 'Aceitar edições', hint: 'Edita sem perguntar; comandos ainda pedem' },
  { id: 'plan', label: 'Planejar', hint: 'Só lê e propõe um plano' },
  { id: 'auto', label: 'Automático', hint: 'Segue sem perguntar o que for seguro' },
] as const
/**
 * Modos que o agente aceita. Passe o AgentInfo de resolveAgents(): com capabilities do PC a lista é a dele.
 * Só o id, ou um PC antigo que não informa, cai na reserva: o Antigravity não tem o modo automático.
 */
export function modesFor(agent: AgentInfo | string | undefined) {
  const capabilities = typeof agent === 'object' ? agent.capabilities : undefined
  if (capabilities) return modes.filter(m => capabilities.modes.includes(m.id))
  const id = typeof agent === 'object' ? agent.id : agent
  return modes.filter(m => m.id !== 'auto' || id !== 'antigravity')
}
/** Reserva para relay e PC antigos, que não informam capabilities. Telas novas usam cardAgents(). */
export const kanbanAgents = ['claude', 'antigravity']

export interface AgentChoice { agent: AgentInfo; enabled: boolean; reason?: string }
/** O agente pode ser escolhido? Instalado, com login e pronto; desligado, vem com o motivo que o PC deu. */
export function agentChoice(agent: AgentInfo): AgentChoice {
  const capabilities = agent.capabilities
  if (capabilities) return capabilities.ready ? { agent, enabled: true } : { agent, enabled: false, reason: capabilities.reason || 'Indisponível neste PC.' }
  return agent.available ? { agent, enabled: true } : { agent, enabled: false, reason: 'Não está instalado neste PC.' }
}
/** Quem pode programar ou revisar um card neste PC. Nada é omitido: o que não pode aparece desligado, com o motivo. */
export function cardAgents(agents: AgentInfo[], role: 'coder' | 'reviewer'): AgentChoice[] {
  return agents.map(agent => {
    const choice = agentChoice(agent)
    const cards = agent.capabilities?.cards
    if (!choice.enabled) return choice
    if (cards) return cards[role] ? choice : { agent, enabled: false, reason: cards.reason || 'Ainda não disponível em cards.' }
    return kanbanAgents.includes(agent.id) ? choice : { agent, enabled: false, reason: 'Ainda não disponível em cards.' }
  })
}
/** Voz, transcrição, terminal e imagens do PC. Um PC antigo só permite saber da transcrição, pelo ajuste dele. */
export function pcCapability(inventory: Pick<Inventory, 'capabilities' | 'settings'> | undefined, key: keyof PcCapabilities): Capability {
  const known = inventory?.capabilities?.[key]
  if (known) return known
  if (key === 'transcription' && inventory && (inventory.settings?.transcription ?? 'off') === 'off') return { ready: false, reason: 'A transcrição está desligada neste PC. Ligue em Ajustes.' }
  return { ready: Boolean(inventory), reason: inventory ? null : 'PC offline.' }
}
/**
 * PC que transcreve um ditado, entre os que estão ligados: o da conversa (preferred) quando é um deles;
 * senão (comentário de card, comando) o primeiro com a transcrição pronta.
 */
export function voicePc(online: Device[], inventoryOf: (id: string) => Inventory | undefined, preferred?: string): { device?: Device; transcription: Capability } {
  const transcription = (device: Device | undefined) => pcCapability(device && inventoryOf(device.id), 'transcription')
  const device = online.find(item => item.id === preferred) ?? online.find(item => transcription(item).ready) ?? online[0]
  return { device, transcription: transcription(device) }
}

const choices = (...items: [string, string][]): Choice[] => items.map(([id, label]) => ({ id, label }))
const DEFAULTS: AgentInfo[] = [
  { id: 'claude', name: 'Claude Code', available: true, version: '', defaultModel: 'default', defaultEffort: 'high', commands: [],
    models: choices(['default', 'Padrão'], ['opus', 'Opus (mais recente)'], ['sonnet', 'Sonnet (mais recente)'], ['haiku', 'Haiku (mais recente)']),
    efforts: choices(['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['max', 'Max']) },
  { id: 'antigravity', name: 'Antigravity', available: true, version: '', defaultModel: 'neon', defaultEffort: 'high', commands: [],
    models: choices(['neon', 'Neon'], ['carbon', 'Carbon'], ['helium', 'Helium'], ['hydrogen', 'Hydrogen']),
    efforts: choices(['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'XHigh']) },
  { id: 'codex', name: 'Codex', available: true, version: '', defaultModel: 'gpt-5.4', defaultEffort: 'medium', commands: [],
    models: choices(['gpt-5.4', 'GPT-5.4'], ['gpt-5.3-codex', 'GPT-5.3 Codex'], ['o3', 'o3']),
    efforts: choices(['low', 'Low'], ['medium', 'Medium'], ['high', 'High']) },
]
const MODELS: Record<string, string> = {
  default: 'Padrão', 'claude-opus-5-6': 'Opus 5.6', 'claude-opus-5-5': 'Opus 5.5', 'claude-sonnet-5-6': 'Sonnet 5.6', 'claude-haiku-5-5': 'Haiku 5.5', 'claude-fable-5-2': 'Fable 5.2',
  'gpt-5.4': 'GPT-5.4', 'gpt-5.3-codex': 'GPT-5.3 Codex', codex: 'Codex', o3: 'o3', neon: 'Neon', carbon: 'Carbon', helium: 'Helium', hydrogen: 'Hydrogen',
}
export function modelLabel(id: unknown): string {
  const raw = String(id ?? '').trim()
  return MODELS[raw.toLowerCase()] ?? (/[A-Z\s]/.test(raw) ? raw : raw.replace(/^claude-/, '').replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()))
}
export function effortLabel(id: unknown): string {
  const raw = String(id ?? '').trim()
  return ({ low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' } as Record<string, string>)[raw.toLowerCase()] ?? raw
}
type Raw = Record<string, unknown>
const MODES: readonly string[] = modes.map(m => m.id)
const KINDS: readonly string[] = ['image', 'audio', 'video', 'pdf', 'file'] satisfies AttachmentKind[]
const reasonOf = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null
/** capabilities como o PC mandou, sem confiar no formato; undefined quando ele não informa. */
function capabilitiesOf(value: unknown): AgentCapabilities | undefined {
  if (!value || typeof value !== 'object') return
  const raw = value as Raw
  const list = (items: unknown, known: readonly string[]) => Array.isArray(items) ? items.filter((item): item is string => typeof item === 'string' && known.includes(item)) : []
  const cards = (raw.cards && typeof raw.cards === 'object' ? raw.cards : {}) as Raw
  return {
    ready: raw.ready === true, reason: reasonOf(raw.reason), modes: list(raw.modes, MODES) as Mode[], attachments: list(raw.attachments, KINDS) as AttachmentKind[],
    questions: raw.questions === true, plan: raw.plan === true, cards: { coder: cards.coder === true, reviewer: cards.reviewer === true, reason: reasonOf(cards.reason) },
  }
}
function choiceList(items: unknown, label: (id: string) => string): Choice[] {
  if (!Array.isArray(items)) return []
  return items.map((item: unknown) => {
    if (typeof item === 'string') return { id: item, label: label(item) }
    const row = (item ?? {}) as Raw
    const id = String(row.id ?? row.value ?? row.name ?? '').trim()
    return { id, label: String(row.label ?? row.name ?? label(id)).trim() || id, default: Boolean(row.default) }
  }).filter(item => item.id)
}
/** Junta o que o PC informou com os padrões, para PCs desatualizados continuarem utilizáveis. */
export function resolveAgents(inventory: Pick<Inventory, 'agents'> | undefined): AgentInfo[] {
  const incoming = new Map<string, Raw>()
  const source = inventory?.agents
  if (Array.isArray(source)) for (const item of source as Raw[]) { const id = String(item?.id ?? item?.agent ?? '').trim(); if (id) incoming.set(id, item) }
  else if (source && typeof source === 'object') for (const [id, item] of Object.entries(source)) if (item && typeof item === 'object') incoming.set(id, item as Raw)
  const ids = [...new Set([...DEFAULTS.map(a => a.id), ...incoming.keys()])]
  return ids.map(id => {
    const fallback = DEFAULTS.find(a => a.id === id)
    const raw = incoming.get(id) ?? {}
    const models = choiceList(raw.models, modelLabel)
    const efforts = choiceList(raw.efforts, effortLabel)
    const finalModels = models.length ? models : fallback?.models ?? []
    const finalEfforts = efforts.length ? efforts : fallback?.efforts ?? []
    return {
      id, name: String(raw.name ?? fallback?.name ?? id), available: raw.available === undefined ? fallback?.available ?? true : Boolean(raw.available),
      version: typeof raw.version === 'string' ? raw.version.trim() : '',
      models: finalModels, efforts: finalEfforts,
      defaultModel: String(raw.defaultModel ?? finalModels.find(m => m.default)?.id ?? finalModels.find(m => m.id === 'default')?.id ?? fallback?.defaultModel ?? finalModels[0]?.id ?? ''),
      defaultEffort: String(raw.defaultEffort ?? finalEfforts.find(e => e.default)?.id ?? fallback?.defaultEffort ?? finalEfforts[0]?.id ?? ''),
      commands: Array.isArray(raw.commands) ? (raw.commands as unknown[]).map(c => typeof c === 'string' ? { name: c } : c as { name: string; description?: string }).filter(c => c?.name) : [],
      capabilities: capabilitiesOf(raw.capabilities),
    }
  })
}
const usable = (agent: AgentInfo) => agentChoice(agent).enabled
export const initialAgent = (agents: AgentInfo[], preferred?: string | null) =>
  agents.find(a => a.id === preferred && usable(a))?.id ?? agents.find(usable)?.id ?? agents[0]?.id ?? 'claude'
export const pickChoice = (items: Choice[], ...wanted: (string | null | undefined)[]) => wanted.find(id => id && items.some(item => item.id === id)) ?? items[0]?.id ?? ''

// ---------- estado da sessão ----------
// Telas novas usam sessionSituation() e <SituationChip>; describe() fica para as que ainda leem os campos antigos.
export interface StateInfo { tone: Tone; label: string; since?: number; at?: number; badge?: string; phase?: string }
const phases: Record<string, string> = { starting: 'Iniciando', thinking: 'Pensando', tool: 'Executando', writing: 'Escrevendo' }
export const activityLabel = (activity: { phase: string; label?: string }) =>
  (phases[activity.phase] ?? 'Trabalhando') + (activity.phase === 'tool' && activity.label ? ' · ' + activity.label : '…')

export function describe(session: Session, waiting: boolean, activity = session.activity, now = Date.now()): StateInfo {
  if (waiting || session.status === 'aguardando') return { tone: 'warn', label: 'Aguardando você', badge: 'Precisa de você' }
  if (activity) return { tone: 'busy', phase: activity.phase, since: activity.since, label: activityLabel(activity) }
  if (session.status === 'em execução') return { tone: 'busy', since: session.started ?? session.updated, label: 'Trabalhando…' }
  if (session.status === 'ativa fora do OTG') {
    return session.live === 'busy' ? { tone: 'busy', label: 'Trabalhando no terminal do PC' } : { tone: 'live', label: 'Aberta no terminal do PC' }
  }
  const at = session.finished ?? session.answered ?? session.updated
  const suffix = at ? ' ' + when(at) : ''
  if (session.status === 'erro') return { tone: 'error', label: 'Falhou' + suffix, at }
  if (session.status === 'interrompida') return { tone: 'idle', label: 'Interrompida' + suffix, at }
  if (session.status === 'pronta') {
    const answered = session.finished ?? session.answered
    const text = answered ? (dayKey(answered) === dayKey(Date.now()) ? clock(answered) : when(answered)) : ''
    return { tone: 'done', badge: 'Concluída', label: session.finished && now - session.finished < 120_000 ? 'agora · ' + text : text, at: answered }
  }
  return { tone: 'idle', label: session.updated ? 'Última atividade ' + when(session.updated) : 'Histórico do PC', at: session.updated }
}
export const busy = (session: Session) => Boolean(session.activity) || session.status === 'em execução' || session.live === 'busy'

/**
 * Como uma mensagem chega à conversa:
 * - hook: pertence ao terminal; só dá para responder permissões e perguntas;
 * - fork: Claude aberto no terminal; enviar cria uma cópia;
 * - resume: histórico do PC; enviar continua pelo OTG;
 * - message: conversa do próprio OTG.
 */
export type SendMode = 'hook' | 'fork' | 'resume' | 'blocked' | 'message'
export function sendMode(session: Session): SendMode {
  if (session.hook) return 'hook'
  if (!session.external) return 'message'
  if (session.status === 'ativa fora do OTG') return session.agent === 'claude' ? 'fork' : 'blocked'
  return 'resume'
}
