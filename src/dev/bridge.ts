import type { DatabaseSync } from 'node:sqlite'
import type { Servers } from './servers.ts'

/** What the old routes of runtime and the module of the dev servers know of each other. */
export interface Bridge { servers?: Servers; db?: DatabaseSync; /** Opens again the tunnels that were written down. */ reopen?: () => void }
const bridges = new WeakMap<object, Bridge>()
/** Both are made by the host from the same configuration, one before the other. */
export function bridgeOf(config: object): Bridge {
  let bridge = bridges.get(config)
  if (!bridge) bridges.set(config, bridge = {})
  return bridge
}
