import { existsSync } from 'node:fs'
import { run, which } from '../system/exec.ts'
import { at } from '../system/places.ts'

/** Somebody inside this machine, as the system itself counts it. */
export interface Login { id: string; user: string; remote: boolean; service: string; type: string; class: string; state: string; idle: boolean }

/** Undefined where nobody counts them. The ones already left stay in the list as "closing", for days when something of them still runs. */
export async function logins(): Promise<Login[] | undefined> {
  const program = which('loginctl')
  if (!program || !existsSync(at('/run/systemd/sessions'))) return
  const list = await run(program, ['list-sessions', '--no-legend', '--no-pager'])
  if (list.code !== 0) throw new Error('loginctl')
  const ids = list.out.split('\n').flatMap(line => /^\s*(\w+)/.exec(line)?.[1] ?? [])
  if (!ids.length) return []
  const shown = await run(program, ['show-session', ...ids, '--no-pager', ...['Id', 'Name', 'Remote', 'Service', 'Type', 'Class', 'State', 'IdleHint'].flatMap(name => ['-p', name])])
  // One that ended between the two questions makes the second one fail, and the others were told all the same.
  const found = shown.out.split(/\n\s*\n/).map(block => Object.fromEntries(block.split('\n').map(line => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1).trim()]))).filter(item => item.Id && item.State)
  if (!found.length) throw new Error('loginctl')
  return found.map(item => ({ id: item.Id!, user: item.Name || '?', remote: item.Remote === 'yes', service: item.Service ?? '', type: item.Type ?? '', class: item.Class ?? '', state: item.State!, idle: item.IdleHint === 'yes' }))
}
/** Still inside: the one that is leaving is not. */
export const inHere = ({ state }: Login) => state === 'active' || state === 'online'
