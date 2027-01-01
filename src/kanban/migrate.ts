import { readdirSync, readFileSync } from 'node:fs'
import { digest } from '../common.ts'

export type Queryable = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> }

export const APP_ROLE = 'otg_kanban_app'
/** Where a set of migrations lives: its schema, the role the service takes inside each transaction and the lock that keeps two services from applying at once. */
export type Target = { schema: string; role: string; lock: number; name: string
  /** Tables the service may only read and add to. */
  appendOnly?: string[] }
const KANBAN: Target = { schema: 'kanban', role: APP_ROLE, lock: 7_061_202_612, name: 'do Kanban' }
/**
 * What the board gained after version 0.3.1. That version refuses to open over a file it does not know in kanban.schema_migrations, and the panel
 * must be able to go back to it: so ./migrations stays as it was there, and every new file goes to ./later, noted in a schema of its own.
 * It only adds what the old version can ignore: a column with a default, a table. The lock is the same one: a file here changes the tables of the
 * board, and another service may be giving the permissions over them.
 */
const LATER: Target = { ...KANBAN, schema: 'kanban_later' }

/** The whole schema of the board, in order. */
export const migrateBoard = async (client: Queryable): Promise<string[]> =>
  // The last one applies nothing: it gives the service its permissions over the tables that ./later made in the schema of the board.
  [...await migrate(client), ...await migrate(client, migrationFiles(new URL('./later/', import.meta.url)), LATER), ...await migrate(client)]

export function migrationFiles(folder = new URL('./migrations/', import.meta.url)) {
  return readdirSync(folder).filter(name => /^\d{14}_[a-z0-9_]+\.sql$/.test(name)).sort()
    .map(name => ({ version: name.slice(0, 14), name, sql: readFileSync(new URL(name, folder), 'utf8') }))
}

/**
 * Applies pending migrations, one transaction each, under an advisory lock so that several relays may start together.
 * Any failure propagates: the caller must not serve requests with an old schema.
 */
export async function migrate(client: Queryable, files = migrationFiles(), target: Target = KANBAN): Promise<string[]> {
  const { schema, lock } = target
  await client.query('select pg_advisory_lock($1)', [lock])
  try {
    await client.query('create schema if not exists ' + schema)
    await client.query('create table if not exists ' + schema + '.schema_migrations (version text primary key, name text not null, checksum text not null, applied_at timestamptz not null default now())')
    const applied = new Map((await client.query('select version, checksum from ' + schema + '.schema_migrations')).rows.map(row => [row.version, row.checksum]))
    for (const version of applied.keys()) {
      if (!files.some(file => file.version === version)) throw new Error('O banco ' + target.name + ' foi criado por uma versão mais nova do OTG.')
    }
    const done: string[] = []
    for (const file of files) {
      const checksum = digest(file.sql)
      const previous = applied.get(file.version)
      if (previous === checksum) continue
      if (previous) throw new Error('A migration ' + file.name + ' foi alterada depois de aplicada.')
      await client.query('begin')
      try {
        await client.query(file.sql)
        await client.query('insert into ' + schema + '.schema_migrations (version, name, checksum) values ($1, $2, $3)', [file.version, file.name, checksum])
        await client.query('commit')
      } catch (error) {
        await client.query('rollback')
        throw error
      }
      done.push(file.name)
    }
    await grants(client, target)
    return done
  } finally {
    await client.query('select pg_advisory_unlock($1)', [lock])
  }
}

/** Row security does not apply to superusers, so the service gives up that power inside every transaction. */
async function grants(client: Queryable, { schema, role, appendOnly = [] }: Target) {
  if (!await bypasses(client)) return
  await client.query('do $$ begin create role ' + role + ' nologin nosuperuser nobypassrls; exception when duplicate_object or unique_violation then null; end $$')
  await client.query('grant usage on schema ' + schema + ' to ' + role)
  await client.query('grant select, insert, update, delete on all tables in schema ' + schema + ' to ' + role)
  await client.query('grant usage on all sequences in schema ' + schema + ' to ' + role)
  for (const table of appendOnly) await client.query('revoke update, delete, truncate on ' + schema + '.' + table + ' from ' + role)
  await client.query('revoke all on ' + schema + '.schema_migrations from ' + role)
}

export async function bypasses(client: Queryable): Promise<boolean> {
  return (await client.query('select rolsuper or rolbypassrls as yes from pg_roles where rolname = current_user')).rows[0]?.yes === true
}
