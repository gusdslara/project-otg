import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { createIdentity, sshPortOf } from '../../src/machine/identity.ts'
import type { System } from '../../src/machine/system.ts'

const TABLE = '  sl  local_address rem_address   st\n'
const row = (address: string, port: number, state = '0A') => '   0: ' + address + ':' + port.toString(16).toUpperCase().padStart(4, '0') + ' 00000000:0000 ' + state + ' 00000000:00000000 00:00000000 00000000     0        0 1\n'
const system = (files: Record<string, string>, env: Record<string, string> = {}, programs: string[] = []) => ({
  platform: 'linux', env, now: () => 0, read: (path: string) => files[path], has: (name: string) => programs.includes(name), os: { interfaces: () => ({}) },
}) as unknown as System

test('no Linux, a porta do ssh é a configurada que atende para fora; fechada ou só local, ninguém promete', () => {
  const at = (rows: string, ports?: number[]) => sshPortOf(system({ '/proc/net/tcp': TABLE + rows }), () => ports)
  assert.equal(at(row('00000000', 22)), 22)
  assert.equal(at(row('00000000', 22) + row('00000000', 2222), [2222]), 2222)
  assert.equal(at(row('0100007F', 22)), undefined, 'só para a própria máquina')
  assert.equal(at(row('00000000', 22, '01')), undefined, 'uma conexão não é quem atende')
  assert.equal(at(''), undefined)
  assert.equal(sshPortOf(system({ '/proc/net/tcp6': TABLE + row('0'.repeat(32), 22) }), () => undefined), 22)
  assert.equal(sshPortOf(system({ '/proc/net/tcp6': TABLE + row('0'.repeat(24) + '01000000', 22) }), () => undefined), undefined)
})

test('no Termux, a porta é 8022 ou a do sshd_config do PREFIX, e só com o sshd instalado', () => {
  const env = { TERMUX_VERSION: '0.118', PREFIX: '/p' }
  assert.equal(sshPortOf(system({}, env)), undefined)
  assert.equal(sshPortOf(system({}, env, ['sshd'])), 8022)
  assert.equal(sshPortOf(system({ '/p/etc/ssh/sshd_config': '#Port 22\nPort 9022\n' }, env, ['sshd'])), 9022)
})

test('a porta escolhida vale mais que a achada, fica guardada e pode ser desfeita', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT)')
  const identity = createIdentity(system({}, { TERMUX_VERSION: '1' }, ['sshd']), db, {})
  assert.equal(identity.info('arm64').sshPort, 8022)
  identity.configure({ sshPort: 2200 })
  assert.equal(createIdentity(system({}), db, {}).info('x64').sshPort, 2200)
  for (const sshPort of [0, 70000, 2.5, '22', '22;id']) assert.throws(() => identity.configure({ sshPort }), /porta/)
  identity.configure({ sshPort: null })
  assert.equal(identity.info('arm64').sshPort, 8022)
})
