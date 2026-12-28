import { randomBytes } from 'node:crypto'
import { OPERATIONS, type OpId, type Plan, type Principal, type SecretParam, type Task, type Text } from '../../shared/contract.ts'
import { HttpError, string, type Data } from '../common.ts'
import type { HostContext } from '../modules.ts'
import { LOCKED_HERE } from '../routes.ts'
import { STOPPING } from '../work/stopping.ts'
import { OpError } from './exec.ts'
import type { Operation } from './operation.ts'
import { timing } from './places.ts'
import type { Tasks } from './tasks.ts'

type Entry = { plan: Plan; who: string; print: string; request?: string; started?: Promise<Task> }
const KEPT = 200
/** What the person accepted. If any of it is different by the time it runs, it has to be shown again. */
const printOf = ({ commands, confirm, steps, effects }: Pick<Plan, 'commands' | 'confirm' | 'steps' | 'effects'>) =>
  JSON.stringify([commands, confirm, steps, effects.ports?.map(({ port, allowed, docker }) => [port, allowed, docker])])

/** A plan changes nothing, stands for five minutes, for one use and for who asked for it. Only a plan can run. */
export function createPlans(context: HostContext, tasks: Tasks, catalog: { [Id in OpId]: Operation<Id> }) {
  const plans = new Map<string, Entry>()
  const operationOf = (op: OpId) => catalog[op] as unknown as Operation
  const expired = () => new HttpError(409, 'Esta prévia venceu ou já foi usada. Peça outra.')

  async function draft(op: OpId, params: Plan['params'], who: Principal) {
    const made = await operationOf(op).plan(params as never, context, who)
    // The lock stands over everything else. The dispatch is the one that refuses to run.
    return context.locks().ops ? made : { ...made, blocked: { text: LOCKED_HERE } }
  }

  async function plan(data: Data, who: Principal): Promise<Plan> {
    const op = data.op as OpId, params = operationOf(op).validate(data.params ?? {}) as Plan['params']
    const made = await draft(op, params, who)
    const { blocked, confirm, ...rest } = made
    const found: Plan = { id: 'p-' + randomBytes(16).toString('hex'), op, params, machine: context.machine().id, expiresAt: Date.now() + timing.planMs, ...rest, ...(confirm ? { confirm } : {}), ...(blocked ? { blocked } : {}) }
    if (OPERATIONS[op].level === 3 && !confirm && !blocked) throw new Error('Operação de nível 3 sem nome para confirmar: ' + op)
    for (const [id, entry] of plans) if (entry.plan.expiresAt < Date.now() && !entry.started) plans.delete(id)
    if (plans.size >= KEPT) plans.delete(plans.keys().next().value!)
    plans.set(found.id, { plan: found, who: who.id, print: printOf(found) })
    return found
  }

  const unable = ({ text, params }: Text) => new HttpError(422, new OpError(text, params).message)
  async function begin({ plan: { op, params }, print }: Entry, secrets: Partial<Record<SecretParam, string>>, who: Principal, ip?: string): Promise<Task> {
    const operation = operationOf(op), now = await draft(op, params, who)
    if (now.blocked) throw unable(now.blocked)
    if (printOf(now) !== print) throw new HttpError(409, 'A situação da máquina mudou desde a prévia. Confira de novo.')
    return tasks.start({ op, title: now.title, steps: now.steps, who, ip, params, commands: now.commands, secrets: Object.values(secrets), alone: operation.alone, limitMs: operation.limitMs },
      task => operation.run(params as never, secrets as never, task, context, who))
  }

  async function run(data: Data, who: Principal, { ip, requestId }: { ip?: string; requestId?: string }): Promise<Task> {
    const entry = plans.get(string(data.plan, 'Prévia', 64))
    if (!entry || entry.who !== who.id) throw expired()
    // Who lost the answer and asks again gets the same task, and not a second one.
    if (entry.started) { if (requestId && entry.request === requestId) return entry.started; throw expired() }
    const { plan: { op, params, confirm, expiresAt } } = entry
    if (expiresAt < Date.now()) throw expired()
    if (entry.plan.blocked) throw unable(entry.plan.blocked)
    // Said before it is used up: the same plan serves if the machine stays on.
    if (op !== 'machine.reboot' && context.services.work?.quiet()) throw new HttpError(409, STOPPING)
    if (confirm && (typeof data.confirm !== 'string' || data.confirm.trim() !== confirm)) throw new HttpError(400, 'O nome digitado não é o do alvo. Nada foi feito.')
    const secrets: Partial<Record<SecretParam, string>> = {}
    for (const [name, pattern] of Object.entries(operationOf(op).secrets?.(params as never) ?? {}) as [SecretParam, RegExp][]) {
      const value = typeof data[name] === 'string' ? data[name].trim() : ''
      // The value never goes in the answer.
      if (!pattern.test(value)) throw new HttpError(400, name === 'key' ? 'A chave não tem o formato esperado.' : 'O código de ativação não tem o formato esperado.')
      secrets[name] = value
    }
    entry.request = requestId
    entry.started = begin(entry, secrets, who, ip)
    entry.started.catch(() => {})
    return entry.started
  }
  return { plan, run, operation: (id: string): OpId | undefined => plans.get(id)?.plan.op }
}
