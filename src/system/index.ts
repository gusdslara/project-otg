import { HttpError, reply, type Data } from '../common.ts'
import type { HostModule, ModuleFactory } from '../modules.ts'
import type { TaskInput } from '../../shared/contract.ts'
import { catalog } from './catalog.ts'
import { toolsOf } from '../tools/state.ts'
import { bootMark, detachedTask, sameBoot } from './detached.ts'
import { distro } from './distro.ts'
import { OpError } from './exec.ts'
import { createHelper } from './helper.ts'
import { timing } from './places.ts'
import { createMender } from './mender.ts'
import { createPlans } from './plans.ts'
import { createSecurity } from './security.ts'
import { createSsh } from './ssh.ts'
import { createTasks } from './tasks.ts'

/** Operations, tasks, security and the machines reached by ssh. */
export const systemModule: ModuleFactory = (context): HostModule => {
  const helper = createHelper(), tasks = createTasks(context), security = createSecurity(context), ssh = createSsh(context), plans = createPlans(context, tasks, catalog)
  context.services.helper = helper
  const mender = createMender(context, plans)
  context.services.care = mender
  context.services.tasks = { start: tasks.start, list: () => tasks.list() }
  const body = (data: Data | undefined) => data ?? {}
  return {
    routes: {
      'GET machine/security': async call => reply(await security.check(call.principal)),
      'POST ops': async call => {
        const data = body(call.body)
        if (data.action === 'plan') return reply(await plans.plan(data, call.principal) as unknown as Data)
        const task = await plans.run(data, call.principal, { ip: call.principal.ip ?? call.ip, requestId: call.requestId })
        security.forget()
        return reply(task as unknown as Data, 202)
      },
      'GET tasks': call => reply({ items: tasks.list(call.principal) }),
      'GET tasks/:id': call => reply(tasks.detail(call.params.id, call.principal) as unknown as Data),
      'POST tasks/:id': call => reply(tasks.act(call.params.id, body(call.body) as TaskInput, call.principal) as unknown as Data),
      'GET ssh': () => reply(ssh.list()),
      'POST ssh': async call => {
        const data = body(call.body)
        if (data.action === 'probe') return reply(await ssh.probe(data) as unknown as Data)
        if (data.action === 'save') return reply(await ssh.save(data))
        if (data.action === 'remove') return reply(ssh.remove(data))
        throw new HttpError(404, 'Operação desconhecida.')
      },
    },
    start() {
      mender.start()
      helper.seen()
      tasks.recover(task => {
        const outside = detachedTask(context.stateDir, task.id)
        if (!outside.exists()) return undefined
        // It still holds the turn: another operation of the system waits for it, as before the restart.
        if (task.op !== 'machine.reboot') return handle => handle.turn(() => outside.watch(handle, task.op === 'otg.update' ? undefined : timing.taskMs - 30_000)).finally(() => toolsOf(context).changed())
        return async () => {
          const again = !sameBoot(outside.startedOn(), bootMark())
          outside.end()
          if (!again) throw new OpError('O OTG reiniciou, mas a máquina não. Confira no terminal dela.')
        }
      })
    },
    close() { mender.close(); tasks.close() },
    operation: plans.operation,
    features() {
      const level = helper.seen(), system = distro()
      const missing = (what: string) => ({ ready: false as const, reason: what })
      return {
        ops: { ready: true }, updates: system.family === 'unknown' ? missing('Ainda não sei conferir as atualizações deste sistema.') : { ready: true },
        inspect: level === 'none' ? missing('A leitura com root não foi liberada nesta máquina.') : { ready: true },
        admin: level === 'full' ? { ready: true } : missing(level === 'read' ? 'O ajudante com root desta máquina só pode ler.' : 'Falta o ajudante com root nesta máquina.'),
      }
    },
  }
}
