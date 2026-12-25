import assert from 'node:assert/strict'
import { test } from 'node:test'
import { command } from '../scripts/provas.ts'

test('o teste do app do celular roda no Gradle do celular, e o de navegador, no tamanho de celular', () => {
  const line = (path: string, platform: 'A' | 'W' = 'A') => { const { cwd, line, build = false } = command({ test: path, name: 'soma (dois)', platform }); return [cwd, line.join(' '), build] }
  // O que é do app inteiro (src/test) e o que é só do celular (src/testPhone) rodam na mesma tarefa, cada teste pelo nome.
  assert.deepEqual(line('android/src/test/kotlin/otg/SomaTest.kt'), ['android', 'gradle --no-daemon -q testPhoneDebugUnitTest --tests otg.SomaTest.soma (dois) --tests otg.SomaTest.soma (dois)[*', false])
  assert.deepEqual(line('android/src/testPhone/kotlin/otg/SomaTest.kt'), ['android', 'gradle --no-daemon -q testPhoneDebugUnitTest --tests otg.SomaTest.soma (dois) --tests otg.SomaTest.soma (dois)[*', false])
  assert.deepEqual(line('webapp/e2e/soma.spec.ts'), ['webapp', 'bunx playwright test --project=celular e2e/soma.spec.ts -g soma \\(dois\\)', true])
  assert.deepEqual(line('webapp/e2e/soma.spec.ts', 'W'), ['webapp', 'bunx playwright test --project=desktop e2e/soma.spec.ts -g soma \\(dois\\)', true])
})
