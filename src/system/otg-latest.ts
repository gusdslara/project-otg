import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { web } from '../tools/latest.ts'
import { VERSION } from './operation.ts'

const MINUTE = 60_000, HOUR = 3_600_000, DAY = 24 * HOUR, FIRST = 30_000
/** Where the versions are published is written in the installer, and only there. */
export const repository = () => { try { return /^REPO=([\w.-]+\/[\w.-]+)$/m.exec(readFileSync(new URL('../../scripts/instalar.sh', import.meta.url), 'utf8'))?.[1] } catch { return undefined } }

/**
 * The newest OTG published, asked once a day. It only counts when it brings the package the updater of this machine downloads: an older
 * release, made only of apps, would offer an update that cannot be done. With `on` false nobody is asked and nothing is offered.
 */
export function createOtgLatest(stateDir: string | undefined, told: () => void, on = true) {
  const file = stateDir && join(stateDir, 'otg-publicada.json'), stop = new AbortController(), timers = new Set<NodeJS.Timeout>()
  let known: { at: number; version?: string } = { at: 0 }, tried = 0, asking: Promise<void> | undefined
  const good = (version: unknown): version is string => typeof version === 'string' && VERSION.test(version)
  if (file) try { const saved = JSON.parse(readFileSync(file, 'utf8')); if (typeof saved?.at === 'number') known = { at: saved.at, ...(good(saved.version) ? { version: saved.version } : {}) } } catch { /* First time. */ }

  async function ask() {
    const from = repository()
    if (!from) return
    const answer = await web.fetch('https://api.github.com/repos/' + from + '/releases/latest', AbortSignal.any([stop.signal, AbortSignal.timeout(10_000)]))
    // Without any release yet the answer is 404, and that is an answer too.
    if (!answer.ok && answer.status !== 404) throw new Error('HTTP ' + answer.status)
    const release = answer.ok ? await answer.json() as { tag_name?: unknown; assets?: { name?: unknown }[] } : {}
    if (stop.signal.aborted) return
    const version = String(release.tag_name ?? '').replace(/^v/, ''), before = known.version
    const whole = good(version) && Array.isArray(release.assets) && ['project-otg-' + version + '.tar.gz', 'SHA256SUMS'].every(name => release.assets!.some(item => item?.name === name))
    known = { at: Date.now(), ...(whole ? { version } : {}) }
    if (stateDir && file) try { mkdirSync(stateDir, { recursive: true }); writeFileSync(file, JSON.stringify(known), { mode: 0o600 }) } catch { /* It is asked again after a restart. */ }
    if (known.version !== before) told()
  }
  /** At most once a day; after a failure, at most once an hour. */
  function look(): Promise<void> {
    if (!on) return Promise.resolve()
    const now = Date.now(), fresh = (at: number, ms: number) => at <= now && now - at < ms
    if (fresh(known.at, DAY) || fresh(tried, HOUR)) return asking ?? Promise.resolve()
    tried = now
    return asking ??= ask().catch(() => { /* Without internet the screen goes on without this. */ }).finally(() => { asking = undefined })
  }
  /** Somebody asked to look now: at most once a minute goes out. False when nobody answered. */
  async function now(): Promise<boolean> {
    if (!on) return false
    if (Date.now() - known.at < MINUTE) return true
    tried = Date.now()
    return (asking ??= ask().finally(() => { asking = undefined })).then(() => true, () => false)
  }
  return {
    look, now, version: () => on ? known.version : undefined,
    /** When it was last answered. */
    at: () => known.at,
    /** Only the service asks by itself, a little after it starts. */
    start() { timers.add(setTimeout(() => void look(), FIRST).unref()); timers.add(setInterval(() => void look(), HOUR).unref()) },
    close() { stop.abort(); for (const timer of timers) clearTimeout(timer) },
  }
}
