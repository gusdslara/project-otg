import { readdirSync, readFileSync } from 'node:fs'
import { digest } from '../common.ts'

export type Queryable = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> }

const LOCK = 7_061_202_612
export const APP_ROLE = 'otg_kanban_app'

export function migrationFiles(folder = new URL('./migrations/', import.meta.url)) {
  return readdirSync(folder).filter(name => /^\d{14}_[a-z0-9_]+\.sql$/.test(name)).sort()
    .map(name => ({ version: name.slice(0, 14), name, sql: readFileSync(new URL(name, folder), 'utf8') }))
}

/**
 * Applies pending migrations, one transaction each, under an advisory lock so that several relays may start together.
 * Any failure propagates: the caller must not serve requests with an old schema.
 */
export async function migrate(client: Queryable, files = migrationFiles()): Promise<string[]> {
  await client.query('select pg_advisory_lock($1)', [LOCK])
  try {
    await client.query('create schema if not exists kanban')
    await client.query('create table if not exists kanban.schema_migrations (version text primary key, name text not null, checksum text not null, applied_at timestamptz not null default now())')
    const applied = new Map((await client.query('select version, checksum from kanban.schema_migrations')).rows.map(row => [row.version, row.checksum]))
    for (const version of applied.keys()) {
      if (!files.some(file => file.version === version)) throw new Error('O banco do Kanban foi criado por uma versão mais nova do OTG.')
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
        await client.query('insert into kanban.schema_migrations (version, name, checksum) values ($1, $2, $3)', [file.version, file.name, checksum])
        await client.query('commit')
      } catch (error) {
        await client.query('rollback')
        throw error
      }
      done.push(file.name)
    }
    await grants(client)
    return done
  } finally {
    await client.query('select pg_advisory_unlock($1)', [LOCK])
  }
}

/** Row security does not apply to superusers, so the service gives up that power inside every transaction. */
async function grants(client: Queryable) {
  if (!await bypasses(client)) return
  await client.query('do $$ begin create role ' + APP_ROLE + ' nologin nosuperuser nobypassrls; exception when duplicate_object or unique_violation then null; end $$')
  await client.query('grant usage on schema kanban to ' + APP_ROLE)
  await client.query('grant select, insert, update, delete on all tables in schema kanban to ' + APP_ROLE)
  await client.query('grant usage on all sequences in schema kanban to ' + APP_ROLE)
  await client.query('revoke all on kanban.schema_migrations from ' + APP_ROLE)
}

export async function bypasses(client: Queryable): Promise<boolean> {
  return (await client.query('select rolsuper or rolbypassrls as yes from pg_roles where rolname = current_user')).rows[0]?.yes === true
}
