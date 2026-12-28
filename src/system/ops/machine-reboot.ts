import { setTimeout as wait } from 'node:timers/promises'
import type { Busy, BusyKind, StopReply } from '../../../shared/work.ts'
import { bootMark, detachedTask } from '../detached.ts'
import { runningProjects } from '../effects.ts'
import { OpError } from '../exec.ts'
import { fields, invalid, text, type Operation } from '../operation.ts'
import { timing } from '../places.ts'
import { byHelper, rootPlan } from '../root.ts'

/** What a restart cuts and does not come back by itself. Who is in a terminal or by ssh is told in the plan, and holds nothing. */
const CUT = new Set<BusyKind>(['session', 'question', 'card', 'publishing', 'test', 'task', 'upload', 'agent', 'system', 'unknown'])
const RENEW_MS = 30_000

export const machineReboot: Operation<'machine.reboot'> = {
  // Waiting for the conversations does not hold the other operations; only the restart itself takes its turn.
  limitMs: timing.idleMs + 30 * 60_000,
  validate(params) {
    const { when } = fields(params, ['when'])
    if (when !== 'now' && when !== 'idle') throw invalid('quando reiniciar')
    return { when }
  },
  async plan({ when }, context, who) {
    const { name } = context.machine(), publishing = context.services.work?.now()?.busy.some(({ kind }) => kind === 'publishing')
    return rootPlan(context, who, ['reboot'], {
      title: text('Reiniciar {{name}}', { name }), confirm: name, copy: ['sudo reboot'],
      steps: [...(when === 'idle' ? [text('Esperar as sessões e as tarefas terminarem, até 6 h')] : []), text('Reiniciar a máquina'), text('Esperar o OTG voltar')],
      effects: { projects: await runningProjects(context), sessions: when === 'now', notes: [text('Tudo nesta máquina fica fora do ar até ela voltar.'), ...(publishing ? [text('Há uma publicação em andamento. A máquina espera ela terminar.')] : [])] },
    })
  },
  async run({ when }, _secrets, task, context) {
    const from = when === 'idle' ? 1 : 0, end = Date.now() + timing.idleMs, stop = 'reboot-' + task.id, work = context.services.work!
    const cuts = (list: Busy[] | undefined) => !list || list.some(({ kind }) => CUT.has(kind))
    // Another restart that waits is not work: each would wait for the other.
    const busy = () => cuts(work.now()?.busy) || task.others().some(other => other.op !== 'machine.reboot')
    const pause = () => wait(timing.idleStepMs, undefined, { signal: task.signal }).catch(() => {})
    const late = () => { if (Date.now() > end) throw new OpError('O trabalho desta máquina não terminou em 6 h. Ela não reiniciou.') }
    async function calm() {
      if (when === 'now') return
      task.step(0, 'running')
      for (; busy() && !task.signal.aborted; await pause()) late()
    }
    /** The same as when a machine of the cloud is turned off: nothing new begins, and a publication is waited for. False when there is work again. */
    async function restart(): Promise<boolean> {
      const prepare = (): Promise<StopReply> => work.prepare({ id: stop, reason: 'person' })
      let renewing: NodeJS.Timeout | undefined
      try {
        let answer = await prepare()
        if (when === 'idle' && cuts(answer.busy)) return false
        renewing = setInterval(() => { void prepare().catch(() => {}) }, RENEW_MS).unref()
        for (let told = false; !answer.ready; answer = await prepare()) {
          if (!told) task.output('Esperando a publicação terminar.' + '\n')
          told = true
          late()
          await pause()
          if (task.signal.aborted) return true
        }
        return await task.turn(async () => {
          if (when === 'idle' && busy()) return false
          task.step(from, 'running')
          const mark = detachedTask(context.stateDir, task.id)
          mark.begin(bootMark())
          await work.prepare({ id: stop, reason: 'person', sent: true })
          await byHelper(task, context, ['reboot'])
          task.step(from + 1, 'running')
          // This process ends with the machine; the next one finds the mark and closes the task. The wait ends by itself if nothing happens.
          await task.firm(() => wait(timing.detachedMs, undefined, { ref: false }))
          mark.end()
          throw new OpError('A máquina não reiniciou. Confira no terminal dela.')
        })
      } finally { clearInterval(renewing); await work.cancel(stop) }
    }
    do { await calm(); if (task.signal.aborted) return } while (!await restart())
  },
}
