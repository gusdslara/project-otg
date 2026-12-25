import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { command, proofs, read, requirements, root } from '../scripts/provas.ts'

test('todo requisito tem, em cada plataforma dele, um teste que o protege', () => {
  const list = requirements()
  assert.ok(list.length > 30, 'docs/requisitos.md mudou de formato')
  for (const { platform, waived, proofs: found } of proofs()) {
    const asked = list.filter(item => item.platforms.includes(platform)).map(item => item.id)
    assert.deepEqual(asked.filter(id => !waived[id] && !found.some(proof => proof.req === id)), [], platform + ': requisitos sem teste')
    assert.deepEqual([...Object.keys(waived), ...found.map(proof => proof.req)].filter(id => !asked.includes(id)), [], platform + ': requisitos que não são desta plataforma')
    assert.deepEqual(Object.entries(waived).filter(([id, reason]) => reason.length < 20 || found.some(proof => proof.req === id)), [], platform + ': dispensa sem motivo ou desnecessária')
  }
})

test('as provas apontam para testes e trechos de código que existem', () => {
  const broken = proofs().flatMap(part => part.proofs).flatMap(proof => {
    const say = (reason: string) => [`${proof.req} ${proof.platform}: ${reason}`]
    if (!existsSync(join(root, proof.test))) return say('não existe ' + proof.test)
    if (!existsSync(join(root, proof.file))) return say('não existe ' + proof.file)
    if (!read(proof.test).includes(proof.name)) return say(`${proof.test} não tem “${proof.name}”`)
    if (/(^|\/)(test\w*|e2e|mock|androidTest\w*)\//.test(proof.file) || /\.(test|spec)\./.test(proof.file)) return say(proof.file + ' é teste, não o código protegido')
    if (read(proof.file).split(proof.remove).length !== 2) return say(`o trecho retirado precisa aparecer uma vez em ${proof.file}`)
    command(proof)
    return proof.put === proof.remove ? say('a mudança não muda nada') : []
  })
  assert.deepEqual(broken, [])
})

test('o teste de cada suíte do console roda no programa dela: vitest, contrato ou navegador', () => {
  const line = (path: string) => { const { cwd, line, build = false } = command({ test: path, name: 'soma (dois)', platform: 'W' }); return [cwd, line.join(' '), build] }
  assert.deepEqual(line('webapp/src/lib/soma.test.ts'), ['webapp', 'bunx vitest run src/lib/soma.test.ts -t soma \\(dois\\)', false])
  assert.deepEqual(line('webapp/mock/soma.test.ts'), ['webapp', 'node --test --test-name-pattern soma \\(dois\\) mock/soma.test.ts', false])
  assert.deepEqual(line('webapp/e2e/soma.spec.ts'), ['webapp', 'bunx playwright test --project=desktop e2e/soma.spec.ts -g soma \\(dois\\)', true])
  assert.deepEqual(line('webapp/e2e/real/soma.spec.ts'), ['webapp', 'bunx playwright test -c playwright.real.config.ts e2e/real/soma.spec.ts -g soma \\(dois\\)', true])
  assert.throws(() => line('docs/soma.md'), /Teste fora das suítes/)
})

test('o teste do relógio roda na suíte dele, em todos os tamanhos de tela; o comum e o do celular, na do celular', () => {
  const line = (path: string) => { const { cwd, line } = command({ test: path, name: 'soma', platform: 'R' }); return [cwd, line.join(' ')] }
  assert.deepEqual(line('android/src/testWear/kotlin/otg/SomaTest.kt'), ['android', 'gradle --no-daemon -q testWearDebugUnitTest --tests otg.SomaTest.soma --tests otg.SomaTest.soma[*'])
  for (const suite of ['test', 'testPhone']) assert.deepEqual(line(`android/src/${suite}/kotlin/otg/SomaTest.kt`), ['android', 'gradle --no-daemon -q testPhoneDebugUnitTest --tests otg.SomaTest.soma --tests otg.SomaTest.soma[*'])
})

test('cada item de docs/requisitos.md é lido com as plataformas dele, marcado ou não', () => {
  assert.deepEqual(requirements('## Parte\n- [ ] R01 (S W) Um\n  - Situação: falta.\n- [x] R02 (R) Dois\n'),
    [{ id: 'R01', platforms: ['S', 'W'], done: false }, { id: 'R02', platforms: ['R'], done: true }])
})

test('uma prova só vale se o teste passa inteiro e cai sem o comportamento, e o arquivo volta ao que era', () => {
  // A small project of its own, so nothing here touches the files of this one.
  const dir = mkdtempSync(join(tmpdir(), 'otg-provas-'))
  const put = (path: string, text: string) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text) }
  const code = "export const soma = (a: number, b: number) => a + b\nexport const nome = 'soma'\n"
  const proof = (req: string, remove: string, put: string, name = 'soma dois números') => ({ req, test: 'test/soma.test.ts', name, file: 'src/soma.ts', remove, put })
  try {
    put('package.json', '{"type":"module"}')
    put('scripts/provas.ts', read('scripts/provas.ts'))
    put('webapp/node_modules/vazio', '')
    put('src/soma.ts', code)
    put('test/soma.test.ts', "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { soma } from '../src/soma.ts'\ntest('soma dois números', () => assert.equal(soma(2, 3), 5))\n")
    for (const platform of ['W', 'A', 'R']) put(`test/provas/${platform}.json`, '{"waived":{},"proofs":[]}')
    put('test/provas/S.json', JSON.stringify({ waived: {}, proofs: [
      proof('R01', 'a + b', 'a - b'), proof('R02', "'soma'", "'outro'"), proof('R03', 'a + b', 'a + '), proof('R04', 'a + b', 'a - b', 'teste que não existe'),
    ] }))
    // The runner of this file must not be taken for the one of the small project.
    const { NODE_TEST_CONTEXT: _, ...env } = process.env
    const run = () => {
      const { status, stdout, stderr } = spawnSync(process.execPath, ['scripts/provas.ts'], { cwd: dir, env, encoding: 'utf8' })
      // The syntax error of R03 is expected: it must not look like one of this file when this test fails.
      return { status, output: (stdout + stderr).replaceAll('SyntaxError', 'erro de sintaxe') }
    }
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Teste', '-c', 'user.email=teste@example.invalid', ...args], { cwd: dir, stdio: 'ignore' })
    git('init', '-q')
    const refused = run()
    assert.deepEqual([refused.status, /Faça commit destes arquivos antes/.test(refused.output)], [2, true])
    git('add', '-A')
    git('commit', '-qm', 'inicio')
    const { status, output } = run()
    assert.equal(status, 1)
    assert.match(output, /^✔ R01 S /m)
    assert.match(output, /^✖ R02 S .*\n +o teste passa mesmo sem o comportamento/m)
    assert.match(output, /^✖ R03 S .*\n +a mudança quebra a compilação/m)
    assert.match(output, /^✖ R04 S .*\n +o teste já falha \(ou não existe\)/m)
    assert.match(output, /^1 de 4 provas confirmadas\.$/m)
    assert.equal(readFileSync(join(dir, 'src/soma.ts'), 'utf8'), code)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
