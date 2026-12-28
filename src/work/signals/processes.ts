import type { Busy } from '../../../shared/work.ts'
import { run, which } from '../../system/exec.ts'
import { agentsOpen, container, mine, movedBy, startedAt, ticksOf, waitsForAnother, type Running } from '../programs.ts'
import type { Signal } from '../signal.ts'
import { createJobs, isForeign, SCHEDULER } from '../units.ts'

/** The average is of the last ten minutes. Two looks closer than SURE_MS say nothing: whoever asks many times in a row does not change the answer. */
const WINDOW_MS = 10 * 60_000, SURE_MS = 10_000, HUNDREDTHS = 100
/** Of what cannot be measured, a job that lasts more than this is work. */
const LONG_MS = 60_000
/** On the average of the last minutes: a quarter of a core, 1 MB of disk or 100 KB of network each second. A compilation, a copy or a download passes, an editor that is only open does not. */
const HEAVY = { cpu: 0.25, disk: 1024 * 1024, net: 100 * 1024 }
type Use = keyof typeof HEAVY
const USING = 'Programa em uso: {{name}}', MOVING = 'Programa lendo ou gravando dados: {{name}}'
const WORDS: Record<Use, string> = { cpu: USING, disk: 'Programa lendo ou gravando no disco: {{name}}', net: 'Programa usando a rede: {{name}}' }

/** What passed so far in each connection, by program. What is only inside this machine is not the network. Undefined where nobody can tell. */
async function traffic(): Promise<Map<string, { pid: number; bytes: number }> | undefined> {
  const program = which('ss')
  if (!program) return
  const { code, out } = await run(program, ['-Htnpi', 'state', 'established'])
  if (code !== 0) throw new Error('ss')
  const found = new Map<string, { pid: number; bytes: number }>()
  // Each connection is a line, and what is known of it comes in the next one, which begins with a space.
  for (const text of out.split(/\n(?=\S)/)) {
    const [, from, to] = /^\d+\s+\d+\s+(\S+)\s+(\S+)/.exec(text.trim()) ?? [], pid = Number(/pid=(\d+)/.exec(text)?.[1])
    if (!from || !to || !pid || /^(?:127\.|\[?::1\]?:|\[?::ffff:127\.)/.test(to)) continue
    found.set(from + ' ' + to + ' ' + pid, { pid, bytes: Number(/bytes_sent:(\d+)/.exec(text)?.[1] ?? 0) + Number(/bytes_received:(\d+)/.exec(text)?.[1] ?? 0) })
  }
  return found
}

/**
 * What works outside the panel: a long script, a compilation in a tmux of their own, a copy by cron, what an agent left downloading. A service that is
 * always on has its own signal, and does not hold the machine; a server of development, too.
 */
export function processes(now = () => performance.now()): Signal {
  type Sample = { at: number } & Record<Use, number>
  type Seen = { began: number; /** What passed by the network since it is known. */ net: number; samples: Sample[] }
  const jobs = createJobs()
  let seen = new Map<number, Seen>(), wires: Awaited<ReturnType<typeof traffic>>
  return {
    everyMs: 60_000, failed: { text: 'Não deu para conferir os programas em execução.' },
    async read({ activity }) {
      const lines = await traffic(), flow = new Map<number, number>()
      if (wires && lines) for (const [key, { pid, bytes }] of lines) flow.set(pid, (flow.get(pid) ?? 0) + Math.max(0, bytes - (wires.get(key)?.bytes ?? 0)))
      wires = lines
      const next: typeof seen = new Map(), at = now(), found: { item: Running; text: string; name: string; since: number }[] = [], blind: typeof found = []
      const all = mine({ servers: activity().servers.flatMap(({ pid }) => pid ?? []), agents: agentsOpen().map(({ pid }) => pid) })
      for (const item of all) {
        const { pid, name } = item, ticks = ticksOf(pid), began = startedAt(pid), moved = movedBy(pid), old = seen.get(pid), told = container(item)
        if (ticks === undefined || began === undefined) continue
        const same = old?.began === began ? old : undefined, age = Date.now() - began
        // Where nobody tells of the connections, what it reads and writes by any way stands for them.
        const net = lines ? (same?.net ?? 0) + (flow.get(pid) ?? 0) : moved?.all ?? 0, one: Sample = { at, cpu: ticks / HUNDREDTHS, disk: moved?.disk ?? 0, net }
        // One that began a moment ago is known since its beginning, when it had done nothing.
        const samples = same?.samples ?? (age >= 0 && age <= WINDOW_MS ? [{ at: at - age, cpu: 0, disk: 0, net: 0 }] : []), last = samples.at(-1)
        const kept = !last || at - last.at >= SURE_MS ? [...samples, one] : samples, inTime = kept.filter(sample => at - sample.at <= WINDOW_MS)
        // After a long time without looking, the last look is still the best that is known.
        const window = inTime.length > 1 || kept.length < 2 ? inTime : kept.slice(-2), first = window[0], seconds = first ? (at - first.at) / 1000 : 0
        next.set(pid, { began, net, samples: window })
        const use = seconds * 1000 >= SURE_MS ? (Object.keys(HEAVY) as Use[]).find(use => (one[use] - first![use]) / seconds >= HEAVY[use]) : undefined
        if (use) found.push({ item, text: use === 'net' && !lines ? MOVING : WORDS[use], name, since: began })
        else if (told) found.push({ item, text: USING, name: told, since: began })
        // The system does not say what the program of another user reads and writes, so a job of theirs counts for as long as it lasts.
        else if (!moved && item.unit && !isForeign(item.unit) && !SCHEDULER.test(name) && age >= LONG_MS && !waitsForAnother(pid)) blind.push({ item, text: USING, name, since: began })
      }
      seen = next
      const units = all.flatMap(({ unit }) => unit ?? []), waiting = [...found, ...blind]
      jobs.keep(units)
      await jobs.learn(waiting.flatMap(({ item }) => item.unit ?? []))
      return waiting.filter(({ item: { unit } }) => !unit || jobs.is(unit)).map(({ text, name, since }): Busy => ({ kind: 'process', what: { text, params: { name: name.slice(0, 40) } }, project: null, since }))
    },
  }
}
