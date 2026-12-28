import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import type { DevServers } from '../../src/engine/ports.ts'
import { scene, soma } from '../kanban/scene.ts'
import { skip, startPostgres, stopCluster } from '../kanban/support.ts'
import { devWorld } from './world.ts'

await startPostgres()
after(stopCluster)

/** What the agent of a card calls, by the server the engine opened for it. */
const call = async (s: Awaited<ReturnType<typeof scene>>, engine: ReturnType<typeof s.start>, name: string, input: Data) => {
  const { mcp } = [...s.agents.list.values()][0]!.input
  const { body } = await engine.mcp.handle({ method: 'POST', authorization: 'Bearer ' + mcp!.token, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } } })
  return body!.result.content[0].text as string
}

test('o servidor do card é o da pasta dele, e vai embora quando o card termina', { skip }, async () => {
  const asked: Data[] = [], released: string[] = [], said: string[] = []
  const dev: DevServers = { async act(input) { asked.push(input); return 'web: ligado em https://loja-card.dev.exemplo.com' }, zone: () => undefined, async named() { throw new Error('sem endereço não há o que nomear') }, async release(card) { released.push(card) } }
  const s = await scene(async message => {
    if (message.role === 'coder') for (const [name, input] of [['dev_server', { action: 'up', cwd: '/etc', card: 'outro', project: '/srv/outro' }], ['card_request_address', { label: 'previa', reason: 'Ver no celular' }]] as const) said.push(await call(s, engine, name, input))
    return soma(message)
  }, {}, { dev }), engine = s.start()
  try {
    const { id } = await s.create(s.project.id), card = await s.drive(engine, id, s.settled)
    assert.equal(card.column, 'delivered', JSON.stringify([card.stage, card.flagReason]))
    // The place is of the engine: what the agent says of card, folder or project is not read.
    assert.deepEqual(asked, [{ card: id, project: s.repo.checkout, cwd: card.worktree, action: 'up' }])
    assert.match(said[0]!, /ligado em/)
    assert.match(said[1]!, /ainda não tem endereço de dev/)
    assert.deepEqual(released, [id])
  } finally { await s.close() }
})

test('o servidor do card toma o nome do endereço, e nunca o de outro', async t => {
  const world = devWorld(t, { names: ['Loja', 'Blog'] }), folder = join(world.root, 'card'), place = { card: 'c-1', project: 'loja', cwd: folder }
  await world.make()
  mkdirSync(folder)
  for (const name of ['nome', 'server.mjs']) writeFileSync(join(folder, name), readFileSync(join(world.folder(), name)))
  assert.match((await world.control.named({ ...place, url: 'https://loja-x.dev.exemplo.com' }))!, /ainda não atende por este nome/)
  world.servers.setZone({ name: 'dev.exemplo.com', gate: 18_460, ready: true })
  assert.equal(world.control.ready(), undefined, 'o porteiro ainda não abriu')
  for (const url of ['https://loja-x.exemplo.com', 'https://a.b.dev.exemplo.com', 'https://dev.exemplo.com', 'https://xdev.exemplo.com']) assert.match((await world.control.named({ ...place, url }))!, /ainda não atende/, url)
  assert.match((await world.control.named({ ...place, url: 'https://loja.dev.exemplo.com' }))!, /servidor principal do projeto/)
  assert.equal(await world.control.named({ ...place, url: 'https://loja-previa.dev.exemplo.com' }), undefined)
  const mine = () => world.servers.rows().find(row => row.card === 'c-1')!
  assert.deepEqual([mine().slug, mine().wanted, world.servers.phase(mine().id)], ['loja-previa', false, undefined])
  await world.control.forCard({ ...place, action: 'up' })
  await world.reach(mine().id, 'running')
  const env = () => JSON.parse(readFileSync(join(folder, 'ambiente.json'), 'utf8')) as Record<string, string>, first = env().OTG_DEV_URL
  assert.equal(await world.control.named({ ...place, url: 'https://loja-previa.dev.exemplo.com' }), undefined)
  // Another name opens it again, because it was told the one before.
  assert.equal(await world.control.named({ ...place, url: 'https://loja-outra.dev.exemplo.com' }), undefined)
  await world.reach(mine().id, 'running')
  assert.deepEqual([first, env().OTG_DEV_URL, env().__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS], ['https://loja-previa.dev.exemplo.com', 'https://loja-outra.dev.exemplo.com', 'loja-outra.dev.exemplo.com'])
  assert.match((await world.control.named({ card: 'c-2', project: 'blog', cwd: folder, url: 'https://loja-outra.dev.exemplo.com' }))!, /de outro servidor desta máquina/)
  await world.control.release('c-1')
  assert.deepEqual(world.servers.rows().map(({ slug }) => slug), ['loja'])
})
