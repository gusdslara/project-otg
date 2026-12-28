import { OTHERS, reaches, type Principal } from '../../shared/contract.ts'
import type { Busy } from '../../shared/work.ts'
import type { RelayContext } from '../relay-modules.ts'
import { say } from './rule.ts'

export interface Place { project?: string | null; path?: string | null; owner?: string | null; general?: boolean }
const ASKED = ['hold', 'queue']
const under = (path: string, folder: string) => path === folder || path.startsWith(folder.replace(/\/$/, '') + '/')

/** What the relay tells of a machine by itself, cut as the machine would do it. */
export function createReach({ directory, profile }: Pick<RelayContext, 'directory' | 'profile'>) {
  function sees(who: Principal, machine: string, { project, path, owner, general }: Place): boolean {
    if (general || project === 'geral') return reaches(who, { general: true, owner })
    // The folder of a project is what a person was given, also when the machine is off and says nothing.
    const given = who.projects === '*' ? [] : directory?.reach(who.id, machine)?.projects, known = [...Array.isArray(given) ? given : [], ...profile(machine)?.projects ?? []]
    const place = path ?? known.find(ref => ref.id === project)?.path
    return reaches(who, { project, owner, path: place }) || (typeof path === 'string' && Array.isArray(given) && given.some(ref => under(path, ref.path)))
  }
  const hidden = (item: Busy): Busy => ({ kind: item.kind, what: say(OTHERS.name), ...(item.holds === false ? { holds: false as const } : {}) })
  return {
    sees, hidden,
    /**
     * Out of reach it stays in the list, without saying what it is: whoever sees the machine on has to see that something holds it. What this very person
     * asked for is told to them, and a "Manter ligada" also to who may cancel it.
     */
    cut: (who: Principal, machine: string, list: Busy[]): Busy[] => list.map(item => sees(who, machine, item) || (ASKED.includes(item.kind) && item.owner === who.id) || (item.kind === 'hold' && who.can.includes('machines.manage')) ? item : hidden(item)),
  }
}
export type ReachCut = ReturnType<typeof createReach>
