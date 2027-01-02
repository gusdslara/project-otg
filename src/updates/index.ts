import { existsSync, readFileSync } from 'node:fs'
import { notesBetween, type Updates, type VersionNotes } from '../../shared/guide.ts'
import { isNewer } from '../../shared/version.ts'
import { reply } from '../common.ts'
import type { RelayModuleFactory } from '../relay-modules.ts'
import { createOtgLatest, repository } from '../system/otg-latest.ts'
import { web } from '../tools/latest.ts'

const NOTES_MAX = 400_000, NOTES_MS = 10_000
const own = (): string => { try { return String(JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version) } catch { return '0' } }
const inDocker = () => existsSync('/.dockerenv')

/**
 * The version of the panel and the newest one published, with what changed in between. It only tells: changing versions is always asked by a
 * person, and done by the operation of the machine or by the installer, which keep a copy and go back alone.
 */
export const updatesModule = ({ stateDir, here, off = false, version = own(), docker = inDocker() }: {
  stateDir?: string
  /** The machine whose service opened this panel: updating one is updating the other. */
  here?: string
  /** `"versions": false` in the configuration: nobody outside is asked. */
  off?: boolean
  version?: string; docker?: boolean
}): RelayModuleFactory => () => {
  const latest = createOtgLatest(stateDir, () => {}, !off), notes = new Map<string, VersionNotes[]>()
  let reading: Promise<void> | undefined, failed = false

  /** The file of the release, which is what its author wrote for who uses it. Without it the screen still offers the version. */
  async function read(next: string) {
    const from = repository()
    if (!from || notes.has(next)) return
    const answer = await web.fetch(`https://raw.githubusercontent.com/${from}/v${next}/CHANGELOG.md`, AbortSignal.timeout(NOTES_MS))
    if (!answer.ok) throw new Error('HTTP ' + answer.status)
    notes.set(next, notesBetween((await answer.text()).slice(0, NOTES_MAX), version, next, isNewer))
  }
  async function told(): Promise<Updates> {
    const found = latest.version(), next = found && isNewer(found, version) ? found : undefined
    if (next) await (reading ??= read(next).catch(() => { /* Only the text is missing. */ }).finally(() => { reading = undefined }))
    return { version, ...(next ? { latest: next } : {}), at: latest.at() || null, notes: next ? notes.get(next) ?? [] : [], how: here ? 'machine' : docker ? 'docker' : 'manual', ...(here ? { machine: here } : {}), ...(off ? { off: true } : {}), ...(failed ? { failed: true } : {}) }
  }
  return {
    routes: {
      async 'GET updates'() { return reply({ ...await told() }) },
      async 'POST updates'() { failed = !off && !await latest.now(); return reply({ ...await told() }) },
    },
    async open() { latest.start() },
    close: () => latest.close(),
  }
}
