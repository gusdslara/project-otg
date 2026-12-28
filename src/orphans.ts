import { setTimeout as wait } from 'node:timers/promises'
import { carrying, living, signalTo, type Identity } from './processes.ts'

/** Every agent process started by a host carries the mark of that host in its environment. */
export const HOST_MARK = 'OTG_HOST_OF'
/** What a test command of a card started, with everything that came from it. */
export const TEST_MARK = 'OTG_TEST_OF'

/** The agents themselves, not what they started: a server left in background by a command keeps the same environment. */
const AGENT = /(?:^|\0)(?:acp|app-server|stream-json)(?:\0|$)/

/** Ends the ones found now, and only them: by the number and by when each one started. */
async function end(found: Identity[], patience: number): Promise<number> {
  for (const who of found) signalTo(who, 'SIGTERM')
  for (const until = Date.now() + patience; found.some(living) && Date.now() < until;) await wait(50)
  const left = found.filter(who => signalTo(who, 'SIGKILL'))
  if (left.length) await wait(50)
  return found.length
}

/** Ends the agents of a host that died without closing them: nobody reads what they write, and they would go on changing the files. */
export const endOrphans = (mark: string, patience = 3000) => end(carrying(HOST_MARK, mark, AGENT), patience)

/** Ends the tests that a host left running. They have no effect outside their folder and run again from the beginning. "known" are the ones in the diary, which may have cleaned their environment. */
export async function endTests(mark: string | undefined, known: Identity[], patience = 3000): Promise<number> {
  const marked = mark ? carrying(TEST_MARK, mark) : [], led = known.filter(living)
  for (const who of led) signalTo(who, 'SIGTERM', true)
  const count = await end([...marked, ...led.filter(who => !marked.some(item => item.pid === who.pid))], patience)
  for (const who of led) signalTo(who, 'SIGKILL', true)
  return count
}
