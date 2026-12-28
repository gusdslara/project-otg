import type { Plan, Principal, Text } from '../../shared/contract.ts'
import type { HostContext } from '../modules.ts'
import { detachedTask } from './detached.ts'
import { distro, type Distro } from './distro.ts'
import { copyable, effectsOf } from './effects.ts'
import { follow, OpError, written, type Command } from './exec.ts'
import { helperOf } from './helper.ts'
import { text, type OpHandle } from './operation.ts'
import { timing } from './places.ts'

type Draft = Pick<Plan, 'title' | 'steps' | 'commands' | 'effects' | 'confirm' | 'blocked'>
/**
 * The plan of a change made by the helper. With it, the command is the one that will run; without it, the ones of this system, to copy.
 * `refused` comes before the lack of the helper: installing it would not solve it.
 */
export async function rootPlan(context: HostContext, who: Principal, verb: string[], { copy, refused, effects = {}, ...draft }: Pick<Draft, 'title' | 'steps' | 'confirm'> & { copy: Command[] | string[]; refused?: Text; effects?: Parameters<typeof effectsOf>[2] }): Promise<Draft> {
  const blocked = refused ?? await helperOf(context).missing()
  const manual = copy.map(item => typeof item === 'string' ? item : copyable([item])[0])
  return { ...draft, commands: blocked ? manual : [written(helperOf(context).command(...verb))], effects: effectsOf(context, who, effects), ...(blocked ? { blocked } : {}) }
}
export const byHelper = (task: OpHandle, context: HostContext, verb: string[], input?: string) => follow(task, { ...helperOf(context).command(...verb), ...(input === undefined ? {} : { input }) }, { root: true })
/**
 * The same for what takes long, such as installing a package: it goes on outside of this service, and the host that comes after a restart
 * keeps the turn of the others, follows it and tells how it ended. For the only step of an operation, and without secrets.
 */
export async function lasting(task: OpHandle, context: HostContext, verb: string[]) {
  const outside = detachedTask(context.stateDir, task.id)
  await task.firm(() => outside.launch(helperOf(context).command(...verb)))
  await outside.watch(task, timing.taskMs - 30_000)
}

export const unknownSystem = (system: Distro = distro()): Text | undefined => system.family === 'unknown' ? text('Ainda não sei administrar o {{system}}. Peça a uma IA em uma conversa geral.', { system: system.name }) : undefined

/**
 * Something that could lock everybody out. The helper already set the way back before the change; here the person says that the machine is
 * still within reach. Closing the screen, losing the connection or stopping the OTG leave the machine as it was.
 */
export async function untilKept(task: OpHandle, context: HostContext, step: number, apply: () => Promise<string>) {
  const output = await apply()
  const id = /^id=([a-f0-9]{12})$/m.exec(output)?.[1], until = Number(/^until=(\d+)$/m.exec(output)?.[1]) * 1000
  if (!id) throw new Error('O ajudante não disse como desfazer.')
  task.step(step, 'running')
  // A little before the machine does it, so that "keep" is never too late.
  const answer = await task.ask({ kind: 'keep', until: Math.min(until || Infinity, Date.now() + timing.keepMs) - 2000 })
  if (answer === 'keep') { await byHelper(task, context, ['keep', id]); return }
  try { await byHelper(task, context, ['undo', id]) } catch (error) {
    // Nobody said "keep", so when the helper finds nothing to undo the timer of the machine got there first.
    if (!(error instanceof OpError && /já foi confirmada ou desfeita/.test(error.message))) throw new OpError('A volta não terminou, e a máquina pode ter ficado com a mudança. Confira no terminal dela.')
  }
  throw new OpError(answer === 'undo' ? 'Desfeito a pedido. A máquina voltou como estava.' : 'Ninguém confirmou em 60 s. A máquina voltou como estava.')
}
