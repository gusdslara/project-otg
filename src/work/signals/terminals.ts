import { agentsOpen, inside, isAgent, isShell } from '../programs.ts'
import type { Signal } from '../signal.ts'

/** What holds this terminal. An agent has its own signal, which knows whether it works or only waits for somebody; what else runs beside it goes on counting. */
function running(command: string, pid: number | undefined): string | undefined {
  const front = isShell(command) || isAgent(command) ? undefined : command, agents = agentsOpen(), hired = (one: number) => agents.some(agent => agent.pid === one)
  // What is in front is work by itself, unless it is an agent under the name of what runs it.
  if (!pid || (front && !agents.length)) return front
  const all = inside(pid)
  return all?.length ? all.find(({ pid, name }) => !isAgent(name) && !hired(pid))?.name : hired(pid) ? undefined : front
}

/** A terminal that is open and still holds nothing; with a program in it, it does. A shell may be running a script or have something in the background. */
export const terminals: Signal = {
  everyMs: 15_000, failed: { text: 'Não deu para conferir os terminais.' },
  read: async ({ services }) => (await services.terminals?.list() ?? []).flatMap(({ command, pid, target, owner, created }) => {
    const program = running(command, pid)
    return program ? [{ kind: 'terminal' as const, what: { text: 'Terminal com {{command}}', params: { command: program.slice(0, 40) } }, project: 'project' in target ? target.project : null, owner, since: created }] : []
  }),
}
