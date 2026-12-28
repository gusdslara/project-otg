import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'
import { createGit } from '../../src/engine/git.ts'
import type { Turn } from '../../src/engine/ports.ts'
import { scene, soma } from '../kanban/scene.ts'
import { errors, localEnv, remoteEnv, repository, sh, skip, startPostgres, stopCluster, temporary, until } from '../kanban/support.ts'

await startPostgres()
after(async () => { await stopCluster(); assert.deepEqual(errors, []) })

const ends = (list: Partial<Turn>[]) => (message: Parameters<typeof soma>[0]) => message.role === 'coder' && message.n <= list.length ? list[message.n - 1] : soma(message)
const NO_NETWORK = { state: 'error' as const, reason: 'O Antigravity ficou sem rede e parou antes de terminar.', network: true, heard: true, begun: true }
const FELL = { state: 'interrupted' as const, stoppedBy: 'restart' as const, heard: true, begun: true }

test('card com a IA sem rede: não testa, não abre PR nem chama a pessoa; segue quando a rede volta', { skip }, async () => {
  const s = await scene(ends(Array(5).fill(NO_NETWORK)))
  try {
    // Until the third message nobody can tell; then it is known to be away.
    let back = false
    const engine = s.start({ sessions: { ...s.agents.sessions, online: async () => back || s.agents.messages.length < 3 ? undefined : false } })
    const { id } = await s.create(s.project.id)
    const waiting = await s.drive(engine, id, card => /Esperando a internet/.test(card.doing ?? card.situationText ?? ''), 'espera a internet')
    assert.deepEqual([waiting.column, waiting.stage, waiting.flag, waiting.pr, s.hub.prs.length], ['coding', 'coding', null, null, 0])
    assert.equal(s.agents.messages.length, 3, 'sem internet, ninguém tenta')
    back = true
    const done = await s.drive(engine, id, s.settled)
    // Five falls of the network, more than the three stops of its own that a turn may have.
    assert.deepEqual([done.column, done.flag, s.hub.prs.length, s.hub.state.merges], ['delivered', null, 1, 1])
    assert.match(s.agents.messages[1]!.text, /conexão com o serviço da IA caiu.*ninguém interrompeu/s)
  } finally { await s.close() }
})

test('reinícios do OTG no mesmo turno não contam nas três paradas, e a IA recebe o que faltou ouvir', { skip }, async () => {
  const s = await scene(ends([{ ...FELL, heard: false, begun: false }, { ...FELL, heard: false }, FELL, FELL, FELL, FELL]))
  try {
    const engine = s.start(), { id } = await s.create(s.project.id)
    const done = await s.drive(engine, id, s.settled)
    assert.deepEqual([done.column, done.flag, s.hub.prs.length], ['delivered', null, 1])
    const said = s.agents.messages.filter(item => item.role === 'coder').map(item => item.text)
    assert.ok(said[1]!.startsWith(said[0]!), 'a conversa nem tinha começado: vai o card inteiro')
    assert.ok(said[2]!.includes('reiniciou no meio') && said[2]!.endsWith(said[0]!), 'talvez não tenha ouvido: vai junto')
    assert.ok(!said[4]!.includes(said[0]!), 'depois que ouviu, não se repete')
  } finally { await s.close() }
})

test('parada da própria IA continua contando, e quedas sem fim acabam chamando a pessoa', { skip }, async () => {
  const s = await scene(ends(Array(4).fill({ state: 'interrupted', stoppedBy: 'agent' })))
  try {
    const engine = s.start(), { id } = await s.create(s.project.id)
    assert.match((await s.drive(engine, id, s.settled)).flagReason, /parou várias vezes seguidas/)
  } finally { await s.close() }
  const w = await scene(ends(Array(11).fill(FELL)))
  try {
    const engine = w.start(), { id } = await w.create(w.project.id)
    assert.match((await w.drive(engine, id, w.settled)).flagReason, /reiniciou 10 vezes seguidas/)
    await w.act(id, 'resume')
    assert.equal((await w.drive(engine, id, w.settled)).column, 'delivered')
  } finally { await w.close() }
})

test('index.lock de uma queda, na pasta do card, não para o card; o da pasta da pessoa não é tocado', { skip }, async () => {
  const old = (file: string) => { writeFileSync(file, ''); utimesSync(file, 1, 1) }
  const s = await scene(message => {
    if (message.role === 'coder' && message.n === 1) old(resolve(message.cwd, sh(message.cwd, 'rev-parse', '--git-path', 'index.lock')))
    return soma(message)
  })
  try {
    const person = join(s.repo.checkout, '.git', 'index.lock')
    old(person)
    const git = createGit({ env: remoteEnv, localEnv, cards: s.base.worktrees, lockMs: 50 })
    const engine = s.start({ git }), { id } = await s.create(s.project.id)
    const done = await s.drive(engine, id, s.settled)
    assert.deepEqual([done.column, done.flag, s.hub.prs.length], ['delivered', null, 1])
    assert.ok(!s.failures.length, s.failures.join('\n'))
    assert.equal(await git.unlock(s.repo.checkout), false)
    assert.ok(existsSync(person))
  } finally { await s.close() }
})

test('a trava só sai quando ninguém vivo a segura e já passou um tempo', { skip }, async () => {
  const s = await scene()
  const cards = s.base.worktrees, git = createGit({ env: remoteEnv, localEnv, cards, lockMs: 400 }), dir = join(cards, 'card')
  await git.addDetached(s.repo.checkout, dir, 'HEAD')
  const lock = join(/^gitdir: (.+)$/m.exec(readFileSync(join(dir, '.git'), 'utf8'))![1]!, 'index.lock')
  // A real git, waiting for its input inside the folder.
  const alive = spawn('git', ['cat-file', '--batch'], { cwd: dir, stdio: ['pipe', 'ignore', 'ignore'] })
  try {
    writeFileSync(lock, '')
    utimesSync(lock, 1, 1)
    await until(() => existsSync('/proc/' + alive.pid + '/cwd') && /^git\0/.test(readFileSync('/proc/' + alive.pid + '/cmdline', 'utf8')))
    assert.deepEqual([await git.unlock(dir), existsSync(lock)], [false, true])
    alive.stdin.end()
    await new Promise(done => alive.once('exit', done))
    writeFileSync(lock, '')
    utimesSync(lock, new Date(), new Date())
    const started = Date.now()
    assert.equal(await git.unlock(dir), true)
    assert.ok(Date.now() - started >= 300 && !existsSync(lock), 'a recente espera um pouco')
  } finally { alive.kill(); await s.close() }
})

const adminOf = (dir: string) => /^gitdir: (.+)$/m.exec(readFileSync(join(dir, '.git'), 'utf8'))![1]!
const oldLock = (dir: string) => { const lock = join(adminOf(dir), 'index.lock'); writeFileSync(lock, ''); utimesSync(lock, 1, 1); return lock }

test('pasta cortada no meio do checkout: a trava fica, um commit é recusado, e ela é refeita inteira', async () => {
  const repo = repository(), root = temporary('metade'), dir = join(root, 'card'), git = createGit({ env: remoteEnv, localEnv, cards: root, lockMs: 50 })
  try {
    await git.fetch(repo.checkout, 'main')
    await git.addWorktree(repo.checkout, dir, 'feature/1-a', git.target('main'))
    assert.equal(git.whole(dir), true)
    const before = sh(dir, 'ls-files')
    rmSync(join(adminOf(dir), 'index'))
    rmSync(join(dir, before.split('\n').at(-1)!))
    writeFileSync(join(adminOf(dir), 'locked'), 'initializing')
    const lock = oldLock(dir)
    assert.deepEqual([git.whole(dir), await git.unlock(dir), existsSync(lock)], [false, false, true])
    await assert.rejects(git.commitAll(dir, 'perderia arquivos'), /incompleta/)
    await git.discard(repo.checkout, dir)
    assert.equal(existsSync(dir), false)
    await git.addWorktree(repo.checkout, dir, 'feature/1-a', null)
    assert.deepEqual([git.whole(dir), sh(dir, 'ls-files'), await git.clean(dir)], [true, before, true])
    // The same without what tells the folder from any other: git still has it as one that is being made.
    writeFileSync(join(adminOf(dir), 'locked'), 'initializing')
    rmSync(join(dir, '.git'))
    await git.discard(repo.checkout, dir)
    await git.addWorktree(repo.checkout, dir, 'feature/1-a', null)
    assert.equal(git.whole(dir), true)
    await assert.rejects(git.discard(repo.checkout, repo.checkout), /inválida/)
  } finally { repo.remove(); rmSync(root, { recursive: true, force: true }) }
})

test('pasta com um git ainda vivo dentro só é removida depois que ele termina', { skip: process.platform !== 'linux' }, async () => {
  const repo = repository(), root = temporary('viva'), dir = join(root, 'card'), git = createGit({ env: remoteEnv, localEnv, cards: root })
  await git.addDetached(repo.checkout, dir, 'HEAD')
  const alive = spawn('git', ['cat-file', '--batch'], { cwd: dir, stdio: ['pipe', 'ignore', 'ignore'] })
  try {
    await until(() => /^git\0/.test(readFileSync('/proc/' + alive.pid + '/cmdline', 'utf8')))
    let gone = false
    const work = git.discard(repo.checkout, dir).then(() => { gone = true })
    await new Promise(done => setTimeout(done, 400))
    assert.deepEqual([gone, existsSync(dir)], [false, true])
    alive.stdin.end()
    await work
    assert.equal(existsSync(dir), false)
  } finally { alive.kill(); repo.remove(); rmSync(root, { recursive: true, force: true }) }
})

test('pasta de card apontada para outro worktree da pessoa: a trava de lá não é tocada', async () => {
  const repo = repository(), root = temporary('trocada'), dir = join(root, 'card'), mine = join(repo.folder, 'minha'), git = createGit({ env: remoteEnv, localEnv, cards: root, lockMs: 50 })
  try {
    sh(repo.checkout, 'worktree', 'add', '-q', '-b', 'minha', mine)
    await git.addDetached(repo.checkout, dir, 'HEAD')
    const lock = oldLock(mine)
    writeFileSync(join(dir, '.git'), 'gitdir: ' + adminOf(mine) + '\n')
    assert.deepEqual([await git.unlock(dir), existsSync(lock)], [false, true])
  } finally { repo.remove(); rmSync(root, { recursive: true, force: true }) }
})

test('arquivo que a queda de energia deixou vazio na pasta da publicação volta a ser o do commit', { skip }, async () => {
  const seen: string[] = []
  const s = await scene(soma, { deployCommand: 'publicar', autoPublish: true })
  try {
    const engine = s.start({ deployer: { ...s.base.deployer, async publish({ cwd, started }) { started(); seen.push(readFileSync(join(cwd, 'soma.txt'), 'utf8')); if (seen.length === 1) writeFileSync(join(cwd, 'soma.txt'), ''); return { ok: seen.length > 1, output: '' } } } })
    const { id } = await s.create(s.project.id)
    assert.equal((await s.drive(engine, id, s.settled)).hold, 'deploy')
    await s.act(id, 'retry')
    await s.drive(engine, id, card => card.column === 'delivered')
    assert.deepEqual(seen, ['soma 1\n', 'soma 1\n'])
  } finally { await s.close() }
})
