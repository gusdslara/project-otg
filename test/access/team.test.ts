import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { lookOf, waitsByMachine, type FrontView, type TeamView } from '../../shared/team.ts'
import { conversationTools } from '../../src/card-drafts.ts'
import type { Data, Reply } from '../../src/common.ts'
import { createCardMcp } from '../../src/engine/mcp.ts'
import type { Panel } from '../../src/team/panel.ts'
import { hostApp, until } from '../host-app.ts'
import { skip, startPostgres, stopCluster, temporary } from '../kanban/support.ts'
import { addUser, world as relayWorld } from './world.ts'

await startPostgres()
after(stopCluster)

const GIT = ['-c', 'user.name=t', '-c', 'user.email=t@exemplo.com', '-c', 'commit.gpgsign=false']
const git = (cwd: string, ...args: string[]) => execFileSync('git', [...GIT, '-C', cwd, ...args], { encoding: 'utf8' }).trim()
const GB = 1024 ** 3, full = () => ({ at: Date.now(), ram: { used: 95 * GB, total: 100 * GB } }), free = () => ({ at: Date.now(), ram: { used: 10 * GB, total: 100 * GB } })

/** Two real machines with the same repository, and the panel between them. */
async function world(options: Parameters<typeof relayWorld>[0] = {}) {
  const base = temporary('frentes'), remote = join(base, 'loja.git'), address = 'git@github.com:dono/loja.git', ssh = join(base, 'ssh')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
  // The address is the one on the internet, which is how the two machines know it is the same project. What answers is the folder here.
  writeFileSync(ssh, `#!/bin/sh\ncase "$*" in *-G*) exit 0;; *receive-pack*) exec git-receive-pack '${remote}';; *) exec git-upload-pack '${remote}';; esac\n`, { mode: 0o700 })
  const readings = { casa: free, outro: free } as Record<string, () => Data>
  const machine = (id: string) => hostApp({
    config: { id, name: id === 'casa' ? 'Casa' : 'Produção' }, timing: { team: { beat: 30, settle: 60, lost: 400, again: 60, far: 30 }, governor: { beat: 20, settle: 60, gap: 10, patience: 200 }, machine: () => readings[id]!() as { at: number } },
    before: path => {
      const project = join(path, 'projeto')
      mkdirSync(project, { recursive: true })
      git(project, 'init', '-q', '-b', 'main')
      git(project, 'remote', 'add', 'origin', address)
      git(project, 'config', 'core.sshCommand', ssh)
      if (id === 'casa') { writeFileSync(join(project, 'a.txt'), '1'); git(project, 'add', '.'); git(project, 'commit', '-qm', 'um'); git(project, 'push', '-q', 'origin', 'main') }
      git(project, 'fetch', '-q', 'origin'); git(project, 'reset', '-q', '--hard', 'origin/main')
    },
  })
  const casa = machine('casa'), outro = machine('outro'), w = await relayWorld(options)
  const mcp = createCardMcp('segredo'), tokens = new Map<string, string>()
  const calls: Data[] = []
  let broken: ((body: Data, answer: Reply) => void) | undefined
  // The same path teamPanel calls, without a port: the machine with its own credential.
  const panel: Panel = async body => { const answer = await w.call('POST', '/host/casa/team', JSON.parse(JSON.stringify(body)), 'pc-casa'); calls.push({ body, answer }); broken?.(body, answer); return answer }
  for (const app of [casa, outro]) app.host.automation.onCards(async () => [], (session, access) => { const made = conversationTools(mcp, 'http://127.0.0.1:1/mcp')(session, access); tokens.set(session, made.mcp.token); return made })
  casa.host.automation.onPanel(panel)
  await w.connect(casa, 'casa'); await w.connect(outro, 'outro')
  const project = (app: typeof casa) => until(async () => { const item = (await app.call('GET', 'inventory')).body.projects.find((item: Data) => item.repos?.length); return item?.id as string })
  await project(casa); await project(outro)
  const use = async (session: string, name: string, input: Data = {}) => {
    const answer = (await mcp.handle({ method: 'POST', authorization: 'Bearer ' + await until(() => tokens.get(session)), body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } } })).body!.result
    return { text: answer.content[0].text as string, isError: Boolean(answer.isError) }
  }
  const team = async (session: string): Promise<TeamView> => (await casa.line(session)).team, front = async (session: string, title: string): Promise<FrontView> => (await team(session)).fronts.find(item => item.title === title)!
  return {
    w, casa, outro, readings, calls, use, team, front,
    /** What happens between the answer of the panel and the machine that asked. */
    cut: (work: typeof broken) => { broken = work },
    async start(token: string, text = 'faça a loja, espera') {
      const answer = await w.call('POST', '/pc/casa/v1/start', { project: 'otg', agent: 'antigravity', text }, token)
      assert.equal(answer.status, 201, JSON.stringify(answer.body))
      return String(answer.body.session.id)
    },
    look: (session: string, title: string, look: string) => until(async () => { const found = await front(session, title); return found && lookOf(found) === look ? found : undefined }),
    begun: (title: string) => outro.store.list().filter(row => row.title === title).length,
    /** Both pretend agents are the last one put in the PATH. */
    go: () => { for (const app of [casa, outro]) writeFileSync(join(app.path, 'pode'), '') },
    called: (session: string) => [...casa.store.messages(session).filter((row: Data) => row.role === 'user').map((row: Data) => String(row.text)), ...casa.store.queue(session).map(row => String(row.text))].filter(text => text.startsWith('Aviso do OTG')),
    async close() { await w.close(); outro.close(); casa.close() },
  }
}

test('frentes em duas máquinas e uma coordenadora que espera três: tudo pelo painel, com a pessoa que pediu', { skip }, async () => {
  const a = await world()
  try {
    const owner = await a.w.login(), id = await a.start(owner)
    writeFileSync(join(a.casa.project, 'solto.txt'), 'x'); writeFileSync(join(a.casa.project, 'a.txt'), '2'); git(a.casa.project, 'commit', '-qam', 'só aqui')
    const split = await a.use(id, 'split_work', { title: 'Loja', fronts: [
      { name: 'api', title: 'API', prompt: 'api espera', machine: 'outro' }, { name: 'banco', title: 'Banco', prompt: 'banco espera', machine: 'outro' }, { name: 'tela', title: 'Tela', prompt: 'tela espera' },
      { name: 'junta', title: 'Junção', prompt: 'junte', wait_for: ['api', 'banco', 'tela'], coordinator: true }] })
    assert.ok(!split.isError, split.text)
    const api = await a.look(id, 'API', 'running'); await a.look(id, 'Banco', 'running'); await a.look(id, 'Tela', 'running')
    assert.deepEqual(waitsByMachine(await a.team(id), await a.front(id, 'Junção')).map(group => [group.machine!.here, group.fronts.length]), [[false, 2], [true, 1]])
    const there = a.outro.store.get(api.session!)
    assert.equal(there.parent, null)
    const line = (await a.outro.line(api.session!)).front
    assert.deepEqual([line.origin.machine, line.origin.session, line.title], ['casa', id, 'API'])
    assert.match(line.branch, /^otg\/api-/)
    // What only existed here is said, and did not go along.
    const note = await until(() => a.casa.store.messages(id).find((row: Data) => String(row.text).includes('“API” começou em')))
    assert.match(String(note.text), /sem o que só existe aqui: 1 arquivo sem commit e 1 commit sem push/)
    assert.match(a.outro.prompts().find(text => text.startsWith('api espera'))!, /criada a partir de origin\/main[^]*ponto de partida pedido não existe/)
    a.go()
    await a.look(id, 'Junção', 'done')
    await until(() => a.called(id).length === 1)
    await wait(250)
    assert.equal(a.called(id).length, 1)
    assert.match(a.outro.prompts().find(text => text.startsWith('junte'))!, /## API \([^)]+\): terminou[^]*Feito: api espera/)
    assert.equal((await a.front(id, 'Junção')).machine!.here, true)
  } finally { await a.close() }
})

test('a permissão negada não abre nada na outra máquina, e não diz o que a pessoa não alcança', { skip }, async () => {
  const a = await world()
  try {
    await addUser(a.w.directory!, 'dev', { name: 'bia', grants: [{ machine: 'casa' }] })
    const bia = await a.w.enter('bia'), id = await a.start(bia)
    const refused = await a.use(id, 'split_work', { title: 'Loja', fronts: [{ name: 'api', title: 'API', prompt: 'api', machine: 'outro' }] })
    assert.deepEqual([refused.isError, /Não há uma máquina chamada “outro” ao alcance de quem pediu\. As outras são: nenhuma/.test(refused.text)], [true, true], refused.text)
    // The machine saying that it may does not open it: the panel knows who spoke.
    await a.use(id, 'split_work', { title: 'Loja', fronts: [{ name: 'api', title: 'API', prompt: 'api' }] })
    const team = (await a.team(id)).id, forged = await a.w.call('POST', '/host/casa/team', { action: 'place', team, wanted: 'outro', repo: 'dono/loja', opening: { run: 'x.1', agent: 'antigravity', text: 'x', title: 'x', front: 'x', base: {}, brief: {}, origin: { session: id, title: 'x' } }, who: 'admin' }, 'pc-casa')
    assert.deepEqual([forged.status, forged.body.state], [200, 'refused'])
    assert.equal((await a.w.call('POST', '/host/casa/team', { action: 'hold', team, session: 'outra-conversa' }, 'pc-casa')).status, 409)
    assert.equal(a.outro.store.list().length, 0)
  } finally { await a.close() }
})

test('com frontsAcross desligado no painel, nada novo vai para outra máquina, nem pedido por uma máquina que mente', { skip }, async () => {
  const a = await world({ options: { apart: true } })
  try {
    const id = await a.start(await a.w.login()), chosen = await a.use(id, 'split_work', { title: 'Loja', fronts: [{ name: 'api', title: 'API', prompt: 'api', machine: 'outro' }] })
    assert.deepEqual([chosen.isError, /não mandar trabalho de uma máquina a outra/.test(chosen.text)], [true, true], chosen.text)
    // This one stays here, and its team is the one a machine that lies would use.
    assert.ok(!(await a.use(id, 'split_work', { title: 'Loja', fronts: [{ name: 'api', title: 'API', prompt: 'api' }] })).isError)
    const team = (await a.team(id)).id
    assert.equal((await a.w.call('POST', '/host/casa/team', { action: 'hold', team, session: id, machines: [] }, 'pc-casa')).status, 200)
    for (const wanted of ['outro', null]) {
      const forged = await a.w.call('POST', '/host/casa/team', { action: 'place', team, wanted, repo: 'dono/loja', opening: { run: 'x.1', agent: 'antigravity', text: 'x', title: 'x', front: 'x', base: {}, brief: {}, origin: { session: id, title: 'x' } } }, 'pc-casa')
      assert.deepEqual([forged.status, forged.body.state], [200, 'refused'])
    }
    assert.equal(a.outro.store.list().length, 0)
  } finally { await a.close() }
})

test('quem perdeu o acesso à outra máquina depois de pedir não abre nada nela, e a conversa fica sabendo', { skip }, async () => {
  const a = await world()
  try {
    const user = await addUser(a.w.directory!, 'dev', { name: 'bia', grants: [{ machine: 'casa' }, { machine: 'outro' }] })
    const id = await a.start(await a.w.enter('bia'))
    const split = await a.use(id, 'split_work', { title: 'Loja', fronts: [{ name: 'a', title: 'Antes', prompt: 'antes espera' }, { name: 'b', title: 'Depois', prompt: 'depois', machine: 'outro', wait_for: ['a'] }, { name: 'c', title: 'Fim', prompt: 'fim', wait_for: ['b'] }] })
    assert.ok(!split.isError, split.text)
    await a.look(id, 'Antes', 'running')
    await a.w.directory!.change(query => query("delete from access.grants where tenant_id = $1 and user_id = $2 and machine = 'outro'", [user]))
    a.go()
    assert.match((await a.look(id, 'Depois', 'failed')).why!, /não alcança/)
    await a.look(id, 'Fim', 'blocked')
    await until(() => a.called(id).length === 1)
    assert.equal(a.begun('Depois'), 0)
  } finally { await a.close() }
})

test('a máquina cheia manda a frente sozinha para a que tem folga, e a resposta que se perde não a faz começar duas vezes', { skip }, async () => {
  const a = await world()
  try {
    const id = await a.start(await a.w.login())
    a.readings.casa = full
    await until(async () => (await a.casa.call('GET', 'inventory')).body.resources.full)
    let lost = 0
    a.cut(({ action }) => { if (action === 'place' && lost++ < 2) throw new Error('rede') })
    await a.use(id, 'split_work', { title: 'Loja', fronts: [{ name: 'api', title: 'API', prompt: 'api espera' }] })
    const front = await a.look(id, 'API', 'running')
    assert.deepEqual([front.machine!.id, a.begun('API'), lost > 2], ['outro', 1, true])
    a.go()
    await a.look(id, 'API', 'done')
  } finally { await a.close() }
})

test('a outra máquina que some aparece na hora, chama a conversa uma vez, e a frente segue quando ela volta', { skip }, async () => {
  const a = await world()
  try {
    const id = await a.start(await a.w.login())
    await a.use(id, 'split_work', { title: 'Loja', fronts: [{ name: 'api', title: 'API', prompt: 'api espera', machine: 'outro' }] })
    await a.look(id, 'API', 'running')
    let away = true
    a.cut(({ action }) => { if (away && action === 'look') throw new Error('rede') })
    await until(async () => /não responde/.test((await a.front(id, 'API')).why ?? ''))
    await until(() => a.called(id).length === 1)
    assert.match(a.called(id)[0]!, /não responde há/)
    away = false; a.go()
    await a.look(id, 'API', 'done')
    await until(() => a.called(id).length === 2)
  } finally { await a.close() }
})

test('a pessoa pausa e para pela tela a frente que está na outra máquina', { skip }, async () => {
  const a = await world()
  try {
    const owner = await a.w.login(), id = await a.start(owner), act = (body: Data) => a.w.call('POST', '/pc/casa/v1/team', { session: id, ...body }, owner)
    await a.use(id, 'split_work', { title: 'Loja', fronts: [{ name: 'api', title: 'API', prompt: 'api espera', machine: 'outro' }, { name: 'tela', title: 'Tela', prompt: 'tela espera', machine: 'outro' }] })
    const front = await a.look(id, 'API', 'running'), other = await a.look(id, 'Tela', 'running')
    assert.equal((await act({ action: 'pause', front: front.id })).status, 200)
    await a.look(id, 'API', 'paused')
    assert.equal((await a.outro.line(front.session!)).hold.why, 'person')
    assert.equal((await act({ action: 'continue', front: front.id })).status, 200)
    // The pretend agent ends by itself the turn that goes on from the middle.
    await a.look(id, 'API', 'done')
    assert.equal((await act({ action: 'stop', front: other.id })).status, 200)
    await a.look(id, 'Tela', 'stopped')
    assert.equal((await a.outro.line(other.session!)).situation, 'interrupted')
  } finally { await a.close() }
})

test('o login de quem pediu acaba: o que já começou segue e termina, e nada novo começa na outra máquina', { skip }, async () => {
  const a = await world()
  try {
    const owner = await a.w.login(), id = await a.start(owner)
    await a.use(id, 'split_work', { title: 'Loja', fronts: [{ name: 'api', title: 'API', prompt: 'api espera', machine: 'outro' }, { name: 'b', title: 'Banco', prompt: 'banco', machine: 'outro', wait_for: ['api'] }] })
    await a.look(id, 'API', 'running')
    assert.ok((await a.w.call('POST', '/v1/logout', {}, owner)).status < 300)
    a.go()
    await a.look(id, 'API', 'done')
    assert.match((await a.look(id, 'Banco', 'failed')).why!, /acesso de quem pediu este trabalho terminou/)
    // Who opens the conversation again and asks for it answers for it from there on.
    const again = await a.w.login(), banco = await a.front(id, 'Banco')
    assert.equal((await a.w.call('POST', '/pc/casa/v1/team', { session: id, action: 'retry', front: banco.id }, again)).status, 200)
    await a.look(id, 'Banco', 'done')
  } finally { await a.close() }
})
