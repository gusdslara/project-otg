import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { nodePath } from '../../src/system/node-path.ts'

test('no Termux em que o Android abre o Node pelo linker, o OTG continua sabendo onde está o Node', () => {
  const node = '/data/data/com.termux/files/usr/bin/node', linker = '/apex/com.android.runtime/bin/linker64'
  assert.equal(nodePath(linker, { TERMUX_EXEC__PROC_SELF_EXE: node }), node)
  assert.equal(nodePath('/system/bin/linker', { TERMUX_EXEC__PROC_SELF_EXE: node }), node)
  assert.equal(nodePath('/usr/bin/node', { TERMUX_EXEC__PROC_SELF_EXE: '/outro' }), '/usr/bin/node')
  assert.equal(nodePath(linker, {}), linker)
  // It only helps who comes after it.
  assert.equal(/^import .*$/m.exec(readFileSync(new URL('../../src/main.ts', import.meta.url), 'utf8'))![0], "import './system/node-path.ts'")
})
