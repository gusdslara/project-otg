import { randomBytes } from 'node:crypto'
import { reaches, type Principal, type Task, type TaskDetail, type TaskInput, type Text } from '../../shared/contract.ts'
import { HttpError, string, type Data } from '../common.ts'
import { mask } from '../kanban/text.ts'
import { isLocal, type HostContext, type TaskService } from '../modules.ts'
import { OpError } from './exec.ts'
import type { OpHandle } from './operation.ts'
import { timing } from './places.ts'
import { STOPPING } from '../work/stopping.ts'

const LINES = 400
const RESTARTED = 'O OTG reiniciou no meio. O que já tinha começado pode ter continuado na máquina: confira.'

type Asks = NonNullable<Task['asks']>
type Live = {
  task: Task; lines: string[]; rest: string; fresh: string; secrets: string[]; cancel: AbortController; firm: number
  answer?: (text: string | undefined) => void; telling?: NodeJS.Timeout; saved: number; over: boolean; clock?: ReturnType<typeof stopwatch>
}
type Start = Parameters<TaskService['start']>[0] & { id?: string; secrets?: string[] }

/** The time limit of a task. Waiting for the turn of another one does not count. */
function stopwatch(limitMs: number, late: () => void) {
  let left = limitMs, since = 0, timer: NodeJS.Timeout | undefined
  return {
    go() { since = Date.now(); timer = setTimeout(late, Math.max(0, left)); timer.unref() },
    hold() { if (timer) left -= Date.now() - since; clearTimeout(timer); timer = undefined },
  }
}

/** The colours and the moves of the cursor mean nothing outside a terminal. */
const plain = (text: string) => text.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[\[(][0-9;?]*[ -/]*[@-~]|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')

/**
 * What runs longer than a request. Everything is written in the table "tasks", which is also the record of what was done on this machine.
 * `resume` gives the work back to a task that runs outside the service and was still going when this one started.
 */
export function createTasks({ db, machine, publish, services }: Pick<HostContext, 'db' | 'machine' | 'publish' | 'services'>) {
  const live = new Map<string, Live>()
  let line: Promise<unknown> = Promise.resolve(), waiting = 0, closed = false

  const save = db.prepare('UPDATE tasks SET state = ?, steps = ?, output = ?, error = ?, ended = ? WHERE id = ?')
  /** Kept among the parameters, so an older version still opens the same database. */
  const sessionOf = (row: Data): string | undefined => row.op === 'project.clone' ? JSON.parse(row.params).session : undefined
  const read = (row: Data): Task => ({
    id: row.id, op: row.op, machine: machine().id, owner: row.owner ?? null, title: JSON.parse(row.title), state: row.state, steps: JSON.parse(row.steps),
    startedAt: row.started, ...(row.ended ? { endedAt: row.ended } : {}), ...(row.error ? { error: JSON.parse(row.error) } : {}), ...(sessionOf(row) ? { session: sessionOf(row) } : {}),
  })
  const shown = (task: Task): Task => structuredClone(task)
  const outputOf = (one: Live) => one.lines.join('\n') + (one.lines.length ? '\n' : '')

  function keep(one: Live) {
    if (closed) return
    one.saved = Date.now()
    const { task } = one
    save.run(task.state, JSON.stringify(task.steps), outputOf(one), task.error ? JSON.stringify(task.error) : null, task.endedAt ?? null, task.id)
  }
  function tell(one: Live) {
    if (closed) return
    keep(one)
    publish('task', { task: shown(one.task) }, { owner: one.task.owner })
  }
  function speak(one: Live) {
    clearTimeout(one.telling)
    one.telling = undefined
    if (!one.fresh || closed) return
    publish('task.output', { id: one.task.id, text: one.fresh }, { owner: one.task.owner })
    one.fresh = ''
    if (Date.now() - one.saved > 2000) keep(one)
  }
  const clean = (one: Live, value: string) => mask(one.secrets.reduce((text, secret) => text.replaceAll(secret, '[segredo]'), plain(value)), one.secrets)
  /** Only whole lines go out: a secret cut in two would not be recognised. */
  function hear(one: Live, value: string, end = false) {
    if (one.over && !end) return
    const parts = (one.rest + value).split(/\r\n|\n|\r/)
    one.rest = end ? '' : (parts.pop() ?? '').slice(-20_000)
    const lines = parts.filter(part => part.trim()).map(part => clean(one, part).slice(0, 4000))
    if (!lines.length) return
    one.lines.push(...lines)
    if (one.lines.length > LINES) one.lines.splice(0, one.lines.length - LINES)
    one.fresh = (one.fresh + lines.join('\n') + '\n').slice(-100_000)
    one.telling ??= setTimeout(() => speak(one), 250)
  }

  function finish(one: Live, state: Task['state'], error?: Text) {
    if (one.over) return
    hear(one, '', true)
    speak(one)
    one.over = true
    one.answer?.(undefined)
    const { task } = one
    task.state = state
    task.endedAt = Date.now()
    delete task.asks
    if (error) task.error = error
    for (const step of task.steps) if (state === 'done') step.state = 'done'; else if (step.state === 'running') step.state = 'failed'
    tell(one)
  }

  function handleOf(one: Live): OpHandle {
    const { task } = one
    const change = (state: Task['state']) => { if (!one.over && task.state !== state) { task.state = state; tell(one) } }
    return {
      id: task.id, signal: one.cancel.signal, clean: value => clean(one, value),
      step(index, state) {
        if (one.over || !task.steps[index]) return
        // Whoever goes on to a step has ended the ones before it.
        for (const step of task.steps.slice(0, index)) if (step.state === 'running' || step.state === 'pending') step.state = 'done'
        task.steps[index].state = state
        tell(one)
      },
      output: value => hear(one, value),
      began(session) { task.session = session; db.prepare("UPDATE tasks SET params = json_set(params, '$.session', ?) WHERE id = ?").run(session, task.id); tell(one) },
      async ask(asks: Asks) {
        if (one.over || one.cancel.signal.aborted) return undefined
        const reply = Promise.withResolvers<string | undefined>()
        const timer = asks.kind === 'keep' ? setTimeout(() => reply.resolve(undefined), Math.max(0, asks.until - Date.now())) : undefined
        timer?.unref()
        one.answer = reply.resolve
        Object.assign(task, { asks, state: 'waiting' })
        tell(one)
        try { return await reply.promise } finally {
          clearTimeout(timer)
          one.answer = undefined
          delete task.asks
          if (!one.over) change('running')
        }
      },
      others: () => [...live.values()].filter(other => other !== one && !other.over).map(other => shown(other.task)),
      async firm(work) { one.firm++; try { return await work() } finally { one.firm-- } },
      async turn(work) {
        const before = line, mine = Promise.withResolvers<void>()
        line = mine.promise
        waiting++
        try {
          if (waiting > 1) change('waiting')
          one.clock?.hold()
          await before
          if (one.cancel.signal.aborted) throw new OpError('Cancelada.')
          // It waited for its turn, and meanwhile the machine began to turn off.
          if (task.op !== 'machine.reboot' && services.work?.leaving()) throw new OpError(STOPPING)
          one.clock?.go()
          change('running')
          return await work()
        } finally { waiting--; mine.resolve() }
      },
    }
  }

  function begin(one: Live, work: (handle: OpHandle) => Promise<void>, { alone, limitMs = timing.taskMs }: Pick<Start, 'alone' | 'limitMs'>) {
    live.set(one.task.id, one)
    const handle = handleOf(one)
    const clock = one.clock = stopwatch(limitMs, () => { finish(one, 'failed', { text: 'Passou do tempo máximo de {{minutes}} min.', params: { minutes: Math.round(limitMs / 60_000) } }); one.cancel.abort() })
    clock.go()
    void (async () => {
      try {
        await (alone ? handle.turn(() => work(handle)) : work(handle))
        finish(one, 'done')
      } catch (error) {
        const known = error instanceof OpError || error instanceof HttpError
        if (!known && !one.over) console.error('Tarefa:', error instanceof Error ? clean(one, error.message).slice(0, 300) : 'erro desconhecido')
        finish(one, 'failed', error instanceof OpError ? error.text : { text: known ? (error as Error).message : 'A tarefa falhou por um erro interno.' })
      } finally {
        clock.hold()
        clearTimeout(one.telling)
        live.delete(one.task.id)
      }
    })()
  }
  const fresh = (task: Task, secrets: string[] = [], lines: string[] = []): Live => ({ task, lines, rest: '', fresh: '', secrets, cancel: new AbortController(), firm: 0, saved: Date.now(), over: false })

  function start({ id = 't-' + randomBytes(8).toString('hex'), op, title, steps, who, ip, params = {}, commands = [], secrets, ...options }: Start, work: (handle: OpHandle) => Promise<void>): Task {
    // The restart of the machine is the one that asks for the quiet.
    if (op !== 'machine.reboot' && services.work?.quiet()) throw new HttpError(409, STOPPING)
    const owner = isLocal(who) ? null : who.id
    const task: Task = { id, op, machine: machine().id, owner, title, state: 'running', steps: steps.map(what => ({ what, state: 'pending' })), startedAt: Date.now() }
    db.prepare('INSERT INTO tasks(id, op, title, state, steps, params, commands, owner, ownerName, ip, started) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, op, JSON.stringify(title), task.state, JSON.stringify(task.steps), JSON.stringify(params), JSON.stringify(commands), owner, who.name, ip ?? who.ip ?? null, task.startedAt)
    const one = fresh(task, secrets)
    begin(one, work, options)
    publish('task', { task: shown(task) }, { owner })
    return shown(task)
  }

  /** The person who opened it, or an administrator. For anybody else it does not exist. */
  const mine = (who: Principal, owner: string | null) => who.role === 'admin' || reaches(who, { general: true, owner })
  function rowFor(id: unknown, who: Principal): Data {
    const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(string(id, 'Tarefa', 128)) as Data | undefined
    if (!row || !mine(who, row.owner ?? null)) throw new HttpError(404, 'Tarefa não encontrada.')
    return row
  }

  function act(id: unknown, input: TaskInput, who: Principal): Task {
    const row = rowFor(id, who), one = live.get(row.id)
    if (!one || one.over) throw new HttpError(409, 'Esta tarefa já terminou.')
    const { asks } = one.task
    if (input.action === 'keep' || input.action === 'undo' || (input.action === 'cancel' && asks?.kind === 'keep')) {
      if (asks?.kind !== 'keep' || !one.answer) throw new HttpError(409, 'Esta tarefa não espera confirmação.')
      one.answer(input.action === 'keep' ? 'keep' : 'undo')
    } else if (input.action === 'answer') {
      if (!asks || asks.kind === 'keep' || !one.answer) throw new HttpError(409, 'Esta tarefa não espera resposta.')
      const answer = string(input.text, 'Resposta', 4000).trim()
      if (/[\x00-\x1f\x7f]/.test(answer)) throw new HttpError(400, 'A resposta tem caracteres que não servem aqui.')
      // What is pasted here is a code to sign in.
      if (answer.length >= 6) one.secrets.push(answer)
      one.answer(answer)
    } else {
      if (one.firm) throw new HttpError(409, 'Este passo não pode parar no meio: a máquina ficaria com a mudança pela metade.')
      finish(one, 'cancelled')
      one.cancel.abort()
    }
    return shown(one.task)
  }

  const list = (who?: Principal): Task[] => (db.prepare('SELECT * FROM tasks ORDER BY started DESC LIMIT 100').all() as Data[])
    .filter(row => !who || mine(who, row.owner ?? null)).map(row => shown(live.get(row.id)?.task ?? read(row)))

  return {
    start, act, list,
    detail(id: unknown, who: Principal): TaskDetail {
      const row = rowFor(id, who), one = live.get(row.id)
      return { ...(one ? shown(one.task) : read(row)), output: one ? outputOf(one) : row.output }
    },
    /** What was running when the service stopped. Only what runs outside of it can still be going. */
    recover(resume: (task: Task, params: Data) => ((handle: OpHandle) => Promise<void>) | undefined) {
      for (const row of db.prepare("SELECT * FROM tasks WHERE state IN ('running', 'waiting')").all() as Data[]) {
        const task = read(row), work = resume(task, JSON.parse(row.params))
        // What runs outside tells everything again from its beginning.
        const one = fresh(task, [], work ? [] : String(row.output).split('\n').filter(Boolean))
        if (work) begin(one, work, {})
        else finish(one, 'failed', { text: RESTARTED })
      }
    },
    close() {
      for (const one of live.values()) { speak(one); keep(one) }
      // A change that waits for "keep" is not touched: the machine itself puts it back at the end of the time.
      closed = true
      // What runs outside of the service goes on; only who was following it here stops.
      for (const one of live.values()) one.cancel.abort()
    },
  }
}
export type Tasks = ReturnType<typeof createTasks>
