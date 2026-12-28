import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { ALERT_LIMITS, type MachineAlert, type Metrics } from '../../shared/contract.ts'
import { createAlerts } from '../../src/machine/alerts.ts'
import { readServices } from '../../src/machine/services.ts'
import { createSystem } from '../../src/machine/system.ts'

test('Termux: os serviços do termux-services aparecem, menos o próprio OTG', async t => {
  const root = mkdtempSync(join(tmpdir(), 'otg-termux-')), service = (name: string) => mkdirSync(join(root, 'var/service', name), { recursive: true })
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const name of ['sshd', 'crond', 'otg-host']) service(name)
  writeFileSync(join(root, 'var/service/crond/down'), '')
  writeFileSync(join(root, 'sv'), `#!/bin/sh
[ "$1" = status ] && shift; [ "$#" = 2 ] || exit 9
echo "down: $1: 7s, normally up"; echo "run: $2: (pid 4242) 60s"; exit 1
`, { mode: 0o755 })
  const sys = createSystem({ env: { PREFIX: root, PATH: root + ':/usr/bin:/bin' }, home: root, now: () => 1_000_000 }), { user, system } = await readServices({ ...sys, has: program => program === 'sv', list: path => sys.list(path).sort() })
  assert.equal(system, undefined)
  assert.deepEqual(user!.map(({ id, state, enabled, pid, since }) => [id, state, enabled, pid, since]), [['user:crond.service', 'stopped', false, 0, 993_000], ['user:sshd.service', 'running', true, 4242, 940_000]])
})

test('o que não voltou entra nos avisos da máquina, uma vez só', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE snoozed_alerts (id TEXT PRIMARY KEY, until INTEGER)')
  const sys = { ...createSystem({ env: {} }), read: () => undefined, now: () => 1 }, alerts = createAlerts(sys, db), lost: MachineAlert[] = ['web', 'banco'].map(name => ({ id: 'always:docker:' + name, level: 'danger', what: { text: '{{name}} não voltou depois do reinício.', params: { name } }, project: 'otg' }))
  const pending = { unknown: 'pending' } as const, metrics = { at: 1, load: pending, cpu: pending, ram: pending, swap: pending, disks: pending, net: pending } as unknown as Metrics
  const pieces = [{ fell: true, unit: { id: 'docker:web', kind: 'container' as const, name: 'web', ports: [], urls: [], state: 'failed' as const, actions: ['start' as const] } }]
  assert.equal(alerts.update({ metrics, limits: ALERT_LIMITS, pieces, freeable: [], always: lost }), true)
  assert.deepEqual(alerts.list().map(({ id }) => id), ['down:docker:web', 'always:docker:banco'])
  assert.equal(alerts.update({ metrics, limits: ALERT_LIMITS, pieces: [], freeable: [] }), true)
  assert.deepEqual(alerts.list(), [])
})
