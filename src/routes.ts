import { OPERATIONS, type Capability, type MachineRole, type OpRule, type Principal, type RouteRule, type Rule } from '../shared/contract.ts'
import { HttpError, type Data, type Reply } from './common.ts'
import { isHub, ofProject } from './github/hub.ts'

/** The route tables of the contract, read the same way by the relay and by the host. */
export type Match = { key: string; params: Record<string, string>; rule: RouteRule }
type Pattern = { key: string; method: string; parts: string[]; rule: RouteRule }

const PART = /^[a-z0-9][a-z0-9._-]{0,127}$/i
/** A token is drawn, and one in 32 starts with "-" or "_". */
const SHAPES: Record<string, RegExp> = { ':cursor': /^\d{1,10}$/, ':token': /^[a-z0-9_-]{1,128}$/i }
const patterns = new WeakMap<object, Pattern[]>()

function patternsOf(table: Record<string, RouteRule>): Pattern[] {
  let found = patterns.get(table)
  if (!found) {
    found = Object.entries(table).map(([key, rule]) => {
      const [method, path] = key.split(' ')
      return { key, method, parts: path.split('/'), rule }
    })
    patterns.set(table, found)
  }
  return found
}

/** `path` comes without the common start of the table, as in "sessions/abc". What is not in the table does not exist. */
export function matchRoute(table: Record<string, RouteRule>, method: string, path: string): Match | undefined {
  const parts = path.split('/')
  for (const pattern of patternsOf(table)) {
    if (pattern.method !== method || pattern.parts.length !== parts.length) continue
    const params: Record<string, string> = {}
    const same = pattern.parts.every((part, index) => {
      if (!part.startsWith(':')) return part === parts[index]
      params[part.slice(1)] = parts[index]
      return (SHAPES[part] ?? PART).test(parts[index])
    })
    if (same) return { key: pattern.key, params, rule: pattern.rule }
  }
}

/** The rule of the action asked in the body; an action out of the list does not exist either. */
export function ruleFor(rule: RouteRule, body: Data | undefined): Rule | undefined {
  if (!('actions' in rule)) return rule
  const action = String(body?.action ?? '')
  return Object.hasOwn(rule.actions, action) ? rule.actions[action] : undefined
}

export function operationRule(op: unknown): OpRule | undefined {
  return typeof op === 'string' && Object.hasOwn(OPERATIONS, op) ? OPERATIONS[op as keyof typeof OPERATIONS] : undefined
}

/** Boards belong to the GitHub account of the machine and reach every repository of it, also when the request names a project. The issues of a project are of the project. */
export const accountBoard = (body: Data | undefined) => ['boards', 'cards', 'move', 'draft'].includes(String(body?.action)) || (isHub(body?.action) && !(body!.project !== undefined && ofProject(body!.action)))
export const BOARD_NEEDS_ALL = 'Os quadros são da conta do GitHub desta máquina e pedem acesso à máquina inteira.'

/** The reason a machine gives for what its host.json closes. The relay reads it, to refuse what would only fail there. */
export const LOCKED_HERE = 'Travado no host.json desta máquina.'
/** What the relay says of a feature that a machine does not know yet. By it, its routes answer that the machine is outdated. */
export const OLDER_HERE = 'Atualize o OTG desta máquina.'

export const HOUR_MS = 3_600_000
/** The confirmation of an hour slides while in use, up to this limit. */
export const CONFIRM_LIMIT_MS = 8 * HOUR_MS
export const FRESH_MS = 5 * 60_000
/** How far ahead of this clock the time of a password may be: two clocks are never the same. */
const AHEAD_MS = 60_000
/** Whether a password typed at that time still counts. A time in the future comes from a wrong clock and would never expire, so it counts as none. */
export const confirmedWithin = (at: number | undefined, limitMs: number, now = Date.now()) => at !== undefined && at - now <= AHEAD_MS && now - at <= limitMs

export const unknownRoute = () => new HttpError(404, 'Operação desconhecida.')
export const pairedOnly = () => new HttpError(403, 'Este aparelho só alcança a máquina em que foi criado. Entre com a senha do console para fazer isto.')
export const needsPassword = (rule: Rule) => new HttpError(403, rule.lock === 'terminal'
  ? 'O terminal não está liberado para este aparelho. Confirme a senha do console para usar.' : 'Confirme a senha do console para continuar.',
{ elevate: true, ...(rule.elevate === 'fresh' ? { fresh: true } : {}) })
/**
 * Deploy marks a machine as production, and that mark only leaves by an act of its own: a password typed now and the name of the machine.
 * It stands where the relay keeps the role and where the machine keeps its own.
 */
export function leavingDeploy(machine: { name: string; role: MachineRole }, body: Data, fresh: () => boolean) {
  if (machine.role !== 'deploy' || body.role === undefined || body.role === 'deploy') return
  if (body.confirm !== machine.name) throw new HttpError(400, 'O nome digitado não é o do alvo. Nada foi feito.')
  if (!fresh()) throw needsPassword({ can: null, elevate: 'fresh' })
}
/** What this version does not have yet: the screen explains it and offers the update. */
export const outdated = (what = 'Esta máquina roda um OTG que ainda não tem isto. Atualize o OTG dela.'): Reply => ({ status: 501, body: { error: what, outdated: true } })

/** Nothing to update: this version is the newest that knows the route, so the screen says that it is not there, and why. */
export const unavailable = (what = 'Esta versão do OTG ainda não tem isto.'): Reply => ({ status: 501, body: { error: what } })

export function requireCapability(who: Pick<Principal, 'can'>, capability: Capability | null) {
  if (capability && !who.can.includes(capability)) throw new HttpError(403, 'Seu acesso não permite isto. Peça a um administrador.', { capability })
}