import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { until } from './kanban/support.ts'
import { alsoSent, type Known, type Open, saidElsewhere, sentAs } from '../src/elsewhere.ts'
import { HOST_MARK } from '../src/orphans.ts'
import { isWorkFolder, mainFolder } from '../src/repos.ts'
import { temporaryFolder } from './temporary.ts'

const talk = (...texts: string[]) => texts.map((text, at) => ({ role: text.startsWith('> ') ? 'user' : 'assistant', text: text.replace('> ', ''), at }))
const found = (entries: ReturnType<typeof talk>, base: number, sent: string[], finished = 0) => saidElsewhere(entries, { base, sent }, finished).map(entry => entry.text)

test('o que o OTG mandou não volta, e o que foi dito depois no terminal chega uma vez', () => {
  const all = talk('> oi', 'olá', '> continue', 'feito', '> continue', 'feito de novo')
  assert.deepEqual(found(all, 0, [sentAs('oi', false), sentAs('continue', false)]), ['continue', 'feito de novo'], 'a mesma palavra dita no terminal é outra mensagem')
  assert.deepEqual(found(all, 0, ['oi', 'continue', 'continue'].map(text => sentAs(text, false))), [])
  assert.deepEqual(found(all, 6, []), [], 'já trazido')
  assert.deepEqual(found([...all, ...talk('> mais', 'ok')], 6, []), ['mais', 'ok'])
})

test('uma mensagem com arquivos vai com outras palavras em volta e ainda é reconhecida', () => {
  assert.deepEqual(found(talk('> [áudio] ouvi: leia\n\nveja', 'certo', '> e agora?', 'pronto'), 0, [sentAs('veja', true)]), ['e agora?', 'pronto'])
})

test('o que foi dito no terminal antes ou no meio do que o OTG mandou também chega, e só isso', () => {
  const all = talk('> dito lá', 'certo', '> segunda no console', 'feito', '> outra de lá', 'pronto', '> terceira no console', 'fim')
  const sent = ['segunda no console', 'terceira no console'].map(text => sentAs(text, false))
  assert.deepEqual(found(all, 0, sent), ['dito lá', 'certo', 'outra de lá', 'pronto'])
  // Nobody followed the conversation before the first one: what is around it stays as it was.
  assert.deepEqual(saidElsewhere(all, { base: 0, sent, old: 1 }).map(row => row.text), ['outra de lá', 'pronto'])
  // Summed up by its program: only what comes after the last one that is still there, and that has an hour.
  assert.deepEqual(found(all, 20, sent), [])
})

test('a resposta ao OTG que ficou guardada depois do que foi dito no terminal não volta como se fosse de lá', () => {
  const all = talk('> segura', '> dito lá', 'certo', 'Pronto.', '> seguinte', 'fim'), known = { base: 0, sent: ['segura', 'seguinte'].map(text => sentAs(text, false)) }
  assert.deepEqual(saidElsewhere(all, known, 0, ['Pronto.', 'fim']).map(row => row.text), ['dito lá', 'certo'])
  // The same answer given to both comes once more, and one from before what was already read takes nothing away.
  assert.deepEqual(saidElsewhere(talk('> segura', '> dito lá', 'Pronto.', 'Pronto.'), { base: 0, sent: known.sent.slice(0, 1) }, 0, ['Pronto.']).map(row => row.text), ['dito lá', 'Pronto.'])
  assert.deepEqual(saidElsewhere(talk('> antes', 'Pronto.', '> segura', '> dito lá', 'certo', 'Pronto.'), { base: 2, sent: known.sent.slice(0, 1) }, 0, ['Pronto.']).map(row => row.text), ['dito lá', 'certo'])
})

test('uma mensagem do OTG que a CLI guardou com outras palavras não volta como dita no terminal', () => {
  const all = talk('> <pedido>ok</pedido>', 'feito', '> dito lá', 'certo', '> segunda no console', 'fim')
  assert.deepEqual(found(all, 0, ['ok', 'segunda no console'].map(text => sentAs(text, false))), ['dito lá', 'certo'])
})

test('depois de muitas mensagens sem uma leitura, as mais antigas são esquecidas e não voltam', () => {
  const texts = Array.from({ length: 450 }, (_, at) => 'mensagem de número ' + at + '.')
  let known: Known = { base: 0, sent: [] }
  for (const text of texts) known = alsoSent(known, text, false)
  assert.equal(known.sent.length, 400)
  assert.deepEqual(saidElsewhere(talk(...texts.flatMap(text => ['> ' + text, 'feito']), '> dito lá', 'certo'), known).map(row => row.text), ['dito lá', 'certo'])
})

test('a pasta de um projeto é a do repositório, e um worktree é do repositório de onde saiu', () => {
  const at = realpathSync(temporaryFolder('otg-pasta-')), main = join(at, 'loja'), side = join(at, 'ao-lado'), loose = join(at, 'solta')
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@exemplo.com', ...args], { stdio: 'ignore' })
  for (const folder of [join(main, 'src/deep'), loose]) mkdirSync(folder, { recursive: true })
  git('init', '-q', main); git('-C', main, 'commit', '-q', '--allow-empty', '-m', 'a'); git('-C', main, 'worktree', 'add', '-q', side)
  assert.equal(mainFolder(join(main, 'src/deep')), main)
  assert.equal(mainFolder(side), main)
  assert.equal(mainFolder(loose), loose)
  // A mark that points to a repository that knows nothing of it is not believed.
  const lie = join(at, 'mentira'); mkdirSync(lie)
  writeFileSync(join(lie, '.git'), 'gitdir: ' + join(main, '.git/worktrees/ao-lado') + '\n')
  assert.equal(mainFolder(lie), lie)
})

test('a mensagem do OTG gravada entre a pergunta e a resposta do terminal não faz a resposta sumir', () => {
  const said = (answers: string[], ...texts: string[]) => saidElsewhere(talk(...texts), { base: 0, sent: [sentAs('segura', false)] }, 0, answers).map(entry => entry.text)
  assert.deepEqual(said(['OTG: segura'], '> dito na CLI', '> segura', 'CLI: dito', 'OTG: segura'), ['dito na CLI', 'CLI: dito'])
  assert.deepEqual(said(['OTG: segura'], '> dito na CLI', '> segura', 'OTG: segura', 'CLI: dito'), ['dito na CLI', 'CLI: dito'])
  // Already answered there, what comes after the message of the OTG is of the OTG, even when its words are not the ones kept here.
  assert.deepEqual(said(['outras palavras'], '> dito na CLI', 'CLI: dito', '> segura', 'OTG: segura'), ['dito na CLI', 'CLI: dito'])
  // Without the answer of the OTG here, nobody knows of whom the only one is: once is better than twice.
  assert.deepEqual(said([], '> dito na CLI', '> segura', 'uma resposta'), ['dito na CLI'])
})

test('nem toda pasta em que uma CLI abriu é um projeto', () => {
  const works = (folder: string, home = '/home/ana') => isWorkFolder(folder, home, ['/home/ana/estado'])
  for (const folder of ['/home/ana/loja', '/home/ana/dev/loja', '/srv/loja', '/data/x/loja']) assert.equal(works(folder), true, folder)
  for (const folder of ['/home/ana', '/home', '/', '/tmp/x/y', '/etc/caddy', '/srv', '/home/ana/.config/x', '/home/ana/loja/node_modules/a', '/home/ana/estado/cards/7']) assert.equal(works(folder), false, folder)
  assert.equal(works('/data/data/com.termux/files/home/loja', '/data/data/com.termux/files/home'), true)
})

for (const [program, agent, args] of [['agy', 'antigravity', '--conversation'], ['codex', 'codex', 'resume']] as const) test('a conversa aberta num terminal de verdade é achada com o nome dele, e some ao fechar: ' + program,
  { skip: process.platform !== 'linux' && 'só no Linux' || !existsSync('/usr/bin/script') && 'sem o script(1), que abre o terminal' }, async () => {
    const at = temporaryFolder('otg-tty-'), id = randomUUID()
    writeFileSync(join(at, program + '.cjs'), 'process.stdin.resume()')
    // These tests may run inside a conversation of the OTG, and what it opened itself does not count.
    const child = spawn('/usr/bin/script', ['-qec', 'tty; exec "' + process.execPath + '" "' + join(at, program + '.cjs') + '" ' + args + ' ' + id, '/dev/null'], { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, [HOST_MARK]: undefined } })
    // Asked by another process, as the service is: what it opened itself does not count.
    const seen = () => (JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', 'import { openPrograms } from ' + JSON.stringify(new URL('../src/elsewhere.ts', import.meta.url).href) + '; console.log(JSON.stringify([...openPrograms()]))'], { encoding: 'utf8' })) as [string, Open][]).find(([key]) => key === agent + ':' + id)?.[1]
    let said = ''
    child.stdout.setEncoding('utf8').on('data', text => { said += text })
    try {
      const tty = await until(() => /\/dev\/(pts\/\d+)\s/.exec(said)?.[1], 'o terminal abrir'), open = await until(seen, 'o programa abrir')
      assert.equal(open.tty, tty)
    } finally { child.kill() }
    await until(() => !seen(), 'o programa fechar')
  })
