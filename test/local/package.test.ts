import assert from 'node:assert/strict'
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
