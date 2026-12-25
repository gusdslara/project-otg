import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Prova que cada requisito de docs/requisitos.md tem teste que falha sem ele. Cada linha de test/provas/<plataforma>.json diz qual
 * teste protege o requisito numa plataforma e que mudança tira o comportamento do código. Aqui o teste roda inteiro
 * (tem de passar), a mudança é feita, o teste roda de novo (tem de falhar) e o arquivo volta ao que era.
 *
 *   node scripts/provas.ts              tudo (demora: roda também Gradle e Playwright)
 *   node scripts/provas.ts R05 R06:W    só estes requisitos, ou só uma plataforma deles
 *
 * test/provas.test.ts confere o resto a cada rodada da suíte: nenhum requisito sem prova e nenhuma referência quebrada.
 */
export type Platform = 'S' | 'W' | 'A' | 'R'
export const PLATFORMS: Platform[] = ['S', 'W', 'A', 'R']
/** remove: trecho que aparece uma só vez em file. put: o que fica no lugar, sem quebrar a compilação. */
export type Proof = { req: string; platform: Platform; test: string; name: string; file: string; remove: string; put: string }
export const root = join(dirname(fileURLToPath(import.meta.url)), '..')
export const read = (path: string) => readFileSync(join(root, path), 'utf8')
/** waived: requisito que nenhum teste automatizado pode proteger nesta plataforma, com o motivo. */
export const proofs = () => PLATFORMS.map(platform => {
  const { waived, proofs: list } = JSON.parse(read(`test/provas/${platform}.json`)) as { waived: Record<string, string>; proofs: Omit<Proof, 'platform'>[] }
  return { platform, waived, proofs: list.map((proof): Proof => ({ platform, ...proof })) }
})

/** Requisitos escritos em docs/requisitos.md, com as plataformas entre parênteses. */
export function requirements(text = read('docs/requisitos.md')): { id: string; platforms: Platform[]; done: boolean }[] {
  return [...text.matchAll(/^- \[([ x])\] (R\d+) \(([SWAR ]+)\)/gm)].map(([, mark, id, list]) => ({ id: id!, platforms: list!.split(' ') as Platform[], done: mark === 'x' }))
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
type Command = { cwd: string; line: string[]; build?: boolean }
export function command({ test, name, platform }: Pick<Proof, 'test' | 'name' | 'platform'>): Command {
  if (test.startsWith('test/')) return { cwd: '.', line: ['node', '--test', '--test-name-pattern', escaped(name), test] }
  if (test.startsWith('webapp/mock/')) return { cwd: 'webapp', line: ['node', '--test', '--test-name-pattern', escaped(name), test.slice(7)] }
  if (test.startsWith('webapp/src/')) return { cwd: 'webapp', line: ['bunx', 'vitest', 'run', test.slice(7), '-t', escaped(name)] }
  if (test.startsWith('webapp/e2e/')) {
    const kind = /^webapp\/e2e\/(real|base|voz)\//.exec(test)?.[1]
    return { cwd: 'webapp', build: true, line: ['bunx', 'playwright', 'test', ...(kind ? ['-c', `playwright.${kind}.config.ts`] : /a11y/.test(test) ? [] : ['--project=' + (platform === 'A' ? 'celular' : 'desktop')]), test.slice(7), '-g', escaped(name)] }
  }
  const type = test.split('/').at(-1)!.replace('.kt', '')
  if (test.startsWith('android/src/test')) return { cwd: 'android', line: ['gradle', '--no-daemon', '-q', test.includes('/testWear/') ? 'testWearDebugUnitTest' : 'testPhoneDebugUnitTest',
    // Uma suíte que roda em mais de um tamanho de tela põe o tamanho no fim do nome: "nome[192 dp]".
    ...[name, name + '[*'].flatMap(each => ['--tests', `otg.${type}.${each}`])] }
  throw new Error('Teste fora das suítes: ' + test)
}

function run({ cwd, line, build }: Command): { ok: boolean; broken: boolean; output: string } {
  const start = (args: string[]) => {
    const done = spawnSync(args[0]!, args.slice(1), { cwd: join(root, cwd), encoding: 'utf8', timeout: 15 * 60_000, maxBuffer: 1 << 28, env: { ...process.env, OTG_TEST_LOOPBACK: '1' } })
    return { ok: done.status === 0, output: (done.stdout ?? '') + (done.stderr ?? '') + (done.error ? String(done.error) : '') }
  }
  if (build) { const built = start(['bunx', 'vite', 'build']); if (!built.ok) return { ...built, broken: true } }
  const { ok, output } = start(line)
  // Um filtro que não acha nenhum teste também termina bem, e o node conta então o próprio arquivo: só vale quando algum teste passou.
  const empty = line[0] === 'node' && output.includes('✔ ' + line.at(-1) + ' (')
  const none = ok && line[0] !== 'gradle' && (empty || !/(^|\s)(ℹ|#) pass [1-9]|Tests +[1-9]\d* passed|^ +[1-9]\d* passed/m.test(output))
  return { ok: ok && !none, broken: none || /SyntaxError|Transform failed|Compilation error|compileDebug\w*Kotlin|Kotlin FAILED|ERR_MODULE_NOT_FOUND/.test(output), output }
}

/** Testes que já passaram com o código inteiro nesta rodada: outra prova do mesmo teste não precisa repetir. */
const sound = new Set<string>()

function prove(proof: Proof): string | null {
  const path = join(root, proof.file), before = readFileSync(path, 'utf8'), how = command(proof), key = how.line.join(' ')
  const whole = sound.has(key) ? null : run(how)
  if (whole && !whole.ok) return 'o teste já falha (ou não existe) com o código inteiro:\n' + whole.output.slice(-1500)
  sound.add(key)
  try {
    writeFileSync(path, before.replace(proof.remove, () => proof.put))
    const without = run(how)
    if (without.broken) return 'a mudança quebra a compilação, então não prova nada:\n' + without.output.slice(-1500)
    return without.ok ? 'o teste passa mesmo sem o comportamento.' : null
  } finally { writeFileSync(path, before) }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const wanted = process.argv.slice(2), all = proofs().flatMap(part => part.proofs)
  const chosen = all.filter(proof => !wanted.length || wanted.some(item => item === proof.req || item === proof.req + ':' + proof.platform))
  const touched = [...new Set(chosen.map(proof => proof.file))]
  if (!chosen.length) { console.error('Nenhuma prova com esse nome.'); process.exit(2) }
  // Um arquivo com mudança por salvar no git poderia se perder se a máquina caísse no meio de uma prova.
  const dirty = spawnSync('git', ['status', '--porcelain', '--', ...touched], { cwd: root, encoding: 'utf8' }).stdout.trim()
  if (dirty) { console.error('Faça commit destes arquivos antes:\n' + dirty); process.exit(2) }
  if (!existsSync(join(root, 'webapp/node_modules'))) { console.error('Rode bun install em webapp antes.'); process.exit(2) }
  let failed = 0
  for (const proof of chosen) {
    const problem = prove(proof)
    if (problem) failed++
    console.log(`${problem ? '✖' : '✔'} ${proof.req} ${proof.platform} ${proof.test} › ${proof.name}${problem ? '\n  ' + problem.replaceAll('\n', '\n  ') : ''}`)
  }
  console.log(`${chosen.length - failed} de ${chosen.length} provas confirmadas.`)
  process.exit(failed ? 1 : 0)
}
