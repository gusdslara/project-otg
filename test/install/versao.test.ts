import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { temporaryFolder } from '../temporary.ts'
import { REPO, VERSION } from './world.ts'

const FILES = ['package.json', 'scripts/instalar.sh', 'android/build.gradle.kts', 'scripts/versao.ts']

test('a versão muda junto no servidor, no instalador e no app, com um número de app sempre maior', () => {
  const folder = temporaryFolder('otg-versao-')
  try {
    for (const name of ['scripts', 'android']) mkdirSync(join(folder, name))
    for (const name of FILES) cpSync(join(REPO, name), join(folder, name))
    const run = (...args: string[]) => { const { status, stdout, stderr } = spawnSync(process.execPath, [join(folder, 'scripts/versao.ts'), ...args], { encoding: 'utf8' }); return { ok: status === 0, says: (status ? stderr : stdout).trim() } }
    const read = (name: string) => readFileSync(join(folder, name), 'utf8'), app = () => /versionCode = (\d+)\n +versionName = "([^"]+)"/.exec(read('android/build.gradle.kts'))!.slice(1)
    // What is in the repository is whole, and an app newer than the one of version 0.3.1, which is 7.
    assert.deepEqual(run(), { ok: true, says: VERSION })
    assert.ok(Number(app()[0]) > 7)

    assert.deepEqual(run('12.3.45'), { ok: true, says: '12.3.45' })
    assert.deepEqual([JSON.parse(read('package.json')).version, /^VERSION=(.*)$/m.exec(read('scripts/instalar.sh'))![1], app()], ['12.3.45', '12.3.45', ['120345', '12.3.45']])
    for (const wrong of ['1.2', 'v1.2.3', '1.100.0', '1.2.3;id']) assert.equal(run(wrong).ok, false, wrong)
    // Android refuses an app with a smaller number over a bigger one.
    assert.match(run('12.3.44').says, /^O app Android já está no número 120345/)
    assert.deepEqual(run(), { ok: true, says: '12.3.45' }, 'nada mudou')

    for (const [name, from, to] of [['scripts/instalar.sh', 'VERSION=12.3.45', 'VERSION=12.3.46'], ['android/build.gradle.kts', 'versionName = "12.3.45"', 'versionName = "12.3.46"'], ['android/build.gradle.kts', 'versionCode = 120345', 'versionCode = 9']] as const) {
      const whole = read(name)
      assert.ok(whole.includes(from))
      writeFileSync(join(folder, name), whole.replace(from, to))
      assert.equal(run().ok, false, to)
      writeFileSync(join(folder, name), whole)
    }
  } finally { rmSync(folder, { recursive: true, force: true }) }
})
