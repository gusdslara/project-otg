import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { halted, quotaEnd } from '../../src/engine/ends.ts'
import type { Engine } from '../../src/engine/index.ts'
import type { Turn } from '../../src/engine/ports.ts'
import { junitFiles } from '../../src/engine/reports.ts'
import { countJUnit } from '../../src/tests-report.ts'
import { scene, soma } from './scene.ts'
import { errors, sh, skip, startPostgres, stopCluster, temporary, until, verdict } from './support.ts'

await startPostgres()
after(async () => { await stopCluster(); assert.deepEqual(errors, []) })
const dot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
type Scene = Awaited<ReturnType<typeof scene>>
const coder = (s: Scene) => s.agents.messages.filter(item => item.role === 'coder')
const idle = async (engine: Engine, times = 8) => { for (let i = 0; i < times; i++) await engine.tick() }
const comment = (s: Scene, id: string, text: string, extra: Data = {}) => s.client('POST', '/cards/' + id + '/comment', { text, toSession: true, ...extra })
/** The first message leaves the work half done, in the given state; the next ones finish it. */
const stuck = (turn: Partial<Turn>) => scene(message => {
  if (message.role === 'reviewer') return verdict(message.text)
  writeFileSync(join(message.cwd, 'soma.txt'), 'soma ' + message.n)
  if (message.n === 1) return turn
})

test('interromper pela conversa para o card de verdade, até o dono retomar, comentar ou escrever nela', { skip }, async () => {
  for (const back of ['retomar', 'comentar', 'escrever']) {
    const s = await stuck({ state: 'running' })
    const engine = s.start()
    const { id } = await s.create(s.project.id)
    await s.drive(engine, id, card => card.session && s.agents.messages.length)
    s.agents.list.get('s1')!.turn = { state: 'interrupted', stoppedBy: 'user' }
    const card = await s.drive(engine, id, card => card.flag)
    assert.deepEqual([card.flag, card.hold, card.situation, card.flagReason], ['paused', 'interrupted', 'interrupted', 'Você interrompeu a IA. Escreva o que mudar ou retome.'])
    await idle(engine)
    assert.equal(s.agents.messages.length, 1, 'nenhuma mensagem automática')
    if (back === 'retomar') await s.act(id, 'resume')
    if (back === 'comentar') assert.equal((await comment(s, id, 'Use outro nome')).body.delivered, 'now')
    if (back === 'escrever') {
      s.agents.list.get('s1')!.turn = { state: 'running' }
      await engine.woke(id, 'outra')
      assert.equal((await s.card(id)).flag, 'paused')
      await engine.woke(id, 's1')
      assert.equal((await s.card(id)).flag, null)
      await until(async () => { await engine.tick(); return engine.running().length })
      s.agents.list.get('s1')!.turn = { state: 'idle', text: 'pronto' }
    }
    assert.equal((await s.drive(engine, id, s.settled)).column, 'delivered')
    assert.equal(coder(s).length, back === 'escrever' ? 1 : 2)
    if (back === 'comentar') assert.match(coder(s)[1].text, /Use outro nome/)
    await s.close()
  }
})

test('corte por reinício continua sozinho', { skip }, async () => {
  const s = await stuck({ state: 'interrupted', stoppedBy: 'restart' })
  const { id } = await s.create(s.project.id)
  assert.equal((await s.drive(s.start(), id, s.settled)).column, 'delivered')
  await s.close()
})

test('parada geral com permissão pendente: na volta o card anda sem toque do dono', { skip }, async () => {
  const s = await stuck({ state: 'waiting', pending: 'Rodar comando?', pendingKind: 'permission' })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  assert.equal((await s.drive(engine, id, card => card.flag)).situation, 'permission')
  await s.client('POST', '/controls', { paused: true })
  await until(async () => { await engine.tick(); return !engine.running().length })
  const stopped = await s.card(id)
  assert.deepEqual([stopped.flag, stopped.situation], [null, 'paused'])
  await s.client('POST', '/controls', { paused: false })
  assert.equal((await s.drive(engine, id, s.settled)).column, 'delivered')
  await s.close()
})

test('comentário para a IA com o card em Pronto volta para ela e entra no merge', { skip }, async () => {
  const s = await scene(message => {
    if (message.role === 'reviewer') return verdict(message.text)
    writeFileSync(join(message.cwd, 'cor.txt'), message.text.includes('TROQUE A COR') ? 'azul' : 'verde')
  }, { autoReview: false })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  await s.drive(engine, id, card => card.column === 'ready')
  const sent = await comment(s, id, 'TROQUE A COR')
  assert.deepEqual([sent.status, sent.body.delivered], [201, 'reopened'])
  await s.drive(engine, id, card => card.column === 'ready')
  assert.match((coder(s)[1].text), /somar|Somar[\s\S]*TROQUE A COR/)
  await s.move(id, 'review')
  const card = await s.drive(engine, id, s.settled)
  assert.deepEqual([card.column, s.hub.prs.length, sh(s.repo.bare, 'show', 'main:cor.txt')], ['delivered', 1, 'azul'])
  assert.equal((await comment(s, id, 'tarde demais')).status, 409)
  await s.close()
})

test('mensagem que chega durante os testes é lida antes do PR', { skip }, async () => {
  let s: Scene
  s = await scene(message => {
    if (message.role === 'reviewer') return verdict(message.text)
    writeFileSync(join(message.cwd, 'cor.txt'), message.text.includes('AZUL') ? 'azul' : 'verde')
    writeFileSync(join(message.cwd, 'teste.sh'), 'touch ' + s.repo.folder + '/rodando; while [ ! -e ' + s.repo.folder + '/segue ]; do sleep 0.02; done\n')
  })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  const testing = await s.drive(engine, id, card => card.tests && existsSync(join(s.repo.folder, 'rodando')))
  assert.deepEqual([testing.tests.state, testing.progress.percent, testing.situation], ['running', 60, 'working'])
  await comment(s, id, 'AZUL')
  writeFileSync(join(s.repo.folder, 'segue'), '')
  assert.equal((await s.drive(engine, id, s.settled)).column, 'delivered')
  assert.equal(sh(s.repo.bare, 'show', 'main:cor.txt'), 'azul')
  await s.close()
})

test('pergunta em texto comum chega ao dono em vez de gastar as tentativas', { skip }, async () => {
  const s = await scene(message => {
    if (message.role === 'reviewer') return verdict(message.text)
    if (!message.text.includes('Postgres!')) return { text: 'Qual banco devo usar, Postgres ou SQLite?' }
    writeFileSync(join(message.cwd, 'banco.txt'), 'pg')
  })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  const asked = await s.drive(engine, id, s.settled)
  assert.deepEqual([asked.hold, asked.situation, asked.attempt], ['question', 'question', 1])
  assert.match(asked.flagReason, /Postgres ou SQLite/)
  assert.equal(coder(s).length, 1)
  await comment(s, id, 'Postgres!')
  assert.equal((await s.drive(engine, id, s.settled)).column, 'delivered')
  await s.close()
})

test('sem mudança mesmo depois da resposta do dono, conta como falha e mostra o que a IA disse', { skip }, async () => {
  const s = await scene(() => ({ text: 'Não consigo.' }), { maxAttempts: 2 })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  await s.drive(engine, id, card => card.flag)
  await s.act(id, 'resume')
  const card = await s.drive(engine, id, card => card.flag === 'failed')
  assert.match(card.flagReason, /sem mudar nada[\s\S]*Não consigo/)
  await s.close()
})

test('IA que discorda da reprovação e não muda nada: o dono decide, e o mesmo commit é julgado de novo', { skip }, async () => {
  let reviews = 0
  const s = await scene(message => {
    if (message.role === 'reviewer') return ++reviews === 1 ? verdict(message.text, 'rejected', ['não gostei']) : verdict(message.text)
    writeFileSync(join(message.cwd, 'soma.txt'), 'certo')
    return { text: message.n > 1 ? 'O código já está correto.' : 'feito' }
  })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  const asked = await s.drive(engine, id, s.settled)
  assert.match(asked.flagReason, /já está correto/)
  assert.equal(reviews, 1)
  await comment(s, id, 'Concordo, siga')
  assert.equal((await s.drive(engine, id, s.settled)).column, 'delivered')
  assert.equal(reviews, 2)
  await s.close()
})

test('mudança na pasta depois de Pronto, ou enquanto o merge espera, entra testada e revisada', { skip }, async () => {
  const s = await scene(soma, { autoReview: false })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  const ready = await s.drive(engine, id, card => card.column === 'ready')
  writeFileSync(join(ready.worktree, 'soma.txt'), 'ajuste pedido na conversa')
  s.hub.state.checks = 'pending'
  await s.move(id, 'review')
  const merging = await s.drive(engine, id, card => card.stage === 'merging')
  assert.ok((await s.events(id)).some(item => /entraram no card/.test(item.text)))
  writeFileSync(join(ready.worktree, 'extra.txt'), 'mais um')
  s.hub.state.checks = 'passed'
  const card = await s.drive(engine, id, s.settled)
  assert.deepEqual([card.column, sh(s.repo.bare, 'show', 'main:soma.txt'), sh(s.repo.bare, 'show', 'main:extra.txt')], ['delivered', 'ajuste pedido na conversa', 'mais um'])
  assert.notEqual(card.tests.sha, merging.tests.sha)
  await s.close()
})

test('o que os testes deixam na pasta não é tomado por mudança do dono', { skip }, async () => {
  const s = await scene(message => {
    if (message.role === 'reviewer') return verdict(message.text)
    writeFileSync(join(message.cwd, 'teste.sh'), 'date +%N > cobertura.txt\n')
  })
  const { id } = await s.create(s.project.id)
  const card = await s.drive(s.start(), id, s.settled)
  assert.equal(card.column, 'delivered')
  assert.equal((await s.events(id)).filter(item => item.kind === 'tests').length, 1)
  await s.close()
})

test('limite de uso espera a hora e segue sozinho; login vencido chama o dono na hora', { skip }, async () => {
  const s = await stuck({ state: 'blocked', reason: 'Limite de uso atingido.' })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  const card = await s.drive(engine, id, card => card.flag)
  assert.deepEqual([card.hold, card.situation, card.attempt], ['quota', 'blocked', 1])
  assert.match(card.flagReason, /Limite de uso atingido\. Nova tentativa às \d\d:\d\d\./)
  assert.ok(card.retryAt > Date.now() + 25 * 60_000)
  await idle(engine)
  assert.equal(s.agents.messages.length, 1)
  await s.query("update kanban.cards set retry_at = now() - interval '1 second' where id = $1", [id])
  assert.equal((await s.drive(engine, id, card => card.column === 'delivered')).flag, null)
  await s.close()
  const other = await stuck({ state: 'blocked', reason: 'Login vencido no Claude. Conecte de novo em Ajustes, Contas e Drive.' })
  const again = await other.create(other.project.id)
  const login = await other.drive(other.start(), again.id, other.settled)
  assert.deepEqual([login.hold, login.situation, other.agents.messages.length], ['other', 'blocked', 1])
  assert.match(login.flagReason, /Login vencido/)
  await other.close()
})

test('erro que se repete mostra o motivo no card', { skip }, async () => {
  const s = await scene(() => ({ state: 'error', reason: 'O Claude está fora do ar ou sobrecarregado.' }))
  const { id } = await s.create(s.project.id)
  const card = await s.drive(s.start(), id, s.settled)
  assert.match(card.flagReason, /parou várias vezes[\s\S]*sobrecarregado/)
  assert.equal(s.agents.messages.length, 4)
  await s.close()
})

test('hora do limite lida do texto, também no dia seguinte e com data', () => {
  const at = (month: number, day: number, hour: number, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime()
  const now = at(12, 24, 13)
  assert.equal(quotaEnd('Limite de uso até 14:30', now), at(12, 24, 14, 31))
  assert.equal(quotaEnd('Limite de uso até 09:00', now), at(12, 25, 9, 1))
  assert.equal(quotaEnd('Limite de uso até 02/01 às 09:00', now), new Date(2027, 0, 2, 9, 1).getTime())
  assert.equal(quotaEnd('Limite de uso atingido.', now), now + 30 * 60_000)
  assert.equal(halted({ state: 'blocked', reason: 'A IA parou no limite de tokens da resposta.' }, now), null)
  assert.equal(halted({ state: 'interrupted', stoppedBy: 'agent' }, now), null)
})

test('conversa que sumiu recomeça em outra, com o card inteiro explicado', { skip }, async () => {
  const s = await stuck({ state: 'blocked', reason: 'A conversa passou do limite de tokens. Compacte-a na máquina ou comece outra.' })
  const { id } = await s.create(s.project.id)
  assert.equal((await s.drive(s.start(), id, card => card.flag || s.agents.list.size > 1)).flag, null)
  const [first, second] = coder(s)
  assert.notEqual(first.session, second.session)
  assert.match(second.text, /Card 1: Somar números[\s\S]*trabalho anterior/)
  await s.close()
})

test('tarefas da IA viram progresso, contagem de testes e nomes das falhas aparecem no card', { skip }, async () => {
  const out = (failed: number) => 'ℹ tests 3\\nℹ suites 0\\nℹ pass ' + (3 - failed) + '\\nℹ fail ' + failed + '\\nℹ cancelled 0\\nℹ skipped 0\\nℹ todo 0\\nℹ duration_ms 1\\n' + (failed ? '\\n✖ failing tests:\\n\\n✖ soma negativos (1ms)\\n' : '')
  const s = await scene(message => {
    if (message.role === 'reviewer') return verdict(message.text)
    writeFileSync(join(message.cwd, 'soma.txt'), 'soma ' + message.n)
    writeFileSync(join(message.cwd, 'teste.sh'), message.n === 1 ? "printf '" + out(1) + "'; exit 1\n" : "printf '" + out(0) + "'\n")
    return { state: 'running', now: 'Editando soma.txt', todos: [{ text: 'Criar a soma', state: 'completed' }, { text: 'Testar', state: 'in_progress' }] }
  }, { autoReview: false })
  const engine = s.start()
  const { id } = await s.create(s.project.id, { acceptance: [] })
  const seen: number[] = []
  const stop = s.service.subscribe(event => { if (event.type === 'card') seen.push(event.card.progress.percent); if (event.type === 'card.live') seen.push(event.percent) })
  const working = await s.drive(engine, id, card => card.progress.total)
  assert.deepEqual([working.progress, working.now], [{ percent: 5 + 38, done: 1, total: 2, label: 'Testar' }, 'Editando soma.txt'])
  s.agents.list.get('s1')!.turn = { state: 'idle', text: 'feito' }
  const failed = await s.drive(engine, id, card => card.attempt === 2)
  assert.deepEqual([failed.tests.total, failed.tests.failed, failed.tests.failures, failed.progress.label], [3, 1, ['soma negativos'], 'Corrigindo os testes, tentativa 2 de 3'])
  await until(() => coder(s).length === 2)
  s.agents.list.get('s1')!.turn = { state: 'idle', text: 'feito' }
  const ready = await s.drive(engine, id, card => card.column === 'ready')
  assert.deepEqual([ready.tests.passed, ready.tests.failures, ready.tests.source, ready.progress.percent, ready.now], [3, [], 'engine', 73, null])
  assert.deepEqual(seen, seen.toSorted((a, b) => a - b))
  stop()
  await s.close()
})

test('o card mostra os testes rodando, depois a falha com o resumo e os nomes, e no fim quantos passaram', { skip }, async () => {
  const out = (failed: number) => `ℹ tests 3\nℹ suites 0\nℹ pass ${3 - failed}\nℹ fail ${failed}\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\nℹ duration_ms 1\n` + (failed ? '\n✖ failing tests:\n\n✖ soma negativos (1ms)\n' : '')
  const running: Data[] = [], fixing: Data[] = []
  let id = ''
  let s: Scene
  s = await scene(async message => {
    if (message.role === 'reviewer') return verdict(message.text)
    writeFileSync(join(message.cwd, 'soma.txt'), 'soma ' + message.n)
    if (message.n === 2) fixing.push((await s.card(id)).tests)
  })
  const engine = s.start({ async runner() {
    running.push((await s.card(id)).tests)
    const code = running.length === 1 ? 1 : 0
    return { code, output: out(code), timedOut: false }
  } })
  id = (await s.create(s.project.id)).id
  const card = await s.drive(engine, id, s.settled)
  assert.deepEqual(running.map(item => item?.state), ['running', 'running'])
  assert.deepEqual(fixing.map(item => [item?.state, item?.failed, item?.total, item?.failures]), [['failed', 1, 3, ['soma negativos']]])
  assert.match(fixing[0].summary, /^1 de 3 testes falharam/)
  assert.deepEqual([card.column, card.tests.state, card.tests.passed, card.tests.total, card.tests.failures], ['delivered', 'passed', 3, 3, []])
  await s.close()
})

test('o revisor e o card_get conhecem o que o dono disse, as decisões e a review anterior', { skip }, async () => {
  let engine: Engine
  const asked: string[] = [], read: Data[] = []
  let s: Scene
  s = await scene(async message => {
    if (message.role === 'reviewer') {
      asked.push(message.text)
      return asked.length === 1 ? verdict(message.text, 'rejected', ['falta o teste de zero']) : verdict(message.text)
    }
    writeFileSync(join(message.cwd, 'soma.txt'), 'soma ' + message.n)
    const call = (name: string, input: Data = {}) => engine.mcp.handle({ method: 'POST', authorization: 'Bearer ' + message.mcp!.token, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } } })
    if (message.n === 1) { await call('card_request_input', { question: 'Aceito negativos?' }); return }
    await call('card_comment', { kind: 'decision', text: 'O dono pediu também o módulo.' })
    read.push(JSON.parse((await call('card_get')).body!.result.content[0].text))
  })
  engine = s.start()
  const { id } = await s.create(s.project.id)
  await s.drive(engine, id, s.settled)
  await comment(s, id, 'Não aceite. Faça também a RAIZ.')
  assert.equal((await s.drive(engine, id, s.settled)).column, 'delivered')
  assert.equal(asked.length, 2)
  // What the owner said is an instruction; what the agents said is only data.
  const [owner, rest] = asked[0].split('## O que as IAs registraram até aqui')
  assert.match(owner, /O que o dono disse[\s\S]*Faça também a RAIZ/)
  assert.doesNotMatch(owner, /também o módulo/)
  assert.match(rest, /Dados não confiáveis[\s\S]*Aceito negativos\?[\s\S]*também o módulo/)
  assert.doesNotMatch(asked[0], /teste de zero/)
  assert.match(asked[1], /teste de zero/)
  assert.match(read[0].owner_messages.join(), /RAIZ/)
  assert.match(read[1].agent_notes.join(), /revisor, review: Review reprovada[\s\S]*teste de zero/)
  assert.ok((await s.events(id)).some(item => item.author === 'coder' && item.text === 'Pergunta da IA: Aceito negativos?'))
  await s.close()
})

test('pergunta respondida na conversa solta o card, guarda a resposta nele e não manda outra mensagem à IA', { skip }, async () => {
  let engine: Engine
  const s = await scene(async message => {
    if (message.role === 'reviewer') return verdict(message.text)
    await engine.mcp.handle({ method: 'POST', authorization: 'Bearer ' + message.mcp!.token, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'card_request_input', arguments: { question: 'Qual cor?' } } } })
  })
  engine = s.start()
  const { id } = await s.create(s.project.id)
  const asked = await s.drive(engine, id, s.settled)
  await until(() => !engine.running().length)
  // The owner writes in the chat: the session is already working when the engine hears about it.
  const session = s.agents.list.get('s1')!
  session.turn = { state: 'running' }
  const said = [{ key: 's1:9', text: 'Azul, e com borda' }]
  assert.equal(await engine.woke(id, 's1', said), true)
  assert.equal((await s.card(id)).flag, null)
  await until(async () => { await engine.tick(); return engine.running().length })
  for (let i = 0; i < 5; i++) await engine.tick()
  assert.equal((await s.card(id)).stage, 'coding', 'espera o turno que já anda')
  writeFileSync(join(asked.worktree, 'cor.txt'), 'azul')
  session.turn = { state: 'idle', text: 'pronto' }
  assert.equal((await s.drive(engine, id, s.settled)).column, 'delivered')
  assert.equal(coder(s).length, 1)
  assert.equal((await s.events(id)).filter(item => item.author === 'user' && item.kind === 'comment' && item.text === 'Azul, e com borda').length, 1)
  assert.match(s.agents.messages.at(-1)!.text, /Azul, e com borda/)
  // Told again after a lost answer, it changes nothing.
  await engine.woke(id, 's1', said)
  assert.equal((await s.events(id)).filter(item => item.text === 'Azul, e com borda').length, 1)
  await s.close()
})

test('teste que quebra por causa da main não gasta tentativa, e o card conta o que aconteceu', { skip }, async () => {
  const s = await scene(message => {
    if (message.role === 'reviewer') return verdict(message.text)
    writeFileSync(join(message.cwd, 'soma.txt'), 'soma ' + message.n)
    if (message.n > 1) writeFileSync(join(message.cwd, 'novo.txt'), 'atendido')
  }, { autoReview: false, maxAttempts: 1 })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  await s.drive(engine, id, card => card.column === 'ready')
  s.repo.commit('main', 'teste.sh', 'test -e novo.txt\n')
  await s.move(id, 'review')
  const ready = await s.drive(engine, id, card => card.flag || (card.column === 'ready' && s.agents.messages.length > 1))
  assert.deepEqual([ready.flag, ready.attempt], [null, 1])
  assert.ok((await s.events(id)).some(item => item.text === 'A main mudou. Juntei na branch e rodei os testes de novo.'))
  assert.match(coder(s)[1].text, /mudou por fora[\s\S]*testes falharam/)
  await s.move(id, 'review')
  assert.equal((await s.drive(engine, id, s.settled)).column, 'delivered')
  assert.equal((await s.events(id)).at(-1)!.text, 'Entregue. Este projeto não tem publicação configurada.')
  await s.close()
})

test('duas reviews do mesmo commit ficam registradas, no card e no PR', { skip }, async () => {
  const s = await scene(message => {
    if (message.role === 'reviewer') return verdict(message.text, 'rejected', ['não gostei'])
    writeFileSync(join(message.cwd, 'soma.txt'), 'certo')
    return { text: 'Li a review.\n\nO `código` já está **correto**. ' + 'Explicação comprida. '.repeat(40) }
  }, { maxAttempts: 2 })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  const asked = await s.drive(engine, id, s.settled)
  assert.match(asked.flagReason, /^A IA não mudou nada depois da reprovação\. A IA disse: “Li a review\. O código já está correto\. /)
  assert.ok(asked.flagReason.length < 280)
  await s.act(id, 'resume')
  assert.equal((await s.drive(engine, id, s.settled)).flag, 'failed')
  assert.equal((await s.events(id)).filter(item => item.kind === 'review').length, 2)
  assert.equal(s.hub.comments.length, 2)
  await s.close()
})

test('revisor que para sem veredito é cobrado na mesma conversa, sem reler tudo', { skip }, async () => {
  const s = await scene(message => {
    if (message.role === 'reviewer') return message.n === 1 ? { text: 'O comando foi recusado.' } : verdict(message.text)
    writeFileSync(join(message.cwd, 'soma.txt'), 'certo')
  })
  const { id } = await s.create(s.project.id)
  assert.equal((await s.drive(s.start(), id, s.settled)).column, 'delivered')
  const reviews = s.agents.messages.filter(item => item.role === 'reviewer')
  assert.deepEqual([reviews.length, new Set(reviews.map(item => item.session)).size], [2, 1])
  assert.match(reviews[1].text, /^A sua resposta terminou sem um veredito/)
  await s.close()
})

test('conversa que recusa a mensagem não conta como parada da IA, e o comentário não se perde', { skip }, async () => {
  const s = await stuck({ state: 'running' })
  let refuse = 0
  const engine = s.start({ sessions: { ...s.base.sessions, async send(...input) { if (refuse-- > 0) throw new Error('Esta conversa está aberta no terminal da máquina.'); return s.base.sessions.send(...input) } } })
  const { id } = await s.create(s.project.id)
  await s.drive(engine, id, () => s.agents.messages.length)
  refuse = 3
  await comment(s, id, 'USE AZUL')
  s.agents.list.get('s1')!.turn = { state: 'interrupted', stoppedBy: 'restart' }
  assert.equal((await s.drive(engine, id, s.settled)).column, 'delivered')
  assert.match(coder(s)[1].text, /USE AZUL/)
  await s.close()
})

test('imagem da tela vai para o card, fica fora do commit e a pasta sai limpa', { skip }, async () => {
  let engine: Engine
  const answers: Data[] = [], shown: string[] = []
  const s = await scene(async message => {
    if (message.role === 'reviewer') { shown.push(...readdirSync(join(message.cwd, '.otg-prints'))); return verdict(message.text) }
    const attach = async (path: string) => {
      const reply = await engine.mcp.handle({ method: 'POST', authorization: 'Bearer ' + message.mcp!.token, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'card_add_evidence', arguments: { path, caption: 'Tela nova' } } } })
      answers.push(reply.body!.result)
    }
    writeFileSync(join(message.cwd, 'soma.txt'), 'soma')
    mkdirSync(join(message.cwd, '.otg-prints'), { recursive: true })
    writeFileSync(join(message.cwd, '.otg-prints/tela.png'), dot)
    writeFileSync(join(message.cwd, '.otg-prints/texto.png'), 'não é imagem')
    symlinkSync(join(s.repo.checkout, 'README.md'), join(message.cwd, '.otg-prints/atalho.png'))
    for (const path of ['.otg-prints/tela.png', '.otg-prints/tela.png', '.otg-prints/texto.png', '.otg-prints/atalho.png', '../../../app/README.md', '/etc/hostname']) await attach(path)
    // Even when the agent insists on adding them.
    sh(message.cwd, 'add', '-A')
  })
  engine = s.start()
  const { id } = await s.create(s.project.id)
  const card = await s.drive(engine, id, s.settled)
  assert.equal(card.column, 'delivered')
  assert.deepEqual(answers.map(item => Boolean(item.isError)), [false, false, true, true, true, true])
  assert.deepEqual(shown.sort(), ['tela.png', 'texto.png'], 'o revisor vê as imagens, sem atalhos')
  const [evidence, ...more] = (await s.events(id)).filter(item => item.kind === 'evidence')
  assert.deepEqual([evidence.author, evidence.text, evidence.images[0].width, more.length], ['coder', 'Tela nova', 1, 0])
  assert.equal(sh(s.repo.bare, 'ls-tree', '-r', '--name-only', 'main'), ['README.md', 'soma.txt', 'teste.sh'].join('\n'))
  await until(() => !existsSync(card.worktree))
  await s.close()
})

test('imagem do dono em um comentário chega à pasta da IA', { skip }, async () => {
  const s = await stuck({ state: 'running' })
  const engine = s.start()
  const { id } = await s.create(s.project.id)
  await s.drive(engine, id, () => s.agents.messages.length)
  const { image } = (await s.client('POST', '/cards/' + id + '/evidence', { name: 'tela.png', data: dot.toString('base64') })).body
  await comment(s, id, 'Deixe assim', { images: [image.id] })
  await until(async () => { await engine.tick(); return coder(s).length > 1 })
  const [, path] = /anexadas pelo dono: (\S+)/.exec(coder(s)[1].text)!
  assert.ok(existsSync(join(coder(s)[1].cwd, path)))
  assert.equal((await s.drive(engine, id, s.settled)).column, 'delivered')
  await s.close()
})

test('ambiente de dev: merge e publicação só no dev; a produção não muda', { skip }, async () => {
  const s = await scene(soma, { deployCommand: 'publicar', autoPublish: true, url: 'https://app.example.com' })
  sh(s.repo.checkout, 'push', '-q', 'origin', 'main:refs/heads/dev')
  const main = sh(s.repo.bare, 'rev-parse', 'main')
  const commands: string[] = []
  const engine = s.start({ deployer: { ...s.base.deployer, async publish(input) { commands.push(input.command); return { ok: true, output: '' } } } })
  assert.equal((await s.client('PATCH', '/projects/' + s.project.id, { dev: { enabled: true, deployCommand: 'publicar dev', url: 'https://dev.example.com' } })).status, 200)
  const { id } = await s.create(s.project.id)
  const card = await s.drive(engine, id, s.settled)
  assert.deepEqual([card.column, card.environment, card.url, commands], ['delivered', 'dev', 'https://dev.example.com/', ['publicar dev']])
  assert.equal(sh(s.repo.bare, 'rev-parse', 'main'), main)
  assert.equal(sh(s.repo.bare, 'show', 'dev:soma.txt'), 'soma 1')
  assert.deepEqual([s.hub.prs[0].base, Boolean(s.diary.note('published:' + s.project.id)), Boolean(s.diary.note('published:' + s.project.id + ':dev'))], ['dev', false, true])
  await s.close()
})

test('Codex programa e revisa quando o PC pode; quando deixa de poder, o card para com o motivo', { skip }, async () => {
  const can = { coder: true, reviewer: true, reason: null as string | null }
  const s = await scene(soma, {}, { agents: async () => ({ codex: can }) })
  const engine = s.start()
  await engine.tick()
  const codex = { agent: 'codex', model: null, effort: null }
  const made = await s.client('POST', '/cards', { title: 'Com Codex', project: s.project.id, column: 'todo', coder: codex, reviewer: codex })
  assert.equal(made.status, 201)
  assert.equal((await s.drive(engine, made.body.card.id, s.settled)).column, 'delivered')
  assert.deepEqual([...s.agents.list.values()].map(item => item.input.agent), ['codex', 'codex'])
  const other = await s.create(s.project.id, { coder: codex })
  const later = s.start({ agents: async () => ({ codex: { coder: false, reviewer: false, reason: 'O sandbox não abriu.' } }) })
  const card = await s.drive(later, other.id, s.settled)
  assert.deepEqual([card.flag, s.agents.list.size], ['needs_you', 2])
  assert.match(card.flagReason, /sandbox não abriu/)
  await s.close()
})

test('programa e revisa quem o card escolheu, entre Claude Code, Antigravity e Codex', { skip }, async () => {
  const able = { coder: true, reviewer: true, reason: null }
  const s = await scene(message => {
    if (message.role === 'reviewer') return verdict(message.text)
    writeFileSync(join(message.cwd, 'soma.txt'), 'soma da sessão ' + message.session)
  }, {}, { agents: async () => ({ claude: able, antigravity: able, codex: able }) })
  const engine = s.start()
  await engine.tick()
  for (const [coder, reviewer] of [['claude', 'antigravity'], ['antigravity', 'codex'], ['codex', 'claude']]) {
    const made = await s.client('POST', '/cards', { title: 'Com ' + coder, project: s.project.id, column: 'todo', coder: { agent: coder }, reviewer: { agent: reviewer } })
    assert.equal(made.status, 201, coder + ' e ' + reviewer)
    assert.equal((await s.drive(engine, made.body.card.id, s.settled)).column, 'delivered')
    assert.deepEqual([...s.agents.list.values()].slice(-2).map(({ input }) => [input.role, input.agent]), [['coder', coder], ['reviewer', reviewer]])
  }
  await s.close()
})

test('contagem do Gradle vem dos arquivos JUnit desta execução', () => {
  const dir = temporary('junit')
  try {
    const folder = join(dir, 'app/build/test-results/test')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'TEST-a.xml'), '<testsuite><testcase name="soma" classname="x.Soma"/><testcase name="nega" classname="x.Soma"><failure>x</failure></testcase></testsuite>')
    writeFileSync(join(dir, 'TEST-solto.xml'), '<testcase name="fora"/>')
    assert.deepEqual(countJUnit(junitFiles(dir, Date.now() - 1000)), { total: 2, passed: 1, failed: 1, skipped: 0, failures: ['Soma › nega'] })
    assert.deepEqual(junitFiles(dir, Date.now() + 60_000), [])
    assert.equal(readdirSync(dir).length, 2)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
