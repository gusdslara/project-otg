import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { test } from 'node:test'
import type { Principal } from '../../shared/contract.ts'
import type { Data } from '../../src/common.ts'
import { hostApp, until } from '../host-app.ts'
import { person } from '../people.ts'

const as = (principal: Principal) => ({ principal, token: 'credencial-do-relay' })
const general = { kind: 'general', agent: 'antigravity' }

test('conversa geral nasce sem projeto, em uma pasta só de quem abriu, e continua depois de reiniciar', async () => {
  const a = hostApp()
  try {
    const { status, body } = await a.call('POST', 'start', { ...general, text: 'verificar se o Java está instalado' })
    assert.equal(status, 201)
    const { session } = body
    assert.deepEqual([session.kind, session.project], ['general', 'geral'])
    await a.line(session.id, 'done')
    const folder = String(a.store.get(session.id).cwd)
    assert.equal(statSync(folder).mode & 0o777, 0o700)
    assert.ok(!existsSync(join(folder, '.git')))
    for (const name of ['CLAUDE.md', 'AGENTS.md']) assert.match(readFileSync(join(folder, name), 'utf8'), /Confira como está antes de mudar/)
    a.restart()
    assert.equal((await a.call('POST', 'message', { session: session.id, text: 'e o Node?' })).status, 202)
    await until(() => a.prompts().includes('e o Node?'))
    await a.line(session.id, 'done')
    assert.equal(a.store.list().filter(row => row.kind === 'general').length, 1)
  } finally { a.close() }
})

test('o turno cortado de uma conversa geral continua sozinho, como o de uma sessão de projeto', async () => {
  const a = hostApp()
  try {
    const { session } = (await a.call('POST', 'start', { ...general, text: 'espera um pouco' })).body
    await until(() => a.prompts().length)
    await until(() => a.store.get(session.id).providerId)
    a.restart()
    await until(() => a.prompts().some(text => text.startsWith('O serviço do OTG caiu e reiniciou')))
    assert.ok(!a.store.messages(session.id).some(row => /não continuou sozinha/.test(String(row.text))))
  } finally { a.close() }
})

test('o projeto reservado só está no inventário quando existe conversa', async () => {
  const a = hostApp()
  try {
    const ids = async () => (await a.call('GET', 'inventory')).body.projects.map((item: Data) => item.id)
    assert.deepEqual(await ids(), ['otg'])
    const { session } = (await a.call('POST', 'start', { ...general, text: 'oi' })).body
    assert.deepEqual(await ids(), ['otg', 'geral'])
    await a.line(session.id, 'done')
  } finally { a.close() }
})

test('o console 0.3.1 usa a conversa geral como uma sessão comum, e começa outra pelo projeto que ele vê', async () => {
  const a = hostApp()
  try {
    const { session } = (await a.call('POST', 'start', { project: 'geral', agent: 'antigravity', text: 'primeira' })).body
    assert.equal(session.kind, 'general')
    await a.line(session.id, 'done')
    const { body } = await a.call('GET', 'inventory'), row = body.sessions.find((item: Data) => item.id === session.id)
    // O que a lista antiga lê de cada linha, sempre com um projeto que existe na resposta.
    for (const field of ['id', 'project', 'agent', 'title', 'status', 'state', 'situation', 'situationText', 'updated']) assert.ok(row[field] !== undefined && row[field] !== null, field)
    assert.ok(body.projects.some((item: Data) => item.id === row.project && item.name === 'Conversa geral' && Array.isArray(item.repos)))
    assert.equal((await a.call('GET', 'sessions/' + session.id)).status, 200)
    assert.equal((await a.call('GET', 'sessions/' + session.id, undefined, { query: { full: '1' } })).body.messages.length, 2)
    for (const action of ['rename', 'pin', 'archive']) assert.equal((await a.call('POST', 'session', { session: session.id, action, title: 'Outro nome' })).status, 200, action)
    assert.ok([200, 409].includes((await a.call('POST', 'git', { target: { session: session.id }, action: 'status' })).status))
    assert.equal((await a.call('POST', 'files', { target: { session: session.id }, action: 'list', path: '.' })).status, 200)
  } finally { a.close() }
})

test('começar uma conversa geral pede a permissão dela, e o tipo é conferido', async () => {
  const a = hostApp()
  try {
    const dev = person('dev', { projects: '*' }), body = { ...general, text: 'oi' }
    const denied = await a.call('POST', 'start', body, as(dev))
    assert.deepEqual([denied.status, denied.body.capability], [403, 'sessions.general'])
    assert.equal((await a.call('POST', 'start', { project: 'geral', agent: 'antigravity', text: 'oi' }, as(dev))).status, 403)
    assert.equal((await a.call('POST', 'start', body, as({ ...dev, can: [...dev.can, 'sessions.general'] }))).status, 201)
    assert.equal((await a.call('POST', 'start', { kind: 'secreta', project: 'otg', agent: 'antigravity', text: 'oi' })).status, 400)
    await until(async () => a.store.list().every(row => row.status !== 'em execução'))
  } finally { a.close() }
})

test('lista, busca, detalhe, evento, anexo e pedido de permissão são só de quem abriu; sem conta, tudo aparece', async () => {
  const a = hostApp()
  try {
    const ana = as(person('admin', { id: 'ana' })), bia = as(person('admin', { id: 'bia' })), caio = as(person('dev', { id: 'caio', projects: '*' }))
    const others: Data[] = [bia, caio], owner: Data[] = [ana, {}], after = String(a.host.hub.seq)
    const { session } = (await a.call('POST', 'start', { ...general, text: 'permissão para a palavra rara' }, ana)).body
    const asked = await until(async () => (await a.call('GET', 'inventory', undefined, ana)).body.pending.find((item: Data) => item.session === session.id)) as Data
    const at = String(a.store.get(session.id).cwd)
    for (const [people, sees] of [[others, false], [owner, true]] as [Data[], boolean][]) for (const who of people) {
      const inventory = (await a.call('GET', 'inventory', undefined, who)).body
      assert.equal(inventory.sessions.some((item: Data) => item.id === session.id), sees)
      assert.equal(inventory.pending.some((item: Data) => item.id === asked.id), sees)
      assert.equal(inventory.projects.some((item: Data) => item.id === 'geral'), sees)
      assert.equal((await a.call('GET', 'search', undefined, { ...who, query: { q: 'palavra rara' } })).body.items.length, sees ? 1 : 0)
      assert.equal((await a.call('GET', 'sessions/' + session.id, undefined, who)).status, sees ? 200 : 404)
      const stop = new AbortController(), heard: string[] = []
      const { stream } = await a.call('GET', 'events', undefined, { ...who, query: { after, epoch: a.host.hub.epoch, v: '3' } })
      const ended = stream!(chunk => { heard.push(chunk); return true }, stop.signal)
      stop.abort(); await ended
      assert.equal(heard.join('').includes(session.id), sees, 'evento')
      assert.equal(heard.join('').includes(asked.id), sees, 'pedido')
    }
    for (const who of others) {
      const refused = await a.call('POST', 'decision', { pending: asked.id, option: 'allow_once' }, who)
      assert.equal(refused.status, 409)
      for (const [route, body] of [['message', { session: session.id, text: 'oi' }], ['interrupt', { session: session.id }], ['session', { session: session.id, action: 'rename', title: 'x' }], ['files', { target: { session: session.id }, action: 'list', path: '.' }]] as [string, Data][])
        assert.equal((await a.call('POST', route, body, who)).status, 404, route)
    }
    assert.equal((await a.call('POST', 'decision', { pending: asked.id, option: 'allow_once' }, ana)).status, 200)
    await until(() => a.store.get(session.id).status === 'pronta')
    // Cada pessoa tem a sua pasta: o que o agente guarda por pasta também não se mistura.
    const other = (await a.call('POST', 'start', { ...general, text: 'oi' }, bia)).body.session
    assert.notEqual(a.store.get(other.id).cwd, at)
    assert.equal(dirname(String(a.store.get(other.id).cwd)), dirname(at))
    await until(() => a.store.get(other.id).status === 'pronta')
  } finally { a.close() }
})

test('conversa aberta no terminal dentro da pasta geral não aparece como sendo do projeto que a contém', async () => {
  // O projeto é a pasta pessoal inteira, que contém o banco e a pasta geral.
  const a = hostApp({ config: { autoProjects: false }, before: () => {} })
  try {
    a.host.context.addProject({ path: a.path, name: 'Tudo' })
    const { session } = (await a.call('POST', 'start', { ...general, text: 'oi' })).body
    await a.line(session.id, 'done')
    const cwd = a.store.get(session.id).cwd
    a.claude([{ sessionId: randomUUID(), cwd, name: 'segredo da pasta geral', status: 'busy' }, { sessionId: randomUUID(), cwd: a.project, name: 'trabalho do projeto', status: 'busy' }])
    const rows = await until(async () => { const { sessions } = (await a.call('GET', 'inventory')).body; return sessions.some((item: Data) => item.title === 'trabalho do projeto') && sessions })
    assert.ok(!rows.some((item: Data) => item.title.includes('segredo')))
  } finally { a.close() }
})

test('as conversas gerais de outra pessoa não escondem da busca o que a pessoa pode ver', async () => {
  const a = hostApp()
  try {
    const ana = as(person('admin', { id: 'ana' })), caio = as(person('dev', { id: 'caio', projects: ['otg'] }))
    a.store.create('otg', 'antigravity', 'docker do projeto', null, null, { owner: 'ana' })
    // Todas mais novas que a do projeto, e mais do que cabe na primeira leitura.
    a.store.db.prepare('UPDATE sessions SET updated = 1').run()
    for (let i = 0; i < 1000; i++) a.store.create('geral', 'antigravity', 'docker ' + i, null, null, { owner: 'bia', kind: 'general' })
    const find = async (who: ReturnType<typeof as>) => (await a.call('GET', 'search', undefined, { ...who, query: { q: 'docker' } })).body.items.map((item: Data) => item.title)
    assert.deepEqual(await find(ana), ['docker do projeto'])
    assert.deepEqual(await find(caio), ['docker do projeto'])
    assert.equal((await find(as(person('admin', { id: 'bia' })))).length, 50)
  } finally { a.close() }
})

test('um projeto que contém a pasta geral não abre os arquivos que a IA deixou nela', async () => {
  const a = hostApp({ config: { autoProjects: false } })
  try {
    const bia = as(person('admin', { id: 'bia' })), { id } = a.host.context.addProject({ path: a.path, name: 'Tudo' })
    // Antes da primeira conversa geral a pasta ainda não existe: o que se soube dela então não vale depois.
    await a.call('GET', 'inventory')
    const { session } = (await a.call('POST', 'start', { ...general, text: 'oi' }, bia)).body
    await until(() => a.store.get(session.id).status === 'pronta')
    const folder = String(a.store.get(session.id).cwd), inner = relative(a.path, folder)
    writeFileSync(join(folder, 'relatorio.txt'), 'texto da bia'); writeFileSync(join(a.path, 'leia.txt'), 'do projeto')
    const files = (who: object, action: string, path: string, more: Data = {}) => a.call('POST', 'files', { target: { project: id }, action, path, ...more }, who)
    for (const who of [as(person('admin', { id: 'ana' })), as(person('dev', { id: 'caio', projects: [id] }))]) {
      for (const [action, path] of [['list', dirname(inner)], ['list', inner], ['read', inner + '/relatorio.txt'], ['read', 'x/../' + inner + '/relatorio.txt']]) {
        const { status, body } = await files(who, action, path)
        assert.equal(status, 403, action + ' ' + path)
        assert.doesNotMatch(JSON.stringify(body), /relatorio|texto da bia/)
      }
      assert.equal((await files(who, 'write', inner + '/novo.txt', { content: 'x', hash: null })).status, 403)
      assert.ok(!existsSync(join(folder, 'novo.txt')))
      assert.equal((await files(who, 'read', 'leia.txt')).body.text, 'do projeto')
    }
    // Pela própria conversa, e na máquina sem contas, continua aberto.
    assert.equal((await a.call('POST', 'files', { target: { session: session.id }, action: 'read', path: 'relatorio.txt' }, bia)).body.text, 'texto da bia')
    assert.equal((await files({}, 'read', inner + '/relatorio.txt')).status, 200)

    // Um repositório em volta também não lista nem guarda em commit o que está ali.
    execFileSync('git', ['init', '-q', a.path])
    const git = async (body: Data) => (await a.call('POST', 'git', { target: { project: id }, ...body }, as(person('admin', { id: 'ana' })))).body
    assert.ok((await git({ action: 'status' })).files.some((item: Data) => item.path === 'leia.txt'))
    assert.ok(!(await git({ action: 'status' })).files.some((item: Data) => item.path.startsWith(dirname(inner) + '/')))
    assert.deepEqual((await git({ action: 'diff', path: inner + '/relatorio.txt' })).files, [])
  } finally { a.close() }
})
