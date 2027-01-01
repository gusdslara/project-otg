import assert from 'node:assert/strict'
import { test } from 'node:test'
import { countJUnit, countTests, isTestCommand, parseTests } from '../../src/tests-report.ts'

// Copied from real runs of each tool, without the parts that do not matter.
const outputs: [string, string, (number | null)[], string[]][] = [
  ['node:test', '✔ soma ok (0.8ms)\n✖ soma quebrada (0.9ms)\n﹣ pulado (0.1ms) # SKIP\n▶ grupo\n  ✖ dentro falha (0.1ms)\n✖ grupo (0.4ms)\nℹ tests 5\nℹ suites 1\nℹ pass 1\nℹ fail 2\nℹ cancelled 0\nℹ skipped 1\nℹ todo 1\nℹ duration_ms 118.9\n\n✖ failing tests:\n\ntest at a.test.ts:2:24\n✖ soma quebrada (0.944923ms)\n  AssertionError\n\ntest at a.test.ts:2:139\n✖ dentro falha (0.136864ms)\n  Error: x\n',
    [5, 1, 2, 2], ['soma quebrada', 'dentro falha']],
  ['TAP', "not ok 2 - soma quebrada\n  ---\n  duration_ms: 1\n  type: 'test'\n  ...\nnot ok 5 - grupo\n  ---\n  duration_ms: 0.5\n  type: 'suite'\n  ...\n1..5\n# tests 2\n# suites 1\n# pass 1\n# fail 1\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms 119.5\n", [2, 1, 1, 0], ['soma quebrada']],
  ['bun', '(fail) soma quebrada [0.50ms]\nerror: x\n(fail) grupo > dentro falha [0.08ms]\n\n 1 pass\n 1 skip\n 1 todo\n 2 fail\n 1 expect() calls\nRan 5 tests across 1 file. [7.00ms]\n', [5, 1, 2, 2], ['soma quebrada', 'grupo > dentro falha']],
  ['bun sem falha', ' 12 pass\n 0 fail\n 30 expect() calls\nRan 12 tests across 3 files. [7.00ms]\n', [12, 12, 0, 0], []],
  ['vitest', ' FAIL  v.test.ts > soma quebrada\nAssertionError: x\n\n FAIL  v.test.ts > grupo > dentro falha\n\n Test Files  1 failed (1)\n      Tests  2 failed | 1 passed | 1 skipped (4)\n   Duration  227ms\n', [4, 1, 2, 1], ['v.test.ts > soma quebrada', 'v.test.ts > grupo > dentro falha']],
  ['vitest com cores', '\x1b[2m      Tests \x1b[22m \x1b[1m\x1b[32m12 passed\x1b[39m\x1b[22m\x1b[90m (12)\x1b[39m\n', [12, 12, 0, 0], []],
  ['jest', '  ● Conta › soma\n\nTests:       1 failed, 2 skipped, 11 passed, 14 total\nSnapshots:   0 total\n', [14, 11, 1, 2], ['Conta › soma']],
  ['pytest', 'FAILED tests/test_a.py::test_soma - assert 1 == 2\n========= 1 failed, 11 passed, 2 skipped in 0.12s =========\n', [14, 11, 1, 2], ['tests/test_a.py::test_soma']],
  ['cargo', 'test a ... ok\ntest b ... FAILED\ntest result: FAILED. 1 passed; 1 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.00s\n\ntest result: ok. 3 passed; 0 failed; 0 ignored; 0 measured\n', [6, 4, 1, 1], ['b']],
  ['go -v', '=== RUN   TestA\n--- PASS: TestA (0.00s)\n=== RUN   TestB\n    a_test.go:4: x\n--- FAIL: TestB (0.00s)\n=== RUN   TestC\n--- SKIP: TestC (0.00s)\nFAIL\n', [3, 1, 1, 1], ['TestB']],
  ['maven', 'Tests run: 2, Failures: 1, Errors: 0, Skipped: 0, Time elapsed: 0.1 s\nTests run: 5, Failures: 1, Errors: 1, Skipped: 1\n', [5, 2, 2, 1], []],
  ['gradle', 'ContaTest > soma() FAILED\n    org.opentest4j.AssertionFailedError\n\n12 tests completed, 1 failed, 2 skipped\n', [12, 9, 1, 2], ['ContaTest > soma()']],
  ['playwright', '  1) [chromium] › e2e/a.spec.ts:3:1 › abre a tela ────\n\n  1 failed\n    [chromium] › e2e/a.spec.ts:3:1 › abre a tela ───\n  2 skipped\n  11 passed (3.4s)\n', [14, 11, 1, 2], ['[chromium] › e2e/a.spec.ts:3:1 › abre a tela']],
]

test('contagem lida dos formatos conhecidos, e nula quando não dá para saber', () => {
  for (const [name, output, [total, passed, failed, skipped], failures] of outputs) assert.deepEqual(countTests(output), { total, passed, failed, skipped, failures }, name)
  assert.deepEqual(countTests('--- FAIL: TestB (0.00s)\nFAIL\nFAIL\tx\t0.003s\n'), { total: null, passed: null, failed: null, skipped: null, failures: ['TestB'] })
  for (const output of ['', 'ok', 'Compilado em 12 s com 3 avisos', '1 passed the review in 2 days']) assert.equal(countTests(output).total, null, output)
  // "a && b" prints two summaries.
  assert.equal(countTests(outputs[4][1] + outputs[2][1]).total, 9)
})

test('no máximo cinco nomes, sem repetir e sem segredos', () => {
  const token = 'ghp_' + 'a1B2'.repeat(9)
  const many = Array.from({ length: 9 }, (_, i) => '(fail) caso ' + i + ' ' + token + ' [1ms]').join('\n')
  const { failures } = countTests(many + '\n' + many + '\n 0 pass\n 18 fail\nRan 18 tests across 1 file. [1ms]\n')
  assert.equal(failures.length, 5)
  assert.ok(!JSON.stringify(failures).includes(token))
})

test('JUnit XML conta o que o Gradle não imprime', () => {
  const xml = '<testsuite><testcase name="soma()" classname="app.ContaTest" time="0.1"/><testcase name="a &lt; b" classname="app.ContaTest"><failure message="x">y</failure></testcase><testcase name="c" classname="app.C"><skipped/></testcase></testsuite>'
  assert.deepEqual(countJUnit([xml, xml]), { total: 6, passed: 2, failed: 2, skipped: 2, failures: ['ContaTest › a < b'] })
  assert.equal(countJUnit([]).total, null)
})

test('só comandos que rodam testes contam', () => {
  for (const command of ['bun test', 'bun run test', 'npm test', 'npm run test:unit -- --run', 'cd app && CI=1 npx vitest run', 'node --test test/a.test.ts', 'node --experimental-x --test', 'go test ./...', 'cargo test', './gradlew :app:testDebugUnitTest', './mvnw -q verify',
    'python -m pytest -q', 'timeout 60 bun run check', 'bun test 2>&1 | tail -5', 'sh teste.sh']) assert.ok(isTestCommand(command), command)
  for (const command of ['cat a.test.ts', 'grep -r test src', 'git commit -m "npm test"', 'ls test', 'bun run build', 'echo test', 'npm install jest', 'rm -rf test']) assert.ok(!isTestCommand(command), command)
})

test('o texto que um comando grava em um arquivo não é um comando de teste', () => {
  const script = "cat > /tmp/q.ts <<'EOF'\nif (/bun test|node .*--test/.test(x)) run()\nnode --test a.ts\nEOF\nbun /tmp/q.ts 2>&1 | tail"
  assert.ok(!isTestCommand(script))
  assert.equal(parseTests(script, '', null), null)
  assert.ok(!isTestCommand('python3 - <<E\nnpm test\nE'))
  assert.ok(isTestCommand("cat > a.txt <<-'FIM'\n\tnpm test\n\tFIM\nbun test"), 'o que vem depois do texto é comando')
  assert.equal(parseTests('cat > a.txt <<E\nx\nE\nnpm test', 'ok', 0)?.state, 'passed')
})

test('veredito: no motor vale o código de saída; na conversa, um pipe não esconde a falha', () => {
  const [, output] = outputs[4]
  assert.equal(parseTests('cat x', output, 0), null)
  const piped = parseTests('npx vitest run | tail -5', output, 0, { at: 50, startedAt: 10 })!
  assert.deepEqual([piped.state, piped.failed, piped.durationMs, piped.source, piped.summary], ['failed', 2, 40, 'agent', '2 de 4 testes falharam.'])
  assert.equal(parseTests('qualquer', output, 0, { source: 'engine' })!.state, 'passed')
  assert.equal(parseTests('qualquer', '', 3, { source: 'engine' })!.state, 'failed')
  // Without numbers, the exit code only counts when it is the one of the tests.
  for (const command of ['npm test | tail -1', 'npm test; ls', 'bun run check 2>&1 | grep fail\necho fim', 'npm test || true']) assert.equal(parseTests(command, 'ok', 0), null, command)
  for (const command of ['npm test', 'cd app && npm test', 'ls; npm test\n', 'npm test && echo fim', 'cat a | npm test']) assert.equal(parseTests(command, 'ok', 0)?.state, 'passed', command)
  assert.equal(parseTests('npm test | tail -1', '', 0, { source: 'engine' })!.state, 'passed')
  const running = parseTests('bun test', output, null, { at: 5 })!
  assert.deepEqual([running.state, running.total, running.failures, running.durationMs], ['running', null, [], null])
})
