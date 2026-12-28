import type { SessionUsage, SessionUsageDetail, Tokens, UsedModel } from '../../shared/usage.ts'
import { addTokens, NO_TOKENS } from '../../shared/usage.ts'
import { antigravitySource } from './antigravity.ts'
import { Book } from './book.ts'
import { claudeSource } from './claude.ts'
import { codexSource } from './codex.ts'
import { readFile, stampOf, type Source } from './files.ts'

/** Newest first, so today is known early. A copy of Codex asks for its original by itself. */
const SOURCES: Source[] = [claudeSource, codexSource, antigravitySource]
const DAY = 86_400_000
/** The longest period of the screens, and what is needed around it for any time zone. */
const BACK = 32 * DAY
const EVERY = 60_000

export type Usage = ReturnType<typeof createUsage>
export type SessionSummary = { usage: SessionUsage; used: UsedModel | null }

/**
 * Counts what the agents of this machine used, from the histories they keep themselves. It never reads a credential, never asks a
 * service, and keeps only numbers and names of models.
 */
export function createUsage({ file, note, changed }: { file: string; note: (text: string) => void; changed: (agent: string, session: string) => void }) {
  const book = new Book(file), stop = new AbortController()
  const summaries = new Map<string, SessionSummary | null>()
  let progress: { done: number; total: number } | null = null, scanning: Promise<void> | undefined, complete = false, scannedAt = 0

  async function read(source: Source, path: string) {
    try {
      if (!await readFile(book, source, path, stop.signal)) return
      const session = sessionOf(source, path)
      if (!session || stop.signal.aborted) return
      summaries.delete(source.agent + ':' + session)
      changed(source.agent, session)
    } catch (error) { if (!stop.signal.aborted) note('Contagem de uso, ' + source.agent + ': ' + (error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida')) }
  }
  const sessionOf = (source: Source, path: string): string => source.read ? path.slice(path.lastIndexOf('/') + 1, -3) : String(book.reading(path)?.state.session ?? '')

  /** Looks for what is new in every history. The first time takes a while, and what was already counted is shown meanwhile. */
  function scan(): Promise<void> {
    return scanning ??= (async () => {
      const since = Date.now() - BACK
      const files = SOURCES.flatMap(source => source.list().map(path => ({ source, path, stamp: stampOf(path, source.beside) }))).filter(item => item.stamp > since).sort((a, b) => b.stamp - a.stamp)
      progress = { done: 0, total: files.length }
      for (const { source, path } of files) {
        if (stop.signal.aborted) return
        await read(source, path)
        progress.done++
      }
      complete = true
    })().catch(error => note('Contagem de uso: ' + (error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida'))).finally(() => { scanning = undefined; progress = null; scannedAt = Date.now() })
  }

  /** Only the files of one conversation, whatever their age. */
  async function touch(agent: string, session: string) {
    const source = SOURCES.find(item => item.agent === agent)
    for (const path of source?.of(session) ?? []) await read(source!, path)
  }

  function summary(agent: string, session: string | null | undefined): SessionSummary | null {
    if (!session) return null
    const key = agent + ':' + session, saved = summaries.get(key)
    if (saved !== undefined) return saved
    const last = book.latest(agent, session)
    let found: SessionSummary | null = null
    if (last) {
      const sum = book.session(agent, session), known = last.model ? book.models(agent).get(last.model) : undefined
      found = {
        usage: { contextTokens: last.context, ...(known?.window && known.window >= last.context ? { contextWindow: known.window } : {}), ...asUsage(sum) },
        used: last.model ? { model: last.model, label: known?.label ?? null, effort: last.effort, at: last.at } : null,
      }
    }
    if (summaries.size > 5000) summaries.clear()
    summaries.set(key, found)
    return found
  }
  const asUsage = (sum: Tokens): SessionUsage => ({ inputTokens: sum.input + sum.cacheRead + sum.cacheWrite, cacheReadTokens: sum.cacheRead, cacheWriteTokens: sum.cacheWrite, outputTokens: sum.output })

  function detail(agent: string, session: string): Omit<SessionUsageDetail, 'usage' | 'used'> {
    const names = book.models(agent), label = (model: string | null) => (model && names.get(model)?.label) || null
    const { total, items } = book.turns(agent, session)
    return {
      turnsTotal: total, models: book.byModel(agent, session).map(row => ({ ...row, label: label(row.model) })),
      turns: items.map(({ at, items }) => {
        const main = items.filter(item => !item.side), sum = (list: typeof items) => list.reduce((all, item) => addTokens(all, item.tokens), NO_TOKENS)
        const models = new Map(main.map(({ model, effort }) => [model + ' ' + effort, { model, effort, label: label(model) }]))
        return { at, models: [...models.values()], tokens: sum(main), helpers: sum(items.filter(item => item.side)) }
      }),
    }
  }

  return {
    scan, touch, summary, detail,
    totals: (today: number, week: number, month: number) => book.totals(today, week, month),
    models: (agent: string) => book.models(agent),
    learn(agent: string, windows: Iterable<[string, number]>) {
      const known = book.models(agent)
      for (const [model, window] of windows) if (known.get(model)?.window !== window) { book.learn(agent, model, { window, at: Date.now() }); summaries.clear() }
    },
    /** Null when everything was read at least once. */
    reading: () => complete ? null : progress ?? { done: 0, total: 0 },
    /** Reads again when somebody looks and the last time is not so near. */
    refresh() { if (Date.now() - scannedAt > EVERY / 2) void scan() },
    every: EVERY,
    close() { stop.abort(); book.close() },
  }
}
