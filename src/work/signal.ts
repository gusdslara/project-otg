import type { Text } from '../../shared/contract.ts'
import type { Busy } from '../../shared/work.ts'
import type { HostContext } from '../modules.ts'

/** One place where work can be seen. Whatever cannot be read counts as busy: in doubt the machine stays on. */
export interface Signal {
  /** Between two readings. Without it the answer is already in memory and is read at each question. */
  everyMs?: number
  /** What the person reads when it could not be checked. */
  failed: Text
  /** It may tell of a publication, the only thing that a person cannot cut either. Not knowing it holds the stop. */
  firm?: true
  read(context: HostContext): Busy[] | Promise<Busy[]>
}
