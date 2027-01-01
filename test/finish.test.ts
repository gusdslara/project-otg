import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import type { Data } from '../src/common.ts'
import { conclusion, factsOf, workOf, type Facts } from '../src/finish.ts'
import { endBackground } from '../src/messages.ts'
import { temporaryFolder } from './temporary.ts'

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@exemplo.com', '-c', 'commit.gpgSign=false', ...args], { cwd, stdio: 'pipe' }).toString()
/** A clone with one commit already sent, made before the conversation. */
function clone() {
  const root = temporaryFolder('otg-fim-'), dir = join(root, 'loja')
  git(root, 'init', '-q', '--bare', 'origem.git'); git(root, 'clone', '-q', join(root, 'origem.git'), 'loja')
  writeFileSync(join(dir, 'a.ts'), '1'); git(dir, 'add', '.')
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@exemplo.com', 'commit', '-qm', 'começo'], { cwd: dir, env: { ...process.env, GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z' } })
  git(dir, 'push', '-q', 'origin', 'HEAD')
  return { root, dir }
}
const start = Date.now() - 1000
let at = 0
const row = (role: string, text: string, tool?: Data): Data => ({ sequence: ++at, role, text, at: start, ...(tool ? { tool } : {}) })
const edit = (path: string) => row('tool', '', { name: 'Edit', kind: 'edit', state: 'done', diff: [{ path }] })
const run = (input: string, output = '', state = 'done') => row('tool', '', { name: 'Bash', kind: 'command', state, input, output })
/** Two rows in each page, so the walk back is also tested. */
const pages = (rows: Data[]) => (before = Infinity) => rows.filter(item => item.sequence < before).slice(-2)
const see = async (rows: Data[], cwd: string, change: Data = {}): Promise<Facts> => factsOf(workOf(pages(rows), cwd), { todos: [], tests: null, ...change } as any, cwd)

test('arquivo sem commit, commit sem push e, depois de enviado, nada em aberto', async () => {
  const { dir } = clone(), rows = [row('user', 'mude a loja'), edit('a.ts'), row('assistant', 'Pronto!')]
  writeFileSync(join(dir, 'a.ts'), '2')
  assert.deepEqual(await see(rows, dir), { pending: ['Sem commit em loja: a.ts.'], doubts: [] })
  git(dir, 'commit', '-qam', 'muda')
  assert.deepEqual(await see(rows, dir), { pending: ['Commits sem push em loja: 1.'], doubts: [] })
  git(dir, 'push', '-q', 'origin', 'HEAD')
  assert.deepEqual(await see(rows, dir), { pending: [], doubts: [] })
})

test('o que mudou por comando também conta, e em outra pasta para onde a conversa foi', async () => {
  const { root, dir } = clone()
  mkdirSync(join(root, 'outra'))
  writeFileSync(join(dir, 'novo.ts'), 'x')
  const rows = [row('user', 'crie o arquivo'), run('cd ' + dir + ' && printf x > novo.ts'), row('assistant', 'Feito')]
  assert.deepEqual(await see(rows, join(root, 'outra')), { pending: [], doubts: ['Mudou durante a conversa e está sem commit em ' + basename(dir) + ': novo.ts.'] })
  // A conversation that only answered did not leave it there.
  assert.deepEqual(await see([row('user', 'o que é isto?'), row('assistant', 'Uma loja.')], dir), { pending: [], doubts: [] })
})

test('commit e arquivo de outra conversa na mesma pasta não são cobrados desta', async () => {
  const { dir } = clone(), other = (file: string, title: string) => { writeFileSync(join(dir, file), title); git(dir, 'add', file); git(dir, 'commit', '-qm', title) }
  const rows = [row('user', 'mude a loja'), edit('a.ts'), run('ls')]
  other('sala.ts', 'a sala vira escritório'); writeFileSync(join(dir, 'sala.ts'), 'mais')
  const beside = workOf(pages([row('user', 'faça a sala'), edit('sala.ts')]), dir)
  assert.deepEqual(await factsOf(workOf(pages(rows), dir), { todos: [], tests: null } as any, dir, () => [beside]), { pending: [], doubts: [] })
  assert.deepEqual((await see(rows, dir)).doubts, ['Mudou durante a conversa e está sem commit em loja: sala.ts.'], 'de ninguém conhecido, é dito')
  // Its own ones are, by the file it edited, by the title it typed, and by the name git told.
  other('a.ts', 'preço'); assert.deepEqual((await see(rows, dir)).pending, ['Commits sem push em loja: 1.'])
  other('b.ts', 'estoque novo'); rows.push(run('node gera.js; git add -A; git commit -qm "estoque novo"')); assert.deepEqual((await see(rows, dir)).pending, ['Commits sem push em loja: 2.'])
  other('c.ts', 'pelo editor'); rows.push(run('git commit', '[main ' + git(dir, 'rev-parse', '--short', 'HEAD').trim() + '] pelo editor\n 1 file changed')); assert.deepEqual((await see(rows, dir)).pending, ['Commits sem push em loja: 3.'])
})

test('comando em segundo plano só deixa dúvida enquanto o resultado não chegou', async () => {
  const { dir } = clone(), doubt = 'Um comando ficou em segundo plano, sem resultado.', ask = row('user', 'rode os testes')
  const doubts = async (...rows: Data[]) => (await see([ask, ...rows], dir)).doubts
  const forms = ['Command running in background with ID: b1. Output is being written to: /tmp/b1.output.', 'Command was moved to the background (ID: b1) after running for 180s. Output is being written to: /tmp/b1.output.',
    'Command was manually backgrounded by user with ID: b1.', 'Command did not complete within its 3s timeout and was moved to the background (ID: b1).']
  for (const text of forms) assert.deepEqual(await doubts(run('bun test', text)), [doubt], text)
  assert.deepEqual(await doubts(run('sed -n 1,9p finish.test.ts', "run('deployer up', 'Command running in background with ID: 1')")), [], 'ler um arquivo que fala disso')
  assert.deepEqual(await doubts(run('grep -n test a.ts', '66: running in the background')), [])
  const left = run('bun test', forms[0]!)
  for (const [status, summary, state, output] of [['completed', 'completed (exit code 0)', 'done', '12 pass'], ['failed', 'failed with exit code 3', 'error', 'Exit code 3\n12 pass'], ['stopped', 'was stopped', 'error', '12 pass']] as const) {
    const tool = endBackground(left.tool, status, summary, '12 pass\n')
    assert.deepEqual([tool.state, tool.output], [state, output])
    assert.deepEqual(await doubts({ ...left, tool }), [], status)
  }
  // Cut by a restart: the AI was told to check it when it went on, so its answer after that is what counts.
  assert.deepEqual(await doubts(left, { ...row('system', 'O serviço reiniciou. A IA continuou de onde parou.'), resumed: true }, row('assistant', 'Passaram.')), [])
  // The request is far from the end, in another page.
  const before = run('bun test', forms[0]!)
  assert.deepEqual((await see([before, row('user', 'obrigado'), run('ls'), run('ls'), run('ls')], dir)).doubts, [])
})

test('deploy pedido só conta quando rodou depois da última mudança e deu certo', async () => {
  const { dir } = clone(), ask = row('user', 'corrija e faça o deploy'), missing = 'Nenhum deploy foi visto depois da última mudança.'
  const doubts = async (...rows: Data[]) => (await see([ask, ...rows], dir)).doubts
  assert.deepEqual(await doubts(edit('a.ts')), [missing])
  assert.deepEqual(await doubts(edit('a.ts'), run('deployer up', 'No ar.')), [])
  assert.deepEqual(await doubts(edit('a.ts'), run("ssh -n vps 'timeout 400 bash ~/copia/publicar.sh 2>&1'", 'health 200')), [], 'um roteiro de publicar no servidor')
  for (const wrong of [run('cat deploy/compose.yaml'), run('deployer up --dry-run'), run('deployer up | tail', 'Error: sem conexão'), run('deployer up', '', 'error'), run('git commit -m "deploy"')]) assert.deepEqual(await doubts(edit('a.ts'), wrong), [missing], wrong.tool.input)
  assert.deepEqual(await doubts(run('deployer up', 'No ar.'), edit('a.ts')), [missing], 'mudou depois de publicar')
  assert.deepEqual(await doubts(edit('a.ts'), run('deployer up', 'Command running in background with ID: 1')), ['Um comando ficou em segundo plano, sem resultado.', missing])
  assert.deepEqual((await see([row('user', 'corrija, mas não faça deploy'), edit('a.ts')], dir)).doubts, [])
  // A project that is published this way is asked about even when nobody spoke of it.
  writeFileSync(join(dir, 'vps-deploy.json'), '{}'); git(dir, 'add', '.'); git(dir, 'commit', '-qm', 'x'); git(dir, 'push', '-q', 'origin', 'HEAD')
  assert.deepEqual((await see([row('user', 'corrija'), edit('a.ts')], dir)).doubts, [missing])
})

test('depois de publicar, mudar só teste ou documento não pede outro deploy', async () => {
  const { dir } = clone(), ask = row('user', 'corrija e faça o deploy'), missing = 'Nenhum deploy foi visto depois da última mudança.'
  const commit = (file: string, title: string) => { mkdirSync(join(dir, 'docs'), { recursive: true }); writeFileSync(join(dir, file), title); git(dir, 'add', '.'); git(dir, 'commit', '-qm', title); git(dir, 'push', '-q', 'origin', 'HEAD') }
  const shipped = [ask, edit('a.ts'), run('deployer up', 'No ar.')]
  const doubts = async (...rows: Data[]) => (await see([...shipped, ...rows], dir)).doubts
  // A quiet commit tells no name: it is known by its title.
  commit('a.test.ts', 'test: a hora pode cair no ano seguinte')
  assert.deepEqual(await doubts(run('git commit -qam "test: a hora pode cair no ano seguinte"; git push')), [])
  assert.deepEqual(await doubts(edit('docs/uso.md')), [])
  assert.deepEqual(await doubts(edit('docs/uso.md'), edit('b.ts')), [missing])
  assert.deepEqual(await doubts(run('git commit -qm "o que não existe"')), [missing], 'sem saber o que mudou, a dúvida fica')
  commit('b.ts', 'fix: soma')
  assert.deepEqual(await doubts(run('git commit -qam "test: a hora pode cair no ano seguinte"'), run('git commit -qam "fix: soma"')), [missing])
})

test('teste que falhou antes do último pedido é dúvida, não pendência: pode ter passado onde a máquina não vê', async () => {
  const rows = [{ ...row('user', 'corrija o teste'), at: 1000 }, row('assistant', 'Corrigi, e o CI passou.'), { ...row('user', 'e por que religar?'), at: 3000 }]
  const old = 'Os testes falharam em um pedido anterior e não rodaram de novo.'
  assert.deepEqual(await see(rows, '/', { tests: { state: 'failed', at: 2000 } }), { pending: [], doubts: [old] })
  assert.deepEqual(await see(rows, '/', { tests: { state: 'failed', at: 4000 } }), { pending: ['Os últimos testes falharam.'], doubts: [] })
  assert.equal(conclusion({ pending: [], doubts: [old] }, { finished: true, certain: true, missing: [] }, 1, true).state, 'complete', 'a IA voltou, explicou, e quem leu aceitou')
})

test('tarefa aberta e teste vermelho seguram; a IA que confere só tira, nunca dá por feito o que está aberto', async () => {
  const facts = await see([row('user', 'faça')], '/', { todos: [{ text: 'a', state: 'completed' }, { text: 'b', state: 'pending' }], tests: { state: 'failed' } })
  assert.deepEqual(facts.pending, ['Tarefas da lista ainda abertas: 1.', 'Os últimos testes falharam.'])
  const clear: Facts = { pending: [], doubts: [] }, yes = { finished: true, certain: true, missing: [] }
  const state = (...input: Parameters<typeof conclusion>) => conclusion(...input).state
  assert.equal(state(clear, yes), 'complete')
  assert.equal(state(facts, yes), 'pending')
  assert.equal(state({ pending: [], doubts: ['x'] }, yes), 'unsure')
  assert.equal(state(clear, null), 'unsure')
  assert.equal(state(clear, { ...yes, certain: false }), 'unsure')
  assert.equal(state(clear, { ...yes, finished: false }), 'unsure')
  assert.deepEqual(conclusion(clear, { finished: false, certain: true, missing: ['Fazer o commit'] }, 5), { state: 'pending', items: ['Fazer o commit'], at: 5 })
  for (const item of [conclusion(clear, null), conclusion(clear, { ...yes, certain: false })]) assert.ok(item.items.length, 'sempre diz por quê')
})

test('quem confere recebe o que foi respondido a cada pedido, também quando a resposta está em outra página', () => {
  const rows = [row('user', 'planeje o robô'), run('ls'), run('cat a'), row('assistant', 'Começo pelo plano.'), run('ls'), row('assistant', 'O plano está pronto.'), row('user', 'e agora?'), row('user', 'faça o deploy'), run('ls'), row('assistant', 'No ar.')]
  const work = workOf(pages(rows), '/')
  assert.deepEqual([work.requests, work.answers], [['planeje o robô', 'e agora?', 'faça o deploy'], ['O plano está pronto.', '', 'No ar.']])
})
