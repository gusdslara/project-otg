import type { Signal } from '../signal.ts'

/** One whose last piece came long ago was left behind by the browser. */
const FRESH_MS = 10 * 60_000
export const uploads: Signal = {
  failed: { text: 'Não deu para conferir os envios de arquivo.' },
  read: ({ db }) => db.prepare("SELECT owner, updated FROM uploads WHERE state = 'open' AND updated > ?").all(Date.now() - FRESH_MS)
    .map(({ owner, updated }) => ({ kind: 'upload' as const, what: { text: 'Um arquivo chegando' }, project: null, owner: owner === null ? null : String(owner), since: Number(updated) })),
}
