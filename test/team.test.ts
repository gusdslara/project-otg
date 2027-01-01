import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { conversationTools } from '../src/card-drafts.ts'
import type { Data, Reply } from '../src/common.ts'
import { createCardMcp } from '../src/engine/mcp.ts'
import { startSessionCards } from '../src/session-cards.ts'
import { lookOf, waitsByMachine, type FrontView, type TeamView } from '../shared/team.ts'
import { hostApp, until } from './host-app.ts'

const TIMES = { beat: 30, settle: 60, lost: 200, again: 60, far: 30 }
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@exemplo.com', '-c', 'commit.gpgsign=false', '-C', cwd, ...args], { encoding: 'utf8' }).trim()

/** A host whose AI can use the tools of the OTG, as with the Kanban on. */
function world({ repository = true, panel, timing = {} }: { repository?: boolean; panel?: (body: Data) => Promise<Reply>; timing?: Data } = {}) {
  const mcp = createCardMcp('segredo'), tokens = new Map<string, string>(), a = hostApp({ timing: { machine: () => ({ at: 0 }), team: TIMES, ...timing } })
  const connect = () => {
    a.host.automation.onCards(async () => [], (session, access) => { const made = conversationTools(mcp, 'http://127.0.0.1:1/mcp')(session, access); tokens.set(session, made.mcp.token); return made })
    if (panel) a.host.automation.onPanel(panel)
  }
  connect()
  if (repository) { git(a.project, 'init', '-q', '-b', 'main'); writeFileSync(join(a.project, 'a.txt'), '1'); git(a.project, 'add', '.'); git(a.project, 'commit', '-qm', 'um') }
  const rpc = async (session: string, method: string, params: Data = {}) => (await mcp.handle({ method: 'POST', authorization: 'Bearer ' + await until(() => tokens.get(session)), body: { jsonrpc: '2.0', id: 1, method, params } })).body!
  const use = async (session: string, name: string, input: Data = {}) => { const { content, isError } = (await rpc(session, 'tools/call', { name, arguments: input })).result; return { text: content[0].text as string, isError: Boolean(isError) } }
  const team = async (session: string): Promise<TeamView> => (await a.line(session)).team
  const front = async (session: string, title: string): Promise<FrontView> => (await team(session)).fronts.find(item => item.title === title)!
  return Object.assign(a, {
    use, team, front, connect, tokens,
    tools: async (session: string) => (await rpc(session, 'tools/list')).result.tools.map((tool: Data) => tool.name) as string[],
    look: (session: string, title: string, look: string) => until(async () => { const found = await front(session, title); return found && lookOf(found) === look ? found : undefined }),
    act: (session: string, body: Data, extra = {}) => a.call('POST', 'team', { session, ...body }, extra),
    /** What the OTG sent to a conversation to call it back. */
    calls: (session: string) => [...a.store.messages(session).filter((row: Data) => row.role === 'user').map((row: Data) => String(row.text)), ...a.store.queue(session).map(row => String(row.text))].filter(text => text.startsWith('Aviso do OTG')),
    file: (name: string) => writeFileSync(join(a.path, name), ''),
  })
}
type World = ReturnType<typeof world>
const mother = async (a: World, text = 'faça a loja, espera') => (await a.start(text)).id as string
const SHOP = [{ name: 'api', title: 'API', prompt: 'faça a api' }, { name: 'tela', title: 'Tela', prompt: 'faça a tela espera' }, { name: 'junta', title: 'Junção', prompt: 'junte tudo', wait_for: ['api', 'tela'], coordinator: true }]

test('um pedido vira frentes, cada uma com conversa, branch e pasta próprias, e quem espera só começa depois', async () => {
  const a = world()
  try {
    const id = await mother(a), answer = await a.use(id, 'split_work', { title: 'Loja', fronts: SHOP })
    assert.ok(!answer.isError, answer.text)
    const api = await a.look(id, 'API', 'done'), screen = await a.look(id, 'Tela', 'running'), join_ = await a.front(id, 'Junção')
    assert.deepEqual([lookOf(join_), join_.session, join_.role], ['waiting', null, 'coordinator'])
    assert.deepEqual(waitsByMachine(await a.team(id), join_).map(group => [group.machine?.name, group.fronts.map(item => item.title)]), [['Casa', ['Tela']]])
    const [one, two] = [a.store.get(api.session!), a.store.get(screen.session!)]
    assert.ok(one.cwd !== two.cwd && one.cwd !== a.project && existsSync(join(String(one.cwd), 'a.txt')))
    assert.equal(git(String(one.cwd), 'branch', '--show-current'), api.branch)
    assert.match(api.branch!, /^otg\/api-/)
    assert.deepEqual([one.parent, (await a.line(api.session!)).front.origin.session], [id, id])
    // The conversation shows only the request; the AI also gets what it has to know of the others.
    assert.equal(a.store.messages(String(one.id)).find((row: Data) => row.role === 'user')!.text, 'faça a api')
    const heard = a.prompts().find(text => text.startsWith('faça a api'))!
    assert.match(heard, /frente “API”/); assert.match(heard, /Sem fazer merge, deploy nem release: quem junta tudo é a frente “Junção”/)
    a.file('pode')
    await a.look(id, 'Junção', 'done')
    assert.match(a.prompts().find(text => text.startsWith('junte tudo'))!, /## API \(Casa\): terminou[^]*Feito: faça a api[^]*## Tela \(Casa\): terminou/)
    await until(() => a.calls(id).length === 1)
    await wait(300)
    assert.equal(a.calls(id).length, 1, 'chamada uma vez só')
    assert.match(a.calls(id)[0]!, /as frentes de “Loja” acabaram[^]*Junção[^]*já juntou/)
    assert.ok((await a.team(id)).ended)
  } finally { a.close() }
})

test('uma que falha não deixa a seguinte começar às cegas: quem dividiu é chamada uma vez e decide', async () => {
  const a = world()
  try {
    const id = await mother(a)
    await a.use(id, 'split_work', { title: 'Loja', fronts: [{ name: 'api', title: 'API', prompt: 'quebra' }, { name: 'tela', title: 'Tela', prompt: 'faça a tela', wait_for: ['api'] }] })
    assert.ok((await a.look(id, 'API', 'failed')).why)
    const blocked = await a.look(id, 'Tela', 'blocked')
    assert.deepEqual([blocked.session, blocked.blocked.length], [null, 1])
    await until(() => a.calls(id).length === 1)
    await wait(200)
    assert.equal(a.calls(id).length, 1)
    assert.match(a.calls(id)[0]!, /uma frente parou sem terminar, e “Tela” espera por isso[^]*decide_front/)
    assert.ok(!a.prompts().some(text => text.startsWith('faça a tela')))
    // Again, with another request.
    const answer = await a.use(id, 'decide_front', { front: 'api', decision: 'retry', prompt: 'quebra de novo' })
    assert.ok(!answer.isError, answer.text)
    await until(() => a.calls(id).length === 2)
    assert.ok(!(await a.use(id, 'decide_front', { front: 'API', decision: 'without' })).isError)
    await a.look(id, 'Tela', 'done')
    await until(() => a.calls(id).length === 3)
    assert.match(a.calls(id)[2]!, /uma não terminou/)
  } finally { a.close() }
})

test('a frente que diz que não deu conta como falha, e o que ela diz chega a quem espera', async () => {
  const a = world()
  try {
    const id = await mother(a)
    await a.use(id, 'split_work', { title: 'Loja', fronts: [{ name: 'a', title: 'A', prompt: 'primeira espera' }, { name: 'b', title: 'B', prompt: 'segunda', wait_for: ['a'] }] })
    const front = await a.look(id, 'A', 'running')
    assert.deepEqual((await a.tools(front.session!)).filter(name => ['split_work', 'open_subsession', 'report_front'].includes(name)), ['report_front'], 'uma frente não abre outras')
    assert.ok(!(await a.use(front.session!, 'report_front', { ok: false, summary: 'Falta a chave da API.' })).isError)
    a.file('pode')
    assert.equal((await a.look(id, 'A', 'failed')).why, 'Falta a chave da API.')
    await a.look(id, 'B', 'blocked')
  } finally { a.close() }
})

test('depois de um reinício as frentes esperam como antes, nada começa de novo e quem dividiu é chamada uma vez', async () => {
  const a = world()
  try {
    const id = await mother(a)
    await a.use(id, 'split_work', { title: 'Loja', fronts: SHOP })
    await a.look(id, 'API', 'done')
    const before = await a.look(id, 'Tela', 'running')
    await a.line(before.session!, 'working')
    a.restart(); a.connect()
    assert.equal(lookOf(await a.front(id, 'Junção')), 'waiting')
    // As a fall right after the work began, before it was written that it did.
    a.store.db.prepare("UPDATE fronts SET state = 'starting', session = NULL WHERE title = 'Tela'").run()
    a.file('pode')
    assert.equal((await a.look(id, 'Tela', 'done')).session, before.session, 'a mesma conversa')
    await a.look(id, 'Junção', 'done')
    await until(() => a.calls(id).length === 1)
    a.restart(); a.connect()
    await wait(300)
    assert.equal(a.calls(id).length, 1)
    for (const title of ['API', 'Tela', 'Junção']) assert.equal(a.store.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE title = ?').get(title)!.n, 1, title)
  } finally { a.close() }
})

test('a chamada que já estava na fila quando o serviço caiu ainda chega', async () => {
  const a = world()
  try {
    const id = await mother(a)
    await a.use(id, 'split_work', { title: 'Loja', fronts: [{ name: 'a', title: 'A', prompt: 'faça' }] })
    await until(() => a.store.queue(id).length === 1)
    a.restart(); a.connect()
    a.file('pode')
    await until(() => a.prompts().some(text => text.startsWith('Aviso do OTG') || text.includes('as frentes de “Loja” acabaram')))
    assert.equal(a.calls(id).length, 1)
  } finally { a.close() }
})

test('a pessoa pausa, para, muda a ordem e dispensa uma frente; o trabalho que ela parou não chama ninguém', async () => {
  const a = world()
  try {
    await a.call('POST', 'resources', { action: 'rules', rules: { children: 1, most: 0 } })
    const id = await mother(a)
    await a.use(id, 'split_work', { title: 'Loja', fronts: ['um', 'dois', 'três'].map(name => ({ name, title: name, prompt: name + ' espera' })) })
    const one = await a.look(id, 'um', 'running'), [, two, three] = (await a.team(id)).fronts
    assert.match((await until(async () => { const found = await a.front(id, 'dois'); return found.why ? found : undefined })).why!, /limite/)
    assert.equal((await a.act(id, { action: 'move', front: three!.id, before: two!.id })).status, 200)
    assert.equal((await a.act(id, { action: 'pause', front: three!.id })).status, 200)
    assert.equal((await a.act(id, { action: 'stop', front: one.id })).status, 200)
    await a.look(id, 'um', 'stopped')
    // The first in the order is paused, so the next one goes.
    await a.look(id, 'dois', 'running')
    assert.equal(lookOf(await a.front(id, 'três')), 'paused')
    assert.deepEqual((await a.team(id)).fronts.map(item => item.title), ['um', 'três', 'dois'])
    assert.equal((await a.act(id, { action: 'cancel', front: two!.id })).status, 409, 'já começou')
    assert.equal((await a.act(id, { action: 'stop' })).status, 200)
    await until(async () => (await a.team(id)).ended)
    await wait(150)
    assert.deepEqual(a.calls(id), [])
  } finally { a.close() }
})

test('um plano errado não começa nada, e cada recusa diz por quê', async () => {
  const a = world()
  try {
    const id = await mother(a), split = (fronts: Data[]) => a.use(id, 'split_work', { title: 'Loja', fronts })
    for (const [fronts, why] of [
      [[{ name: 'a', title: 'A', prompt: 'x', wait_for: ['b'] }, { name: 'b', title: 'B', prompt: 'y', wait_for: ['a'] }], /em círculo: “A” → “B” → “A”/],
      [[{ name: 'a', title: 'A', prompt: 'x', wait_for: ['c'] }], /espera por “c”, que não é uma frente/],
      [[{ name: 'a', title: 'A', prompt: 'x' }, { name: 'A', title: 'B', prompt: 'y' }], /duas frentes com o nome/],
      [[{ name: 'a', title: 'A', prompt: 'x', machine: 'produção' }], /não está ligada a um painel/],
      [[{ name: 'a', title: 'A', prompt: 'x', agent: 'outro' }], /Agente desconhecido/],
      [[], /de 1 a 20 frentes/],
    ] as [Data[], RegExp][]) { const answer = await split(fronts); assert.ok(answer.isError); assert.match(answer.text, why) }
    assert.equal(await a.team(id), null)
    assert.equal(a.store.list().length, 1)
  } finally { a.close() }
})

test('a pessoa que escreve na frente que falhou destrava quem esperava por ela', async () => {
  const a = world()
  try {
    const id = await mother(a)
    await a.use(id, 'split_work', { title: 'Loja', fronts: [{ name: 'a', title: 'A', prompt: 'recusar' }, { name: 'b', title: 'B', prompt: 'segunda', wait_for: ['a'] }] })
    await a.look(id, 'B', 'blocked')
    const { session } = await a.front(id, 'A')
    assert.ok((await a.call('POST', 'message', { session, text: 'tente outra vez' })).status < 300)
    await a.look(id, 'A', 'done'); await a.look(id, 'B', 'done')
  } finally { a.close() }
})

test('sem repositório, a frente trabalha na pasta do projeto', async () => {
  const a = world({ repository: false })
  try {
    const id = await mother(a), made = await a.use(id, 'open_subsession', { title: 'Medir', prompt: 'meça' })
    assert.match(made.text, /^Sub-sessão aberta: Medir \(id /)
    assert.deepEqual([(await a.front(id, 'Medir')).branch, a.store.get(/\(id ([\w-]+)\)/.exec(made.text)![1]!).cwd], [null, null])
    await until(() => a.calls(id).length === 1)
  } finally { a.close() }
})

test('enquanto as frentes andam, a conversa que dividiu não conta como concluída nem é mandada terminar a entrega', async () => {
  const a = world(), told: Data[] = []
  const cards = startSessionCards({ host: a.host, store: a.store, title: async () => null, judge: async () => null, delayMs: 10, pollMs: 50, onError: () => {},
    api: { call: async (action: string, body: Data) => { if (action === 'session') told.push(body); return { status: 200, body: action === 'session' ? { card: { id: 'c', number: 1, title: 'x' } } : {} } } } as never })
  try {
    a.connect()
    const id = await mother(a), said = () => told.filter(body => body.session === id).at(-1)!
    await a.use(id, 'split_work', { title: 'Loja', fronts: [{ name: 'api', title: 'API', prompt: 'recusar' }, { name: 'tela', title: 'Tela', prompt: 'faça a tela', wait_for: ['api'] }] })
    await a.look(id, 'Tela', 'blocked')
    a.file('pode')
    await until(() => a.calls(id).length === 1 && a.store.get(id).situation === 'done' && !a.host.automation.busy(id))
    await until(() => said().situationText === 'Espera as frentes do trabalho: 0 de 2 prontas.')
    assert.equal(said().situation, 'working'); assert.equal(said().check, undefined)
    const finish = () => a.host.automation.finishDelivery(id, a.store.lastRequestOf(id)!.sequence, null, 'Falta algo.')
    assert.equal(finish(), false)
    assert.equal((await a.act(id, { action: 'stop' })).status, 200)
    await until(() => said().situation === 'done')
    assert.equal(finish(), true)
  } finally { await cards.stop(); a.close() }
})
