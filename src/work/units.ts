import { run, which } from '../system/exec.ts'
import type { Unit } from './programs.ts'

/** What the system starts by the clock, or what somebody handed over to it with systemd-run. */
const JOB = /^(cron|crond|cronie|anacron|atd|fcron|dcron|run-.+)\.service$/
/** The scheduler itself is always there, waiting for the hour. */
export const SCHEDULER = /^(cron|crond|anacron|atd|fcron|dcron)$/i
/** Of the OTG: the tasks and the servers of development, that have their own signals. */
const OURS = /^otg-/
const own = () => process.getuid?.()

/** Of somebody else, and only they may ask about it. */
export const isForeign = ({ user }: Unit) => user !== undefined && user !== own()
const keyOf = ({ name, user }: Unit) => (user ?? '') + ' ' + name

/** Tells apart the service that is always on, which does not hold the machine, from the one that does a job and ends: a copy by timer, an import by cron, a training handed to systemd-run. */
export function createJobs() {
  let known = new Map<string, boolean>()
  async function ask(units: Unit[], user: boolean) {
    const program = which('systemctl')
    // Without it there are no timers either, and the name says everything.
    if (!units.length || !program) return
    const { code, out } = await run(program, [...(user ? ['--user'] : []), 'show', '--no-pager', '--property=Id,Type,Transient,TriggeredBy', '--', ...units.map(({ name }) => name)], user && !process.env.XDG_RUNTIME_DIR ? { env: { XDG_RUNTIME_DIR: '/run/user/' + own() } } : {})
    if (code !== 0) throw new Error('systemctl')
    for (const block of out.split(/\n\s*\n/)) {
      const of = (name: string) => new RegExp('^' + name + '=(.*)$', 'm').exec(block)?.[1]?.trim() ?? ''
      if (of('Id')) known.set(keyOf({ name: of('Id'), ...(user ? { user: own()! } : {}) }), of('Type') === 'oneshot' || of('Transient') === 'yes' || /\.timer(\s|$)/.test(of('TriggeredBy')))
    }
  }
  return {
    /** Asks the system about the ones it does not know yet. It throws when the system does not answer: nobody knows then, and that is not "a service". */
    async learn(units: Unit[]) {
      const fresh = [...new Map(units.filter(unit => !known.has(keyOf(unit)) && !isForeign(unit) && !JOB.test(unit.name) && !OURS.test(unit.name)).map(unit => [keyOf(unit), unit])).values()]
      await Promise.all([ask(fresh.filter(({ user }) => user === undefined), false), ask(fresh.filter(({ user }) => user !== undefined), true)])
    },
    /** Of another person's service nobody here can ask, so in doubt it is a job. */
    is: (unit: Unit) => !OURS.test(unit.name) && (JOB.test(unit.name) || isForeign(unit) || known.get(keyOf(unit)) === true),
    /** The ones that ended are forgotten: the same name may come back as something else. */
    keep(units: Unit[]) { const names = new Set(units.map(keyOf)); known = new Map([...known].filter(([key]) => names.has(key))) },
  }
}
