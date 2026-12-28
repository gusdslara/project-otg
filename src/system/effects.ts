import { OTHERS, reaches, type Plan, type Principal, type Text } from '../../shared/contract.ts'
import type { HostContext } from '../modules.ts'
import type { Command } from './exec.ts'
import { written } from './exec.ts'

type Effects = Plan['effects']

/** The projects by name for this person. What is out of reach becomes a single entry, without a name; the count tells all of them. */
export function projectNames(context: HostContext, who: Principal, ids: string[]): string[] {
  const all = new Map(context.projects().map(project => [project.id, project]))
  const names = [...new Set(ids)].map(id => reaches(who, { project: id, path: all.get(id)?.path }) ? all.get(id)?.name ?? id : OTHERS.name)
  return [...new Set(names.filter(name => name !== OTHERS.name)), ...(names.includes(OTHERS.name) ? [OTHERS.name] : [])]
}

/** What a change takes down: the projects told, and the conversations that are working now when `sessions` is true. */
export function effectsOf(context: HostContext, who: Principal, { projects = [], sessions = false, notes = [], ...rest }: { projects?: string[]; sessions?: boolean; notes?: Text[] } & Partial<Omit<Effects, 'down' | 'sessions' | 'total' | 'notes'>> = {}): Effects {
  const down = [...new Set(projects)], paths = new Map(context.projects().map(project => [project.id, project.path]))
  const working = sessions ? context.sessions().filter(session => session.running) : []
  // A general conversation is private also from the administrators.
  const mine = working.filter(({ project, owner, ...more }) => reaches(who, { project, path: paths.get(project), owner, general: project === 'geral' || 'general' in more }))
  return {
    down: projectNames(context, who, down),
    sessions: [...mine.map(({ id, title }) => ({ id, title })), ...(working.length > mine.length ? [{ id: OTHERS.id, title: OTHERS.name }] : [])],
    total: { projects: down.length, sessions: working.length }, notes,
    ...Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined)),
  }
}

/** Projects with something in the air on this machine, as far as it is known. */
export async function runningProjects(context: HostContext): Promise<string[]> {
  const units = await context.services.units?.list().catch(() => []) ?? []
  return [...new Set(units.flatMap(unit => unit.state === 'running' && unit.project ? [unit.project] : []))]
}

/** What is shown to copy: with sudo when the command needs root. */
export const copyable = (commands: Command[], root = true) => commands.map(command => (root ? 'sudo ' : '') + written(command))
