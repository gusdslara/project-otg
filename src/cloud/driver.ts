import type { CostSource } from '../../shared/finance.ts'
import type { CloudAbility, CloudEvent, CloudInstance, CloudMetrics, CloudProblem, CloudSnapshot } from '../../shared/cloud.ts'
import type { PowerAction } from '../../shared/power.ts'
import { HttpError } from '../common.ts'

/** What the provider lets be done, besides turning on and off. */
export interface CloudAbilities {
  /** Whether a stopped machine goes on being charged: nothing of it, its disks and fixed address, or the whole plan. */
  billsWhenStopped: 'no' | 'partly' | 'all'
  /** The restart of this provider turns on a machine that is stopped. */
  restartStartsStopped: boolean
  /** forced: like pulling the plug, so the system has to be shut down from the inside first. */
  restart: 'clean' | 'forced'
  /** live-only: the text goes away when the machine stops, so it is read before. */
  console: 'none' | 'live-only' | 'kept'
  metrics: boolean
  snapshots: 'none' | 'single' | 'many'
  /** check() asks the provider whether the key may do each thing. Without it, what it says of start is not a proof. */
  rehearses?: true
}

/** from and to are days, both included, of the same month. */
export interface CostPeriod { month: string; from: string; to: string }
/**
 * amount goes as the provider wrote it, with every decimal place. uid: the machine it is of; without it, it is of the account. whose: a summary of the
 * account there, for the same one connected twice to count once. tag: the name that says whose it is, for who knows a machine with it.
 */
export interface CostRow { uid?: string; whose: string; tag?: string; service?: string; amount: string | number; currency: string }
/** cents is of a month. renewal: what it becomes, when it changes. plan: what this machine pays; list: the table of the provider, on all the time. */
export interface CostPrice { uid: string; kind: 'plan' | 'list'; currency: string; cents: number; renewal?: number; renews?: string }

/**
 * One provider, in a file of its own. It only calls what is in its closed list of methods and paths, over https and in its own domain.
 * A reading is tried again; an action never is: the state is read again and whoever asked decides. What the provider answers and we do not
 * know is "unknown", never on nor off.
 */
export interface CloudDriver {
  abilities: CloudAbilities
  /** Reads with the credential, to know that it works and what it reaches: in general, or in one machine. Changes nothing. */
  check(ref?: string): Promise<{ account: string; can: Record<CloudAbility, boolean | 'unknown'> }>
  /** failed: the regions or parts that did not answer, without hiding the rest. */
  list(): Promise<{ items: CloudInstance[]; failed: { where: string; reason: string }[] }>
  get(ref: string): Promise<CloudInstance>
  /** id: the one of the action, which the provider gets as the key of repetition where it has one. Already as asked: success, without calling, and `already` says so. */
  act(ref: string, action: PowerAction, id: string): Promise<{ follow?: string; already?: true }>
  /** How an action goes, where the provider follows it by an id. The state of the machine still has the last word. no-capacity: it took the request, and only later said there was no room. */
  followed?(ref: string, follow: string): Promise<'running' | 'ok' | 'failed' | 'no-capacity'>
  console(ref: string): Promise<{ text: string; at?: number; cut?: boolean } | { missing: string }>
  history?(ref: string): Promise<CloudEvent[]>
  metrics?(ref: string): Promise<CloudMetrics>
  /** The bills this key reads, each one as in `whose`. It works also for who may not read the cost. */
  bills?(): Promise<string[]>
  /** What a period cost there, read to the last page or not at all. refs: the machines of the panel linked to this account. */
  costs?(period: CostPeriod, refs: string[]): Promise<{ source: CostSource; rows: CostRow[] }>
  /** What it would charge for a whole month of each machine. A suggestion, never a measure. */
  prices?(): Promise<CostPrice[]>
  snapshots?: { list(ref: string): Promise<CloudSnapshot[]>; create(ref: string, name: string): Promise<void> }
}

/** What the person reads, and the status of our answer. Never 401: that one ends a login, and here it was the key of a provider that was refused. */
export const PROBLEMS: Record<CloudProblem, [number, string]> = {
  credential: [409, 'O provedor recusou a chave desta conta. Troque a chave em Provedor.'],
  denied: [409, 'A chave desta conta não tem permissão para isto no provedor.'],
  'not-found': [404, 'O provedor não achou o que foi pedido.'],
  'wrong-state': [409, 'O provedor não aceita isto no estado atual.'],
  'no-capacity': [409, 'O provedor está sem vaga para ligar esta máquina agora. Tente de novo em alguns minutos.'],
  busy: [409, 'O provedor ainda está terminando outra ação nesta máquina.'],
  'too-many': [429, 'Muitos pedidos a este provedor em pouco tempo. Espere um minuto.'],
  protected: [409, 'Uma trava do provedor protege esta máquina.'],
  clock: [409, 'O relógio da máquina do painel está errado, e o provedor recusa os pedidos dela.'],
  unreachable: [502, 'O provedor não respondeu. Tente de novo em alguns minutos.'],
}

/**
 * What went wrong at the provider, in a code of ours, with a sentence of ours. `said` is its text, already masked, and only goes to who takes care
 * of the machines. "unreachable" is the only one that says nothing about what happened there: the request may have been obeyed.
 */
export class CloudFailure extends HttpError {
  readonly problem: CloudProblem
  readonly said?: string
  /** The status the provider answered with, for who has to tell a 409 from a 422. */
  readonly code?: number
  /** Whole seconds, when it said how long to wait. */
  readonly retryAfter?: number
  /** The name the provider gives to the error, for the few cases that only it tells apart. */
  readonly tag?: string
  constructor(problem: CloudProblem, said?: string, { code, retryAfter, tag }: { code?: number; retryAfter?: number; tag?: string } = {}) {
    super(PROBLEMS[problem][0], PROBLEMS[problem][1], { problem, ...(retryAfter ? { retryAfter } : {}) })
    Object.assign(this, { problem, said, code, retryAfter, tag })
    this.problem = problem
  }
}
