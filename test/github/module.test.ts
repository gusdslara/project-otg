import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { Principal } from '../../shared/contract.ts'
import type { InboxIssue } from '../../shared/github.ts'
import { errorReply, HttpError, type Data, type Reply } from '../../src/common.ts'
import { createHub, isHub } from '../../src/github/hub.ts'
import { DAILY, githubModule } from '../../src/github/index.ts'
import type { RelayCall, RelayContext } from '../../src/relay-modules.ts'
import { addUser, world } from '../access/world.ts'
import { errors, kanban, skip, startPostgres, stopCluster } from '../kanban/support.ts'
import { fakeGithub } from './fake.ts'

await startPostgres()
after(async () => { await stopCluster(); assert.deepEqual(errors, []) })
const onError = (error: unknown) => { errors.push(error) }

/** O fetch do painel, que entrega a pergunta ao GitHub em memória. */
const sendTo = (github: ReturnType<typeof fakeGithub>) => (async (_url: string, init: RequestInit) => { const { query, variables } = JSON.parse(String(init.body)); return Response.json(await github.graphql(query, variables)) }) as unknown as typeof fetch

test('pelo relay: cada um vê as issues dos projetos dele, e só quem gerencia cards decide', { skip }, async () => {
  const board = await kanban(), github = fakeGithub()
  const a = await world({ options: { kanban: board.service, modules: [githubModule({ kanban: () => board.service, token: 'segredo', send: sendTo(github), every: 0, onError })] } })
  try {
    const mine = await board.project(), other = await board.project({}, '/repos/outro', 'casa', 'dono/outro')
    await a.poll('casa', { protocol: 3, projects: [{ id: 'app', path: '/repos/app' }, { id: 'outro', path: '/repos/outro' }] })
    const issue = github.add({ title: 'Minha' }), hidden = github.add({ title: 'De outro', repo: 'dono/outro' }), made = github.board()
    github.place(made, issue)
    await addUser(a.directory!, 'dev', { name: 'Davi', grants: [{ projects: [{ id: 'app', path: '/repos/app' }] }] })
    await addUser(a.directory!, 'sales', { name: 'Vera', grants: [{}] })
    const owner = await a.login(), dev = await a.enter('davi'), sales = await a.enter('vera')
    const titles = async (token: string) => (await a.call('GET', '/v1/github/issues', undefined, token)).body.issues.map((item: Data) => item.title).sort()
    assert.deepEqual([await titles(owner), await titles(dev)], [['De outro', 'Minha'], ['Minha']])
    const act = (token: string, body: Data) => a.call('POST', '/v1/github/issues', body, token)
    assert.equal((await act(dev, { action: 'ignore', project: other.id, issue: hidden.id })).status, 404)
    // A issue de outro repositório não passa pelo projeto que a pessoa tem.
    assert.equal((await act(dev, { action: 'close', reason: 'completed', project: mine.id, issue: hidden.id })).status, 404)
    assert.equal((await act(sales, { action: 'ignore', project: mine.id, issue: issue.id })).body.capability, 'cards.manage')
    assert.equal(hidden.state, 'OPEN')
    // O quadro é da conta inteira.
    assert.equal((await a.call('GET', '/v1/github', undefined, dev)).status, 404)
    const wanted = { owner: 'dono', number: String(made.number) }
    assert.equal((await a.call('GET', '/v1/github/board', undefined, dev, { query: wanted })).status, 404)
    const seen = await a.call('GET', '/v1/github/board', undefined, sales, { query: wanted })
    assert.deepEqual([seen.status, seen.body.canManage, seen.body.items[0].projects], [200, false, [mine.id]])
    assert.equal((await act(dev, { action: 'card', project: mine.id, issue: issue.id })).status, 200)
    assert.equal((await board.client('GET', '/board')).body.cards[0].column, 'ideas')
    assert.equal((await a.call('GET', '/v1/github/issues')).status, 401)
    const line = (await a.lines()).find(item => item.params?.action === 'close' || JSON.stringify(item).includes('github'))
    assert.ok(line, 'o que muda fica no registro')
  } finally { await a.close() }
})

/** O módulo sozinho, com máquinas de mentira: cada uma tem a sua conta do GitHub e as suas análises. */
async function machines(settings: { casa?: Data; github?: ReturnType<typeof fakeGithub> } = {}) {
  const w = await kanban(), github = settings.github ?? fakeGithub(), hub = createHub(github.graphql), clock = { now: 1_900_000_000_000 }
  const state = { online: ['casa'] as string[], refuse: {} as Record<string, Reply>, agents: ['claude'] as string[], asked: [] as Data[], jobs: new Map<string, Data>(), inside: 0 }
  const person = { id: 'u', name: 'Ana', role: 'admin', can: [], projects: '*', folders: [], language: 'pt-BR', credential: '', confirmedAt: 0 } as unknown as Principal
  const context = {
    machines: new Map(), accounts: { machines: () => ['casa', 'velha'].map(id => ({ id })) },
    principal: () => person, system: () => { if (state.inside) throw new Error('o sistema não age dentro de um pedido'); return person },
    told: (machine: string) => ({ state: state.online.includes(machine) ? 'online' : 'offline' }),
    profile: () => ({ projects: [{ id: 'app', path: '/repos/app' }] }),
    async ask(machine: string, _who: Principal, { body = {} }: { body?: Data }): Promise<Reply> {
      if (!state.online.includes(machine)) throw new HttpError(503, 'Máquina fora do ar.', { offline: true })
      state.asked.push({ machine, ...body })
      if (state.refuse[machine]) return state.refuse[machine]
      try {
        if (body.action === 'analyze') {
          if (!state.agents.length) throw new HttpError(409, 'Nenhum agente conectado nesta máquina. A análise precisa de Claude Code, Antigravity ou Codex.', { agents: [] })
          const job = { id: 'j' + (state.jobs.size + 1), state: 'running', agent: 'claude', at: clock.now, reason: null, result: null }
          state.jobs.set(job.id, job)
          return { status: 200, body: job }
        }
        if (body.action === 'analysis') { const job = state.jobs.get(body.job); if (!job) throw new HttpError(404, 'A máquina não tem mais esta análise.'); return { status: 200, body: job } }
        assert.ok(isHub(body.action))
        return { status: 200, body: await hub(body.action, body) }
      } catch (error) { return errorReply(error) }
    },
  } as unknown as RelayContext
  const made = githubModule({ kanban: () => w.service, now: () => clock.now, every: 0, onError })(context) as ReturnType<ReturnType<typeof githubModule>> & { look(): Promise<void> }
  const call = async (key: string, body: Data = {}, query: Record<string, string> = {}, params: Record<string, string> = {}): Promise<Reply> => {
    state.inside++
    try { return await made.routes![key]!({ method: 'GET', path: '', token: 't', body, query, params, who: { account: { name: 'Ana' } }, can: ['cards.view', 'cards.manage'], requestId: 'r' + Math.random() } as unknown as RelayCall) } catch (error) { return errorReply(error) } finally { state.inside-- }
  }
  const project = await w.project()
  const act = (issue: { id: string }, body: Data) => call('POST github/issues', { project: project.id, issue: issue.id, ...body })
  const inbox = async (): Promise<InboxIssue[]> => { const answer = await call('GET github/issues'); assert.equal(answer.status, 200, JSON.stringify(answer.body)); return answer.body.issues }
  return { w, github, state, clock, call, act, inbox, project, look: () => made.look() }
}

test('sem conta, sem permissão Projects ou com OTG antigo, a tela recebe o motivo de cada máquina', { skip }, async () => {
  const s = await machines()
  s.github.state.scope = false
  s.state.online.push('velha')
  s.state.refuse.velha = { status: 404, body: { error: 'Operação inválida.' } }
  const home = (await s.call('GET github')).body
  assert.deepEqual([home.via, home.problems.map((item: Data) => [item.machine, item.kind])], [null, [['casa', 'scope'], ['velha', 'outdated']]])
  const board = s.github.board()
  assert.equal((await s.call('GET github/board', {}, { owner: 'dono', number: String(board.number) })).body.github, 'scope')
  s.github.state.scope = true
  assert.equal((await s.call('GET github')).body.via, 'casa')
  s.state.online = []
  assert.equal((await s.call('GET github/board', {}, { owner: 'dono', number: String(board.number) })).body.github, 'login')
})

test('a decisão fica guardada, volta atrás, e a mesma issue no quadro e na entrada é um card só', { skip }, async () => {
  const s = await machines(), one = s.github.add(), two = s.github.add(), three = s.github.add(), board = s.github.board(), item = s.github.place(board, one)
  assert.equal((await s.inbox()).length, 3)
  const made = (await s.act(one, { action: 'card' })).body.card
  const imported = await s.call('POST github/items', { owner: 'dono', number: board.number, action: 'import', items: [{ id: item.id }] })
  assert.deepEqual(imported.body.cards, [made])
  await s.act(two, { action: 'ignore' })
  const of = async (issue: { id: string }) => (await s.inbox()).find(found => found.contentId === issue.id)!
  assert.deepEqual([(await of(one)).decision, (await of(one)).card?.id, (await of(two)).decision, (await of(two)).decidedBy, (await of(three)).decision], ['card', made, 'ignored', 'Ana', null])
  await s.act(two, { action: 'restore' })
  assert.equal((await of(two)).decision, null)
  // Desfazer o card recém-criado o arquiva; um que já andou, não.
  assert.equal((await s.act(one, { action: 'restore' })).status, 200)
  assert.deepEqual([(await of(one)).decision, (await s.w.client('GET', '/board')).body.cards.length], [null, 0])
  assert.equal((await s.act(one, { action: 'card' })).body.card, made)
  await s.w.move(made, 'todo')
  assert.equal((await s.act(one, { action: 'restore' })).status, 409)
  // Fechada aqui continua na lista das fechadas.
  assert.equal((await s.act(three, { action: 'close' })).status, 400)
  assert.equal(three.state, 'OPEN')
  await s.act(three, { action: 'close', reason: 'not_planned' })
  assert.deepEqual([three.state, three.stateReason, (await of(three)).decision], ['CLOSED', 'NOT_PLANNED', 'closed'])
  await s.act(two, { action: 'reply', text: 'Obrigado!' })
  assert.ok(two.comments[0].startsWith('Obrigado!') && (await of(two)).answeredAt)
})

test('repositório que falha mostra o motivo e não esconde os outros', { skip }, async () => {
  const s = await machines()
  await s.w.project({}, '/repos/sumiu', 'casa', 'dono/sumiu')
  s.github.add()
  const { projects, issues } = (await s.call('GET github/issues')).body
  assert.deepEqual([issues.length, projects.map((item: Data) => item.problem?.kind ?? null)], [1, [null, 'missing']])
})

test('a análise é pedida, guardada e dita velha quando a issue muda; sem agente, diz isso', { skip }, async () => {
  const s = await machines(), issue = s.github.add({ body: 'Não salva' })
  s.state.agents = []
  const refused = await s.act(issue, { action: 'analyze' })
  assert.deepEqual([refused.status, refused.body.agents], [409, []])
  s.state.agents = ['claude']
  assert.equal((await s.act(issue, { action: 'analyze' })).status, 200)
  const sent = s.state.asked.find(item => item.action === 'analyze' && item.issue)!
  assert.deepEqual([sent.project, sent.issue.body], ['app', 'Não salva'])
  assert.equal((await s.inbox())[0].analysis!.state, 'running')
  const result = { kind: 'bug', verdict: 'likely', summary: 'É um defeito.', places: [], reproduce: [], effort: 'low', risk: 'low', reply: '', commit: 'abc' }
  Object.assign(s.state.jobs.get([...s.state.jobs.keys()].at(-1)!)!, { state: 'done', result })
  const one = (await s.call('GET github/issues/one', {}, { project: s.project.id, issue: issue.id })).body
  assert.deepEqual([one.analysis.state, one.analysis.result.summary, one.analysis.stale], ['done', 'É um defeito.', false])
  issue.body = 'Outra coisa'
  assert.equal((await s.inbox())[0].analysis!.stale, true)
  assert.equal(s.github.writes.length, 0, 'analisar não escreve no GitHub')
  // A máquina que reiniciou não deixa a tela esperando para sempre.
  await s.act(issue, { action: 'analyze' }); s.state.jobs.clear(); await s.look()
  assert.deepEqual([(await s.inbox())[0].analysis!.state, /reiniciou/.test((await s.inbox())[0].analysis!.reason!)], ['failed', true])
})

test('a análise automática nasce desligada, só lê as issues novas, uma por vez, e para no limite do dia', { skip }, async () => {
  const s = await machines()
  s.clock.now = Date.parse('2030-01-01')
  s.github.add({ createdAt: '2029-12-31T00:00:00Z' })
  const begun = () => s.state.asked.filter(item => item.action === 'analyze').length
  await s.look()
  assert.equal(begun(), 0)
  assert.equal((await s.call('PATCH github/projects/:id', { analyze: true }, {}, { id: s.project.id })).body.project.analyze, true)
  await s.look()
  assert.equal(begun(), 0, 'a que já existia não é lida')
  for (let at = 0; at < DAILY + 3; at++) s.github.add({ createdAt: '2030-01-01T01:00:00Z' })
  await s.look(); await s.look()
  assert.equal(begun(), 1, 'uma por vez')
  for (let at = 0; at < DAILY + 5; at++) { for (const job of s.state.jobs.values()) job.state = 'failed'; await s.look() }
  assert.equal(begun(), DAILY)
  s.clock.now += 25 * 3_600_000
  for (let at = 0; at < 2; at++) { for (const job of s.state.jobs.values()) job.state = 'failed'; await s.look() }
  assert.ok(begun() > DAILY)
  assert.equal((await s.w.client('GET', '/board')).body.cards.length, 0, 'a análise não cria card')
})
