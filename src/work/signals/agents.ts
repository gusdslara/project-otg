import type { Busy } from '../../../shared/work.ts'
import { agentsOpen, startedAt, treeTicks } from '../programs.ts'
import type { Signal } from '../signal.ts'

/** One that waits for its person spends about 0.3% of a core to blink, and one that waits for its model, ten times that. Between two answers it may rest a little, so it is still at work for some minutes. */
const AWAKE = 0.01, CALM_MS = 5 * 60_000

/** Claude, Codex or Antigravity open outside the panel, while it works. One that was left open counts by the last thing it did, like a conversation. */
export function agents(now = () => performance.now()): Signal {
  let seen = new Map<number, { began?: number; ticks: number; at: number; active: number }>()
  return {
    everyMs: 15_000, failed: { text: 'Não deu para conferir os agentes abertos fora do painel.' },
    read({ services }) {
      const next: typeof seen = new Map(), at = now()
      const hired: Busy[] = (services.employees?.running() ?? []).map(({ name, project, owner, since }) => ({ kind: 'agent', what: { text: '{{name}} trabalhando', params: { name } }, project, owner, since }))
      const working = agentsOpen().flatMap(({ pid, name }): Busy[] => {
        const ticks = treeTicks(pid), began = startedAt(pid), old = seen.get(pid)
        if (ticks === undefined) return []
        const same = old?.began === began ? old : undefined
        // Nobody knows what one did before the first look, so it begins as at work.
        const active = !same || (ticks - same.ticks) / 100 / Math.max(1, (at - same.at) / 1000) >= AWAKE ? at : same.active
        next.set(pid, { began, ticks, at, active })
        return at - active < CALM_MS ? [{ kind: 'agent', what: { text: '{{name}} trabalhando fora do painel', params: { name } }, project: null, ...(began ? { since: began } : {}) }] : []
      })
      seen = next
      return [...hired, ...working]
    },
  }
}
