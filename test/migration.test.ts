import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { Store } from '../src/store.ts'

const LATER = 'DROP TABLE fronts; DROP TABLE teams; DROP INDEX sessions_by_run; ALTER TABLE sessions DROP COLUMN run; ALTER TABLE sessions DROP COLUMN front; ALTER TABLE sessions DROP COLUMN report; ALTER TABLE queue DROP COLUMN how; DROP INDEX sessions_by_parent; ALTER TABLE sessions DROP COLUMN parent; DROP TABLE asides; DROP TABLE dev_servers; DROP TABLE tunnels; DROP TABLE always_units; DROP TABLE boots; DROP TABLE open_asks; DROP TABLE turn_retries; ALTER TABLE devices DROP COLUMN alias; ALTER TABLE sessions DROP COLUMN compactAt;'
/** A database as version 0.3.1 leaves it, at step 4, or as the first v3 did, at step 6: made by this store and taken back. */
function old(file: string, step: 4 | 6 = 4) {
  const store = new Store(file)
  const token = store.pair(store.issuePairing(), 'Celular')
  const session = store.create('otg', 'claude', 'Conversa antiga')
  store.append(session.id, 'user', 'guardada')
  store.db.exec(LATER + (step === 6 ? 'PRAGMA user_version = 6' : `ALTER TABLE sessions DROP COLUMN kind; ALTER TABLE sessions DROP COLUMN owner; ALTER TABLE devices DROP COLUMN pending; ALTER TABLE uploads DROP COLUMN owner;
    DROP TABLE panel_projects; DROP TABLE terminals; DROP TABLE terminal_layouts; DROP TABLE tasks; DROP TABLE ssh_targets; DROP TABLE project_facts; DROP TABLE snoozed_alerts; ALTER TABLE queue DROP COLUMN run; PRAGMA user_version = 4`))
  store.close()
  return { token, session: session.id }
}
const version = (file: string) => { const db = new DatabaseSync(file, { readOnly: true }); try { return Number(db.prepare('PRAGMA user_version').get()!.user_version) } finally { db.close() } }

test('o passo 5 guarda antes uma cópia que a versão anterior abre, e nada do que existia se perde', () => {
  const folder = mkdtempSync(join(tmpdir(), 'otg-passo-')), file = join(folder, 'otg.db'), copy = file + '.antes-do-passo-5'
  try {
    const { token, session } = old(file)
    const store = new Store(file)
    assert.equal(version(file), 12)
    assert.equal(version(copy), 4)
    assert.equal(statSync(copy).mode & 0o777, 0o600)
    assert.equal(store.authorized(token), true)
    assert.deepEqual([store.get(session).kind, store.get(session).owner], ['project', null])
    store.close()
    const kept = new DatabaseSync(copy)
    assert.equal(kept.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok')
    assert.equal(kept.prepare('SELECT text FROM messages').get()!.text, 'guardada')
    assert.throws(() => kept.prepare('SELECT kind FROM sessions').get())
    kept.close()
    // Already after step 5, nothing is copied again over the good copy; a new database has nothing to copy.
    const before = statSync(copy).mtimeMs
    new Store(file).close()
    assert.equal(statSync(copy).mtimeMs, before)
    new Store(join(folder, 'novo.db')).close()
    assert.deepEqual(readdirSync(folder).filter(name => name.includes('antes')), ['otg.db.antes-do-passo-5'])
  } finally { rmSync(folder, { recursive: true, force: true }) }
})

test('se a cópia falha, o banco fica como estava e o host não sobe', () => {
  const folder = mkdtempSync(join(tmpdir(), 'otg-passo-')), file = join(folder, 'otg.db'), copy = file + '.antes-do-passo-5'
  try {
    old(file)
    mkdirSync(join(copy, 'ocupada'), { recursive: true })
    assert.throws(() => new Store(file), /cópia de segurança falhou/)
    assert.equal(version(file), 4)
    assert.deepEqual(readdirSync(folder).filter(name => name.includes('.tmp.')), [])
    rmSync(copy, { recursive: true })
    new Store(file).close()
    assert.ok(version(file) === 12 && existsSync(copy))
  } finally { rmSync(folder, { recursive: true, force: true }) }
})

test('o passo 7 também guarda antes a cópia que a primeira v3 abre, com nome próprio, e a de antes do passo 5 fica como estava', () => {
  const folder = mkdtempSync(join(tmpdir(), 'otg-passo-')), file = join(folder, 'otg.db'), copy = file + '.antes-do-passo-7', first = file + '.antes-do-passo-5'
  try {
    const { token, session } = old(file, 6)
    writeFileSync(first, 'a cópia da 0.3.1')
    const store = new Store(file)
    assert.deepEqual([version(file), version(copy), statSync(copy).mode & 0o777, readFileSync(first, 'utf8')], [12, 6, 0o600, 'a cópia da 0.3.1'])
    assert.deepEqual([store.authorized(token), store.get(session).title], [true, 'Conversa antiga'])
    const add = store.db.prepare('INSERT INTO open_asks VALUES (?, ?, ?, ?, ?, ?)')
    add.run('p-1', session, 'question', '{}', 1, 2)
    assert.throws(() => store.db.prepare("INSERT INTO dev_servers (id, project, name, slug, cwd, command, port, policy) VALUES ('d', 'p', 'web', 'loja', '/app', '[]', 5173, 'sempre')").run(), /CHECK/)
    store.close()
    const kept = new DatabaseSync(copy)
    assert.equal(kept.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok')
    assert.throws(() => kept.prepare('SELECT * FROM boots').get())
    kept.close()
    const before = statSync(copy).mtimeMs
    new Store(file).close()
    assert.equal(statSync(copy).mtimeMs, before)
  } finally { rmSync(folder, { recursive: true, force: true }) }
})
