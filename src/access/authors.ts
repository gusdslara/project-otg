import type { Directory } from './directory.ts'

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** Who asked for each card. The board does not know people, so it is kept here. */
export function createAuthors(directory?: Directory) {
  const authors = new Map<string, string>()
  let reading: Promise<void> | undefined
  return {
    /** Reads what was written before. While the database is out nobody is told as the author, and it is tried again. */
    async ready() {
      if (!directory?.writable()) return
      await (reading ??= directory.transaction(query => query('select card, user_id from access.card_authors where tenant_id = $1'))
        .then(rows => { for (const row of rows) if (!authors.has(row.card)) authors.set(row.card, row.user_id) }).catch(() => { reading = undefined }))
    },
    of: (card: string) => authors.get(card),
    add(card: unknown, user: string) {
      if (typeof card !== 'string' || !UUID.test(card)) return
      authors.set(card, user)
      void directory?.transaction(query => query('insert into access.card_authors (tenant_id, card, user_id) values ($1, $2, $3) on conflict do nothing', [card, user])).catch(error => console.error('Autor do card:', error?.code ?? 'o banco não respondeu'))
    },
  }
}
