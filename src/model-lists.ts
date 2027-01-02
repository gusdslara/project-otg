import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { AgentModelOption } from './agents.ts'
import type { Data } from './common.ts'

/**
 * The last good list of models of each agent, kept on the disk of the machine. An agent that is slow, busy or without network does not
 * erase what it already said, not even after a restart.
 */
export type SavedList = { at: number; models: AgentModelOption[]; efforts?: string[] }

let file: string | undefined
let lists = new Map<string, SavedList>()

const isList = (value: Data | undefined): value is SavedList => Number(value?.at) > 0 && Array.isArray(value?.models) && value.models.length > 0
  && value.models.every((item: Data) => typeof item?.id === 'string' && item.id && typeof item.label === 'string')

/** From here on the lists live in this file. A broken or missing file is the same as never having asked. */
export function keepListsIn(path: string) {
  file = path
  let kept: Data = {}
  try { kept = JSON.parse(readFileSync(path, 'utf8')) as Data } catch { /* The first time, or a file cut in the middle. */ }
  // What was heard before the file was known is newer than what is in it.
  lists = new Map([...Object.entries(kept ?? {}).filter((entry): entry is [string, SavedList] => isList(entry[1] as Data)), ...lists])
}

export const savedList = (agent: string) => lists.get(agent)

/** An empty list never takes the place of a good one. */
export function saveList(agent: string, models: AgentModelOption[], efforts?: string[]) {
  if (!models.length) return
  const before = lists.get(agent), list: SavedList = { at: Date.now(), models: structuredClone(models), ...(efforts?.length ? { efforts } : {}) }
  lists.set(agent, list)
  // The time alone is written at most once an hour.
  if (!file || (before && list.at - before.at < 3_600_000 && JSON.stringify([before.models, before.efforts]) === JSON.stringify([list.models, list.efforts]))) return
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file + '.tmp', JSON.stringify(Object.fromEntries(lists)), { mode: 0o600 })
    renameSync(file + '.tmp', file)
  } catch { /* A full disk: the list in memory still holds. */ }
}

/** Only for what is in memory; the file stays. */
export function forgetLists() { lists = new Map(); file = undefined }
