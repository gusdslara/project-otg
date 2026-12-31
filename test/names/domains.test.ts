import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { conversationTools } from '../../src/card-drafts.ts'
import type { Data } from '../../src/common.ts'
import { domainsFor, type DomainsCall, type WaitingWords } from '../../src/domain-tools.ts'
import { createCardMcp } from '../../src/engine/mcp.ts'
import { TALK_LIMIT, type DomainsChange } from '../../src/names/talk.ts'
import { addUser } from '../access/world.ts'
import { hostApp } from '../host-app.ts'
import { skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { person } from '../people.ts'
import { IP, namesWorld, ZONE } from './world.ts'

await startPostgres()
after(stopCluster)
type World = Awaited<ReturnType<typeof namesWorld>>
const owner = (a: World) => a.directory!.owner()!.id
const ask = (a: World, body: Data, pc = 'casa') => a.machine('domains', { user: owner(a), ...body }, pc)
/** Asks, and says yes to what it shows. */
async function agreed(a: World, body: Data) { const shown = await ask(a, body); assert.equal(shown.body.state, 'confirm', JSON.stringify(shown.body)); return ask(a, { ...body, confirmed: shown.body.changes }) }

test('uma conversa em qualquer máquina vê os domínios e aponta um nome livre; o IP que só a máquina disse espera a palavra da pessoa uma vez', { skip }, async () => {
  const a = await namesWorld()
  try {
    const { body } = await ask(a, { action: 'list' })
    assert.deepEqual([body.domains, body.machines.find((item: Data) => item.here)], [[{ name: ZONE, status: 'active' }], { name: 'vps-dev', address: IP, here: true }])
    const first = await ask(a, { action: 'point', name: 'https://Painel.' + ZONE + '/' })
    assert.deepEqual([first.status, first.body.state, first.body.changes, a.writes().length], [200, 'confirm', [{ do: 'create', name: 'painel.' + ZONE, type: 'A', value: IP }], 0])
    assert.match(first.body.why[0], /vps-dev/)
    assert.equal((await agreed(a, { action: 'point', name: 'painel.' + ZONE })).body.state, 'done')
    assert.deepEqual(a.values('painel'), [IP])
    // From here on the machine is known, also for the other one, and nobody has to look.
    assert.equal((await ask(a, { action: 'point', name: 'api.' + ZONE })).body.state, 'done')
    assert.equal((await ask(a, { action: 'point', name: 'loja.' + ZONE, machine: 'VPS-DEV' })).body.state, 'done')
    assert.deepEqual([a.values('api'), a.values('loja')], [[IP], [IP]])
    const before = a.writes().length
    assert.equal((await ask(a, { action: 'point', name: 'api.' + ZONE })).body.state, 'ready')
    assert.equal(a.writes().length, before, 'repetir não escreve')
    const { records } = await a.report(ZONE), note = records.find(row => row.name === 'api')!
    assert.deepEqual([note.owned, note.machine, note.by], [true, 'casa', 'IA'])
    const { body: rows } = await ask(a, { action: 'list', domain: ZONE })
    assert.equal(rows.records.find((row: Data) => row.name === 'api.' + ZONE).otg, true)
    for (const [bad, status] of [[{ name: 'x.outro.com' }, 404], [{ name: 'a_b.' + ZONE }, 400], [{ name: 'x.' + ZONE, machine: 'nada' }, 404], [{ name: 'x.' + ZONE, value: 'não é' }, 400]] as const) assert.equal((await ask(a, { action: 'point', ...bad })).status, status, JSON.stringify(bad))
  } finally { await a.close() }
})

test('o que já está no ar só muda com o que a pessoa leu, e o e-mail do domínio fica como está', { skip }, async () => {
  const a = await namesWorld()
  try {
    await agreed(a, { action: 'point', name: 'painel.' + ZONE })
    const zone = a.zone()
    for (const name of ['@', 'www', 'velho']) for (let i = zone.length; i--;) if (zone[i]!.name === name) zone.splice(i, 1)
    a.put({ name: '@', type: 'A', values: ['198.51.100.7', '198.51.100.8'] }); a.put({ name: '@', type: 'MX', values: ['10 mx.exemplo.net.'] }); a.put({ name: '@', type: 'TXT', values: ['"v=spf1 -all"'] }); a.put({ name: 'www', type: 'CNAME', values: ['estacionado.exemplo.net.'] })
    const writes = a.writes().length, shown = await ask(a, { action: 'point', name: ZONE })
    assert.deepEqual([shown.body.state, shown.body.changes.map((item: DomainsChange) => [item.do, item.value]), a.writes().length], ['confirm', [['remove', '198.51.100.7'], ['remove', '198.51.100.8'], ['create', IP]], writes])
    // Something else came up between the question and the yes.
    a.zone().find(row => row.name === '@' && row.type === 'A')!.records[0].content = '198.51.100.9'
    const again = await ask(a, { action: 'point', name: ZONE, confirmed: shown.body.changes })
    assert.deepEqual([again.body.state, a.writes().length], ['confirm', writes])
    assert.match(again.body.why[0], /mudou/)
    assert.equal((await ask(a, { action: 'point', name: ZONE, confirmed: again.body.changes })).body.state, 'done')
    assert.deepEqual([a.values('@'), a.values('@', 'MX'), a.values('@', 'TXT')], [[IP], ['10 mx.exemplo.net.'], ['"v=spf1 -all"']])
    assert.equal((await agreed(a, { action: 'point', name: 'www.' + ZONE })).body.state, 'done')
    assert.deepEqual([a.values('www', 'CNAME'), a.values('www')], [[], [IP]])
    assert.equal((await agreed(a, { action: 'point', name: 'www.' + ZONE, value: 'site.exemplo.com' })).body.state, 'done')
    assert.deepEqual([a.values('www', 'CNAME'), a.values('www')], [['site.exemplo.com'], []])
    assert.equal((await ask(a, { action: 'point', name: ZONE, value: 'site.exemplo.com' })).status, 409, 'o domínio com e-mail não vira CNAME')
  } finally { await a.close() }
})

test('recusado no meio da troca, o endereço de antes volta', { skip }, async () => {
  const a = await namesWorld()
  try {
    await agreed(a, { action: 'point', name: 'painel.' + ZONE })
    a.put({ name: 'blog', type: 'CNAME', values: ['antigo.exemplo.net.'] })
    const shown = await ask(a, { action: 'point', name: 'blog.' + ZONE }), zone = a.zone(), push = zone.push.bind(zone)
    let refused = 0
    zone.push = (...rows) => { if (rows[0]!.type === 'A' && !refused++) throw new Error('fora do ar'); return push(...rows) }
    const failed = await ask(a, { action: 'point', name: 'blog.' + ZONE, confirmed: shown.body.changes })
    zone.push = push
    assert.ok(failed.status >= 400 && refused, JSON.stringify(failed))
    assert.deepEqual(a.values('blog', 'CNAME'), ['antigo.exemplo.net.'])
    assert.ok(!(await a.report(ZONE)).records.some(row => row.name === 'blog' && row.owned))
  } finally { await a.close() }
})

test('apagar: só o que o OTG criou, e só com a palavra da pessoa', { skip }, async () => {
  const a = await namesWorld()
  try {
    await agreed(a, { action: 'point', name: 'painel.' + ZONE })
    a.put({ name: 'alheio', type: 'A', values: ['198.51.100.7'] })
    assert.equal((await ask(a, { action: 'remove', name: 'alheio.' + ZONE })).status, 409)
    const shown = await ask(a, { action: 'remove', name: 'painel.' + ZONE })
    assert.deepEqual([shown.body.state, a.values('painel')], ['confirm', [IP]])
    assert.equal((await ask(a, { action: 'remove', name: 'painel.' + ZONE, confirmed: shown.body.changes })).body.state, 'done')
    assert.deepEqual([a.values('painel'), a.values('alheio')], [[], ['198.51.100.7']])
    assert.equal((await ask(a, { action: 'remove', name: 'painel.' + ZONE })).body.state, 'ready')
  } finally { await a.close() }
})

test('o painel confere quem pediu: só administrador, e nomes principais, destinos de fora e o excesso do dia esperam a pessoa', { skip }, async () => {
  const a = await namesWorld(), limit = TALK_LIMIT.day
  try {
    await addUser(a.directory!, 'dev', { name: 'bia', grants: [{ extras: ['settings.manage'] }] })
    const bia = a.directory!.users().find(user => user.name === 'bia')!.id
    for (const user of [bia, 'local', 'ninguem']) assert.equal((await ask(a, { user, action: 'list' })).status, 403, user)
    await agreed(a, { action: 'point', name: 'painel.' + ZONE })
    const before = a.writes().length
    for (const body of [{ name: 'mail.' + ZONE }, { name: '*.painel.' + ZONE }, { name: 'fora.' + ZONE, value: '198.51.100.7' }]) assert.equal((await ask(a, { action: 'point', ...body })).body.state, 'confirm', JSON.stringify(body))
    TALK_LIMIT.day = 1
    assert.equal((await ask(a, { action: 'point', name: 'mais.' + ZONE })).body.state, 'confirm')
    assert.equal(a.writes().length, before)
  } finally { TALK_LIMIT.day = limit; await a.close() }
})

test('sem conta conectada, a conversa diz onde conectar', { skip }, async () => {
  const a = await namesWorld({ key: 'none' })
  try { const { status, body } = await ask(a, { action: 'list' }); assert.equal(status, 409); assert.match(body.error, /Ajustes, Provedor/) } finally { await a.close() }
})

test('a IA não confirma sozinha: só depois que uma pessoa escreve de novo, e só a mesma chamada', async () => {
  const sent: Data[] = [], changes = [{ do: 'remove', name: 'app.exemplo.com', type: 'A', value: '198.51.100.7' }], waiting: WaitingWords = new Map()
  const call: DomainsCall = async body => { sent.push(body); return { status: 200, body: body.confirmed ? { state: 'done', name: body.name, changes } : { state: 'confirm', name: body.name, changes, why: ['Já está no ar.'] } } }
  let spoke = performance.now()
  const tools = domainsFor({ call, who: person('admin'), session: 's', waiting, spoke: () => spoke }), point = (name: string) => tools.domain_point({ name })
  assert.match(await point('app.exemplo.com'), /FALTA A PALAVRA DA PESSOA[^]*198\.51\.100\.7/)
  await point('app.exemplo.com')
  assert.ok(sent.every(body => !body.confirmed), 'repetir no mesmo turno não vale como sim')
  spoke = performance.now() + 1
  await point('outro.exemplo.com')
  assert.equal(sent.at(-1)!.confirmed, undefined, 'o sim não serve para outro nome')
  spoke = performance.now() + 1
  assert.match(await point('outro.exemplo.com'), /^Feito/)
  assert.deepEqual(sent.at(-1)!.confirmed, changes)
  await point('outro.exemplo.com')
  assert.equal(sent.at(-1)!.confirmed, undefined, 'cada sim vale uma vez')
  await assert.rejects(domainsFor({ call, who: { ...person('admin'), paired: true }, session: 's', waiting, spoke: () => spoke }).domains_list({}), /entrou por código/)
  await assert.rejects(domainsFor({ call: async () => ({ status: 404, body: { error: 'Operação inexistente.' } }), who: person('admin'), session: 's', waiting, spoke: () => spoke }).domains_list({}), /Atualize o painel/)
})

test('as ferramentas de domínio chegam à IA de toda conversa de um administrador, e o sim é a mensagem seguinte dele', async () => {
  const mcp = createCardMcp('segredo'), tokens: string[] = [], sent: Data[] = [], app = hostApp()
  try {
    app.host.automation.onCards(async () => [], (session, access) => { const made = conversationTools(mcp, 'http://127.0.0.1:1/mcp')(session, access); tokens.push(made.mcp.token); return made })
    app.host.automation.onDomains(async body => { sent.push(body); return { status: 200, body: { state: body.confirmed ? 'done' : 'confirm', name: body.name, changes: [{ do: 'create', name: body.name, type: 'A', value: IP }] } } })
    const rpc = async (token: string, method: string, params: Data = {}) => (await mcp.handle({ method: 'POST', authorization: 'Bearer ' + token, body: { jsonrpc: '2.0', id: 1, method, params } })).body!.result
    const names = async (token: string) => (await rpc(token, 'tools/list')).tools.map((tool: Data) => tool.name).filter((name: string) => name.startsWith('domain')), point = async () => (await rpc(tokens[0]!, 'tools/call', { name: 'domain_point', arguments: { name: 'app.' + ZONE } })).content[0].text
    const boss = { principal: person('admin') }, session = (await app.call('POST', 'start', { project: 'otg', agent: 'antigravity', text: 'publique o app, espera' }, boss)).body.session
    await until(() => tokens[0])
    assert.deepEqual(await names(tokens[0]!), ['domains_list', 'domain_point', 'domain_remove'])
    assert.match(await point(), /^FALTA A PALAVRA/)
    assert.match(await point(), /^FALTA A PALAVRA/)
    assert.equal((await app.call('POST', 'message', { session: session.id, text: 'pode apontar' }, boss)).status < 300, true)
    assert.match(await point(), /^Feito/)
    assert.deepEqual([sent.length, sent.at(-1)!.user, sent.at(-1)!.confirmed.length], [3, boss.principal.id, 1])
    await app.call('POST', 'start', { project: 'otg', agent: 'antigravity', text: 'outra, espera' }, { principal: person('dev', { projects: ['otg'] }) })
    await until(() => tokens[1])
    assert.deepEqual(await names(tokens[1]!), [], 'quem não administra não tem as ferramentas')
  } finally { app.close() }
})
