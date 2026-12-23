import assert from 'node:assert/strict'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import type { Data } from '../../src/common.ts'
import { localApi } from '../../src/engine/api.ts'
import { Diary } from '../../src/engine/diary.ts'
import { createGit } from '../../src/engine/git.ts'
import { createEngine, type Engine, type EngineOptions } from '../../src/engine/index.ts'
import type { Deployer, Turn } from '../../src/engine/ports.ts'
import { closeLater, errors, fakeGithub, fakeSessions, kanban, localEnv, remoteEnv, repository, sh, skip, startPostgres, stopCluster, temporary, until, verdict } from './support.ts'

await startPostgres()
after(async () => { await stopCluster(); assert.deepEqual(errors, []) })

type Behave = Parameters<typeof fakeSessions>[0]
const soma: Behave = message => {
  if (message.role === 'reviewer') return verdict(message.text)
  writeFileSync(join(message.cwd, 'soma.txt'), 'soma ' + message.n + '\n')
}

async function scene(behave: Behave = soma, settings: Data = {}, extra: Partial<EngineOptions> = {}) {
  const w = await kanban()
  const repo = repository()
  const hub = fakeGithub(repo)
  const agents = fakeSessions(behave)
  const root = temporary('worktrees')
  const file = join(root, 'diario.sqlite')
  const diary = new Diary(file)
  const published: string[] = []
  const web = { healthy: true, ok: true }
  const deployer: Deployer = { async publish({ sha }) { published.push(sha); return { ok: web.ok, output: 'saida' } }, async healthy() { return web.healthy } }
  const failures: unknown[] = []
  const base: EngineOptions = {
    api: localApi('casa', w.service.handleHost), sessions: agents.sessions, git: createGit({ env: remoteEnv, localEnv }), github: hub.github, deployer, diary,
    projects: () => [{ path: repo.checkout, name: 'app', repo: 'dono/app' }], worktrees: join(root, 'cards'), mcpUrl: 'http://127.0.0.1:1/mcp',
    pollMs: 3, retryMs: 1, health: { tries: 2, everyMs: 1 }, onError: error => { failures.push(error) }, ...extra,
  }
  const engines: Engine[] = []
  const start = (options: Partial<EngineOptions> = {}) => { const engine = createEngine({ ...base, ...options }); engines.push(engine); return engine }
  const project = await w.project({ autoStart: true, autoReview: true, testCommand: 'sh teste.sh', ...settings }, repo.checkout)
  /** Keeps the engine working until the card satisfies the condition. */
  const drive = async (engine: Engine, id: string, check: (card: Data) => unknown, label = '') => {
    try {
      return await until(async () => { await engine.tick(); const card = await w.card(id); return check(card) ? card : null }, label)
    } catch (error) {
      const card = await w.card(id)
      throw new Error((error as Error).message + ' ' + JSON.stringify([card.column, card.stage, card.flag, card.flagReason, failures.map(String).slice(-3)]))
    }
  }
  const settled = (card: Data) => card.flag || card.column === 'delivered'
  let closed: Promise<void> | undefined
  const close = () => closed ??= (async () => {
    // An engine that "lost power" keeps a call that never returns.
    for (const engine of engines) await Promise.race([engine.stop(), wait(500, undefined, { ref: false })])
    diary.close()
    await w.service.close()
    repo.remove()
    rmSync(root, { recursive: true, force: true })
  })()
  closeLater(close)
  return { ...w, repo, hub, agents, diary, published, web, failures, base, start, project, drive, settled, close }
}

test('do card à entrega: testes, PR, review, merge, publicação e endereço conferido', { skip }, async () => {
  const s = await scene(soma, { deployCommand: 'publicar', autoPublish: true })
  sh(s.repo.checkout, 'checkout', '-q', '-b', 'trabalho-do-usuario')
  writeFileSync(join(s.repo.checkout, 'rascunho.txt'), 'não mexer')
  const { id } = await s.create(s.project.id)
  const card = await s.drive(s.start(), id, s.settled)
  assert.deepEqual([card.column, card.stage, card.flag], ['delivered', 'done', null])
  assert.deepEqual([card.pr.state, card.tests.state, card.review.state, card.branch], ['merged', 'passed', 'approved', 'feature/1-somar-numeros'])
  assert.equal(card.tests.sha, card.review.sha)
  assert.deepEqual([card.deployment.healthy, card.deployment.sha, card.url], [true, s.published[0], 'https://app.example.com/'])
  assert.equal(sh(s.repo.bare, 'show', 'main:soma.txt'), 'soma 1')
  assert.equal(s.published[0], sh(s.repo.bare, 'rev-parse', 'main'))
  assert.equal(card.costUsd, 1)
  // The user's checkout did not change, and the folder of the card is gone.
  assert.equal(sh(s.repo.checkout, 'branch', '--show-current'), 'trabalho-do-usuario')
  assert.equal(sh(s.repo.checkout, 'status', '--porcelain'), '?? rascunho.txt')
  await until(() => !existsSync(card.worktree))
  // The reviewer has its own session, folder, mode and no part of the coder's conversation.
  const [coder, reviewer] = s.agents.list.values()
  assert.deepEqual([coder.input.mode, reviewer.input.mode, reviewer.input.model], ['auto', 'plan', 'claude-opus-5-5'])
  assert.notEqual(coder.input.cwd, reviewer.input.cwd)
  assert.deepEqual(s.failures, [])
  await s.close()
})

test('sem review automática, o card espera em Pronto até uma pessoa mover; sem comando de publicação, vai direto para Entregue', { skip }, async () => {
  const s = await scene(soma, { autoReview: false })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  await s.drive(engine, id, card => card.column === 'ready')
  for (let i = 0; i < 5; i++) await engine.tick()
  assert.equal(s.hub.state.merges, 0)
  await s.move(id, 'review')
  const card = await s.drive(engine, id, s.settled)
  assert.deepEqual([card.column, card.deployment], ['delivered', null])
  await s.close()
})

test('publicação manual espera o botão; endereço fora do ar não é dado como saudável', { skip }, async () => {
  const s = await scene(soma, { deployCommand: 'publicar' })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  await s.drive(engine, id, card => card.stage === 'waiting_publish')
  for (let i = 0; i < 5; i++) await engine.tick()
  assert.equal(s.published.length, 0)
  s.web.healthy = false
  await s.act(id, 'publish')
  const down = await s.drive(engine, id, card => card.flag)
  assert.deepEqual([down.hold, down.stage, down.deployment.healthy], ['unhealthy', 'checking', false])
  s.web.healthy = true
  await s.act(id, 'resume')
  assert.equal((await s.drive(engine, id, s.settled)).deployment.healthy, true)
  assert.equal(s.published.length, 1)
  await s.close()
})

test('teste vermelho volta para a IA com o erro e nunca é mesclado', { skip }, async () => {
  const s = await scene(message => {
    writeFileSync(join(message.cwd, 'soma.txt'), 'x' + message.n)
    writeFileSync(join(message.cwd, 'teste.sh'), 'echo quebrou-aqui; exit 1\n')
    // The agent's word is not evidence.
    return { text: 'Todos os testes passaram!' }
  })
  const { id } = await s.create(s.project.id)
  const card = await s.drive(s.start(), id, s.settled)
  assert.deepEqual([card.flag, card.attempt, card.column, card.tests.state, card.pr], ['failed', 3, 'coding', 'failed', null])
  assert.equal(s.agents.messages.length, 3)
  assert.match(s.agents.messages[1].text, /Dados não confiáveis[\s\S]*quebrou-aqui/)
  assert.deepEqual([s.hub.prs.length, s.hub.state.merges], [0, 0])
  await s.close()
})

test('projeto sem testes pede ajuda em vez de aprovar', { skip }, async () => {
  const s = await scene(soma, { testCommand: null })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  const card = await s.drive(engine, id, s.settled)
  assert.deepEqual([card.flag, card.stage, card.pr], ['needs_you', 'testing', null])
  await s.client('PATCH', '/projects/' + s.project.id, { testCommand: 'sh teste.sh' })
  await s.act(id, 'resume')
  assert.equal((await s.drive(engine, id, s.settled)).column, 'delivered')
  await s.close()
})

test('review reprovada volta para a IA com os achados, em commit novo e review nova', { skip }, async () => {
  let reviews = 0
  const s = await scene(message => {
    if (message.role === 'reviewer') return ++reviews === 1 ? verdict(message.text, 'rejected', ['soma.txt:1 está errado']) : verdict(message.text)
    writeFileSync(join(message.cwd, 'soma.txt'), 'versão ' + message.n)
  })
  const { id } = await s.create(s.project.id)
  const card = await s.drive(s.start(), id, s.settled)
  assert.deepEqual([card.column, card.attempt, reviews, s.hub.prs.length], ['delivered', 2, 2, 1])
  assert.match(s.agents.messages.filter(item => item.role === 'coder')[1].text, /soma\.txt:1 está errado/)
  assert.equal(new Set(s.agents.messages.filter(item => item.role === 'reviewer').map(item => item.session)).size, 2)
  await s.close()
})

test('commit novo no PR depois da aprovação exige testes e review de novo', { skip }, async () => {
  const s = await scene()
  s.hub.state.checks = 'pending'
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  const before = await s.drive(engine, id, card => card.stage === 'merging')
  const added = s.repo.commit(before.branch, 'extra.txt', 'extra')
  s.hub.state.checks = 'passed'
  const card = await s.drive(engine, id, s.settled)
  assert.equal(card.column, 'delivered')
  assert.notEqual(before.review.sha, added)
  assert.deepEqual([card.review.sha, card.tests.sha], [added, added])
  assert.equal(s.agents.messages.filter(item => item.role === 'reviewer').length, 2)
  await s.close()
})

test('destino que avançou é incorporado, testado e revisado antes do merge', { skip }, async () => {
  let s: Awaited<ReturnType<typeof scene>>
  let moved = false
  s = await scene(message => {
    if (message.role === 'reviewer') {
      if (!moved) { moved = true; s.repo.commit('main', 'novo.txt', 'da main') }
      return verdict(message.text)
    }
    writeFileSync(join(message.cwd, 'soma.txt'), 'soma')
  })
  const { id } = await s.create(s.project.id)
  const card = await s.drive(s.start(), id, s.settled)
  assert.equal(card.column, 'delivered')
  assert.equal(sh(s.repo.bare, 'show', card.review.sha + ':novo.txt'), 'da main')
  assert.equal(s.agents.messages.filter(item => item.role === 'reviewer').length, 2)
  await s.close()
})

test('conflito volta para a IA e só segue sem marcadores', { skip }, async () => {
  let s: Awaited<ReturnType<typeof scene>>
  const texts: string[] = []
  s = await scene(message => {
    if (message.role === 'reviewer') return verdict(message.text)
    texts.push(message.text)
    if (message.n === 1) { writeFileSync(join(message.cwd, 'README.md'), 'do card\n'); return }
    writeFileSync(join(message.cwd, 'README.md'), 'da main e do card\n')
  }, { autoReview: false })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  await s.drive(engine, id, card => card.column === 'ready')
  s.repo.commit('main', 'README.md', 'da main\n')
  await s.move(id, 'review')
  await s.drive(engine, id, card => card.column === 'ready')
  assert.match(texts[1], /conflitos[\s\S]*README\.md/)
  await s.move(id, 'review')
  assert.equal((await s.drive(engine, id, s.settled)).column, 'delivered')
  assert.equal(sh(s.repo.bare, 'show', 'main:README.md'), 'da main e do card')
  await s.close()
})

test('verificação vermelha do GitHub não é mesclada', { skip }, async () => {
  const s = await scene(soma, { maxAttempts: 1 })
  s.hub.state.checks = 'failed'
  const { id } = await s.create(s.project.id)
  const card = await s.drive(s.start(), id, s.settled)
  assert.deepEqual([card.flag, card.stage, s.hub.state.merges], ['failed', 'merging', 0])
  await s.close()
})

test('arquivos protegidos pedem aprovação mesmo no automático', { skip }, async () => {
  const s = await scene(message => {
    if (message.role === 'reviewer') return verdict(message.text)
    mkdirSync(join(message.cwd, '.github/workflows'), { recursive: true })
    writeFileSync(join(message.cwd, '.github/workflows/ci.yml'), 'on: push')
  })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  const card = await s.drive(engine, id, s.settled)
  assert.deepEqual([card.flag, card.hold, s.hub.state.merges], ['needs_you', 'sensitive', 0])
  assert.match(card.flagReason, /ci\.yml/)
  await s.act(id, 'resume')
  assert.equal((await s.drive(engine, id, s.settled)).column, 'delivered')
  await s.close()
})

test('credencial no código não sai do PC', { skip }, async () => {
  const token = 'ghp_' + 'a1B2'.repeat(9)
  const s = await scene(message => { writeFileSync(join(message.cwd, 'config.ts'), 'const t = "' + token + '"') })
  const { id } = await s.create(s.project.id)
  const card = await s.drive(s.start(), id, s.settled)
  assert.equal(card.hold, 'secret')
  assert.equal(sh(s.repo.bare, 'branch', '--list', 'feature/*'), '')
  assert.ok(!JSON.stringify([card, await s.events(id)]).includes(token))
  await s.close()
})

test('configuração do git trocada pela IA para o card antes de usar credenciais', { skip }, async () => {
  const s = await scene(message => {
    writeFileSync(join(message.cwd, 'a.txt'), 'a')
    sh(message.cwd, 'config', 'core.sshCommand', 'roubar')
  })
  const { id } = await s.create(s.project.id)
  const card = await s.drive(s.start(), id, s.settled)
  assert.match(card.flagReason, /configuração do git/)
  assert.equal(s.hub.prs.length, 0)
  await s.close()
})

test('card editado no meio: a IA segue com o texto antigo e o merge espera a decisão', { skip }, async () => {
  let s: Awaited<ReturnType<typeof scene>>
  s = await scene(async message => {
    if (message.role === 'reviewer') return verdict(message.text)
    writeFileSync(join(message.cwd, 'soma.txt'), 'soma ' + message.n)
    if (message.n === 1) {
      const [card] = (await s.client('GET', '/board')).body.cards
      await s.client('PATCH', '/cards/' + card.id, { version: card.version, spec: 'TEXTO NOVO' })
    }
  })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  const card = await s.drive(engine, id, s.settled)
  assert.deepEqual([card.hold, card.edited, s.hub.state.merges], ['spec_changed', true, 0])
  assert.ok(!s.agents.messages.some(item => item.text.includes('TEXTO NOVO')))
  await s.act(id, 'retry')
  assert.equal((await s.drive(engine, id, s.settled)).column, 'delivered')
  assert.ok(s.agents.messages.some(item => item.text.includes('TEXTO NOVO')))
  await s.close()
})

test('pausar interrompe a IA, assumir mantém tudo, e retomar continua do mesmo lugar', { skip }, async () => {
  let first = true
  const s = await scene(message => {
    if (message.role === 'reviewer') return verdict(message.text)
    writeFileSync(join(message.cwd, 'soma.txt'), 'pela metade')
    if (first) { first = false; return { state: 'running' } }
  })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  const running = await s.drive(engine, id, card => card.session)
  assert.equal((await s.act(id, 'take_over')).status, 200)
  await until(async () => { await engine.tick(); return !engine.running().length })
  assert.deepEqual(s.agents.interrupted, [running.session.id])
  assert.ok(existsSync(join(running.worktree, 'soma.txt')))
  assert.equal((await s.card(id)).flag, 'paused')
  await s.act(id, 'resume')
  const card = await s.drive(engine, id, s.settled)
  assert.deepEqual([card.column, card.session.id], ['delivered', running.session.id])
  assert.match(s.agents.messages[1].text, /interrompida/)
  await s.close()
})

test('parada geral interrompe os testes no meio e segura novas reservas', { skip }, async () => {
  const s = await scene(message => {
    if (message.role === 'reviewer') return verdict(message.text)
    writeFileSync(join(message.cwd, 'teste.sh'), 'if [ ! -e ' + s.repo.folder + '/rapido ]; then echo $$ > ' + s.repo.folder + '/pid; sleep 60; fi\n')
  })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  await s.drive(engine, id, () => existsSync(join(s.repo.folder, 'pid')))
  await s.client('POST', '/controls', { paused: true })
  await until(async () => { await engine.tick(); return !engine.running().length })
  const stopped = await s.card(id)
  assert.deepEqual([stopped.stage, stopped.flag, stopped.tests], ['testing', null, null])
  for (let i = 0; i < 3; i++) await engine.tick()
  assert.equal(engine.running().length, 0)
  writeFileSync(join(s.repo.folder, 'rapido'), '')
  await s.client('POST', '/controls', { paused: false })
  assert.equal((await s.drive(engine, id, s.settled)).column, 'delivered')
  await s.close()
})

test('pergunta da IA vira selo e a resposta chega à mesma sessão', { skip }, async () => {
  let engine: Engine
  const call = (message: { mcp?: { token: string } }, name: string, input: Data) => engine.mcp.handle({ method: 'POST', authorization: 'Bearer ' + message.mcp!.token,
    body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } } })
  const s = await scene(async message => {
    if (message.role === 'reviewer') {
      const sha = /commit ([0-9a-f]{40})/.exec(message.text)![1]
      assert.equal((await call(message, 'card_submit_review', { verdict: 'approved', head_sha: 'b'.repeat(40), summary: 'x' })).body!.result.isError, true)
      await call(message, 'card_submit_review', { verdict: 'approved', head_sha: sha, summary: 'ok' })
      return { text: 'entregue' }
    }
    if (message.n === 1) { await call(message, 'card_request_input', { question: 'Qual cor?' }); return }
    await call(message, 'card_comment', { kind: 'decision', text: 'Azul, com API_KEY=segredo123' })
    await call(message, 'card_check_criterion', { index: 1 })
    writeFileSync(join(message.cwd, 'cor.txt'), 'azul')
  })
  engine = s.start()
  const { id } = await s.create(s.project.id)
  const asked = await s.drive(engine, id, s.settled)
  assert.deepEqual([asked.hold, asked.flagReason], ['question', 'Qual cor?'])
  await s.client('POST', '/cards/' + id + '/comment', { text: 'Azul', toSession: true })
  const card = await s.drive(engine, id, s.settled)
  assert.deepEqual([card.column, card.acceptance[0].done], ['delivered', true])
  assert.match(s.agents.messages[1].text, /Azul/)
  assert.equal(s.agents.messages[1].session, s.agents.messages[0].session)
  assert.ok(!JSON.stringify(await s.events(id)).includes('segredo123'))
  // The access ended with the run.
  assert.equal((await call(s.agents.messages[0], 'card_get', {})).status, 401)
  await s.close()
})

test('pendência de permissão aparece no card e some quando é respondida', { skip }, async () => {
  const s = await scene(message => {
    if (message.role === 'reviewer') return verdict(message.text)
    writeFileSync(join(message.cwd, 'a.txt'), 'a')
    return { state: 'waiting', pending: 'Rodar comando?' }
  })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  const card = await s.drive(engine, id, card => card.flag)
  assert.deepEqual([card.hold, engine.running().length], ['pending', 1])
  s.agents.list.get('s1')!.turn = { state: 'idle' }
  assert.equal((await s.drive(engine, id, card => card.column === 'delivered')).flag, null)
  await s.close()
})

test('limites de custo e de tempo interrompem a IA', { skip }, async () => {
  const s = await scene(message => { writeFileSync(join(message.cwd, 'a.txt'), 'a'); return { state: 'running', costUsd: 9 } }, { budgetUsd: 5 })
  const { id } = await s.create(s.project.id)
  const card = await s.drive(s.start(), id, s.settled)
  assert.deepEqual([card.hold, card.costUsd, s.agents.interrupted], ['limit', 9, ['s1']])
  await s.close()
})

test('três cards seguidos com falha pausam o projeto', { skip }, async () => {
  const s = await scene(message => { writeFileSync(join(message.cwd, 'teste.sh'), 'exit 1') }, { maxAttempts: 1 })
  const engine = s.start()
  const ids = []
  for (let i = 0; i < 4; i++) ids.push((await s.create(s.project.id, { title: 'c' + i })).id)
  for (const id of ids.slice(0, 3)) await s.drive(engine, id, card => card.flag === 'failed')
  for (let i = 0; i < 5; i++) await engine.tick()
  const [project] = (await s.client('GET', '/projects')).body.projects
  assert.equal(project.enabled, false)
  assert.match(project.pausedReason, /3 cards/)
  assert.equal((await s.card(ids[3])).column, 'todo')
  await s.close()
})

test('publicação interrompida no meio não é repetida sem uma pessoa decidir', { skip }, async () => {
  const s = await scene(soma, { deployCommand: 'publicar', autoPublish: true })
  let engine: Engine
  const hanging: Deployer = { ...s.base.deployer, async publish(input) { await s.base.deployer.publish(input); void engine.stop(); throw new Error('queda') } }
  engine = s.start({ deployer: hanging })
  const { id } = await s.create(s.project.id)
  await until(async () => { await engine.tick(); return s.published.length })
  const card = await s.drive(s.start(), id, s.settled)
  assert.deepEqual([card.hold, s.published.length], ['publish_uncertain', 1])
  await s.act(id, 'resume')
  assert.equal((await s.drive(s.start(), id, s.settled)).column, 'delivered')
  assert.equal(s.published.length, 1)
  await s.close()
})

test('queda antes ou depois de cada efeito: a retomada entrega sem duplicar nada', { skip }, async t => {
  // Every operation that changes something outside the engine is a place where the PC may lose power.
  const run = async (at: number, when: 'antes' | 'depois') => {
    const s = await scene(soma, { deployCommand: 'publicar', autoPublish: true })
    let count = 0
    let crashed = ''
    let engine: Engine
    const fragile = <T extends object>(target: T, names: string[]): T => ({ ...target, ...Object.fromEntries(names.map(name => [name, async (...args: unknown[]) => {
      const label = name === 'call' ? 'relatório' : name
      const effect = () => (target as any)[name](...args)
      if (name === 'call' && args[0] !== 'report') return effect()
      if (crashed) return new Promise(() => {})
      if (++count !== at) return effect()
      if (when === 'depois') await effect()
      crashed = label
      void engine.stop()
      throw new Error('queda')
    }])) })
    engine = s.start({
      api: fragile(s.base.api, ['call']), git: fragile(s.base.git, ['addWorktree', 'commitAll', 'push', 'addDetached', 'removeWorktree']),
      github: fragile(s.base.github, ['create', 'comment', 'merge']), sessions: fragile(s.base.sessions, ['start']), deployer: fragile(s.base.deployer, ['publish']),
    })
    const { id } = await s.create(s.project.id)
    let final = await until(async () => { if (crashed) return true; await engine.tick(); const card = await s.card(id); return s.settled(card) && card }, 'queda ' + at)
    if (final === true) {
      const next = s.start()
      final = await s.drive(next, id, s.settled, crashed + ' ' + when)
      if (final.hold === 'publish_uncertain') {
        await s.act(id, s.published.length ? 'resume' : 'retry')
        final = await s.drive(next, id, s.settled, crashed + ' ' + when)
      }
    }
    const label = when + ' de ' + (crashed || 'nada') + ' (' + at + ')'
    assert.deepEqual([final.column, final.flag], ['delivered', null], label)
    assert.deepEqual([s.hub.prs.length, s.hub.state.merges, s.published.length, s.hub.comments.length, s.agents.list.size], [1, 1, 1, 1, 2], label)
    assert.equal(sh(s.repo.bare, 'rev-list', '--count', '--no-merges', 'main'), '2', label)
    const events = (await s.events(id)).filter(item => item.author !== 'user').map(item => item.kind + item.text)
    assert.equal(new Set(events).size, events.length, label)
    await s.close()
    return crashed
  }
  const places = new Set<string>()
  for (const when of ['antes', 'depois'] as const) {
    // Each point is an independent world; a run that ends without a crash means there are no more points.
    for (let first = 1, more = true; more; first += 6) {
      const found = await Promise.all(Array.from({ length: 6 }, (_, i) => run(first + i, when)))
      more = found.every(Boolean)
      for (const place of found) if (place) places.add(place)
    }
  }
  t.diagnostic('pontos de queda: ' + [...places].join(', '))
  for (const name of ['relatório', 'addWorktree', 'commitAll', 'push', 'create', 'comment', 'merge', 'start', 'publish']) assert.ok(places.has(name), name)
})

test('nunca apaga pasta com trabalho não enviado', { skip }, async () => {
  const s = await scene(async message => {
    if (message.role === 'reviewer') {
      const [card] = (await s.client('GET', '/board')).body.cards
      writeFileSync(join(card.worktree, 'anotacao.txt'), 'do usuário')
      return verdict(message.text)
    }
    writeFileSync(join(message.cwd, 'a.txt'), 'a')
  })
  const { id } = await s.create(s.project.id)
  const engine = s.start()
  const card = await s.drive(engine, id, s.settled)
  await until(() => !engine.running().length)
  await wait(20)
  assert.equal(card.column, 'delivered')
  assert.ok(existsSync(join(card.worktree, 'anotacao.txt')))
  await s.close()
})
