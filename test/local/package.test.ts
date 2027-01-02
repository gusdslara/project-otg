import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runUpdate } from '../../src/local/package.ts'

test('otg atualizar chega ao comando do pacote só quando ele traz uma versão mais nova', () => {
  const root = mkdtempSync(join(tmpdir(), 'otg-pacote-')), calls: string[][] = [], run = (file: string, args: string[]) => { calls.push([file, ...args]); return 3 }
  try {
    assert.equal(runUpdate([], { version: '0.22.0', roots: [root], run }), 0)
    mkdirSync(join(root, 'lib/project-otg'), { recursive: true }); writeFileSync(join(root, 'lib/project-otg/VERSAO'), '0.23.0\n')
    assert.equal(runUpdate(['--yes'], { version: '0.22.0', roots: [root], run }), 3)
    // The package calls back with the same version in use: answering is the end of it.
    assert.equal(runUpdate(['--yes'], { version: '0.23.0', roots: [root], run }), 0)
    assert.deepEqual(calls, [[join(root, 'bin/otg'), 'atualizar', '--yes']])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('a caixa do Android e do Windows não fecha enquanto a versão é trocada, e fecha quando o OTG some de verdade', async () => {
  const home = mkdtempSync(join(tmpdir(), 'otg-caixa-')), bin = join(home, '.local/bin'), sleep = (ms: number) => new Promise(done => setTimeout(done, ms))
  mkdirSync(bin, { recursive: true }); mkdirSync(join(home, '.config/project-otg'), { recursive: true }); writeFileSync(join(home, '.config/project-otg/host.json'), '{}')
  // "de-pe" is the OTG of pretend: while the file is there, somebody takes care of it.
  writeFileSync(join(bin, 'otg-host'), `#!/bin/sh\ncase $1 in start) : >"${home}/de-pe" ;; vigiado) [ -e "${home}/de-pe" ] ;; esac\n`, { mode: 0o755 })
  writeFileSync(join(home, 'atualizar-pc.sh'), `rm "${home}/de-pe"; sleep 9; : >"${home}/de-pe"\n`)
  const box = spawn('sh', [join(import.meta.dirname, '../../deploy/caixa/otg-caixa'), 'ligar'], { env: { HOME: home, PATH: process.env.PATH }, stdio: 'ignore' })
  try {
    await sleep(500)
    const change = spawn('sh', [join(home, 'atualizar-pc.sh')], { stdio: 'ignore' })
    await new Promise(done => change.once('exit', done)); await sleep(1000)
    assert.equal(box.exitCode, null, 'fechou no meio da troca')
    const gone = new Promise(done => box.once('exit', done))
    rmSync(join(home, 'de-pe'))
    assert.equal(await gone, 1)
  } finally { box.kill('SIGKILL'); rmSync(home, { recursive: true, force: true }) }
})
