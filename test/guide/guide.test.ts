import assert from 'node:assert/strict'
import { after, describe, test } from 'node:test'
import pg from 'pg'
import { guideChange } from '../../src/guide/index.ts'
import { createGuideStore } from '../../src/guide/store.ts'
import { addUser, world } from '../access/world.ts'
import { database, skip, startPostgres, stopCluster } from '../kanban/support.ts'

await startPostgres()
after(stopCluster)
/** pool.end() does not wait for its connections to leave, and the server of the test, which stops next, ends the ones still there with an error. */
async function leave(pool: pg.Pool) {
  let left = pool.totalCount
  const gone = new Promise<void>(done => { if (!left) done(); pool.on('remove', () => { if (!--left) done() }) })
  await pool.end(); await gone
}

test('o que chega do navegador é conferido antes de virar progresso', () => {
  assert.deepEqual(guideChange({ tutorial: { see: ['painel.avisos', 'painel.avisos'], last: 'painel.avisos' } }), { tutorial: { see: ['painel.avisos'], last: 'painel.avisos' } })
  assert.deepEqual(guideChange({ firstUse: { state: 'done', skipped: [] } }), { firstUse: { state: 'done', skipped: [] } })
  for (const wrong of [{ outra: 1 }, { firstUse: { state: 'meio' } }, { firstUse: { step: '<b>' } }, { tutorial: { see: 'x' } }, { tutorial: { see: ['A B'] } }, { tutorial: { offered: false } }, { tutorial: { seen: [] } }, { tutorial: { see: Array.from({ length: 301 }, (_, at) => 'p' + at) } }]) assert.throws(() => guideChange(wrong), JSON.stringify(wrong))
})

describe('no banco', { skip }, () => {
  test('quem já usava o OTG não é mandado para o começo; conta nova começa pelo guia', async () => {
    const url = await database(), pool = new pg.Pool({ connectionString: url, max: 3 }), w = await world({ databaseUrl: url })
    try {
      // The migration of the guide runs over an installation that already has people.
      const old = await addUser(w.directory!, 'admin', { name: 'Ana' }), store = createGuideStore(pool)
      await store.open()
      const young = await addUser(w.directory!, 'dev', { name: 'Bia' })
      assert.equal((await store.of(old)).firstUse.state, 'done')
      assert.equal((await store.of(young)).firstUse.state, 'pending')
    } finally { await w.close(); await leave(pool) }
  })

  test('cada pessoa tem o próprio progresso, e duas abas ao mesmo tempo não perdem o da outra', async () => {
    const pool = new pg.Pool({ connectionString: await database(), max: 6 }), store = createGuideStore(pool), other = createGuideStore(pool, '00000000-0000-4000-8000-000000000002')
    try {
      await store.open(); await other.open()
      await Promise.all(Array.from({ length: 12 }, (_, at) => store.change('ana', { tutorial: { see: ['passo.' + at] } })))
      const mine = await store.change('ana', { firstUse: { step: 'ai', skipped: ['where'] }, tutorial: { last: 'passo.3', offered: true } })
      assert.equal(mine.tutorial.seen.length, 12)
      assert.deepEqual([mine.firstUse, mine.tutorial.last, mine.tutorial.offered], [{ state: 'pending', step: 'ai', skipped: ['where'] }, 'passo.3', true])
      assert.deepEqual((await store.of('bia')).tutorial.seen, [])
      assert.deepEqual((await other.of('ana')).tutorial.seen, [], 'outra organização não lê esta linha')

      const done = await store.change('ana', { tutorial: { unsee: ['passo.1'], finished: true } })
      assert.equal(done.tutorial.seen.includes('passo.1'), false)
      assert.ok(done.tutorial.finishedAt)
      const again = await store.change('ana', { tutorial: { restart: true } })
      assert.deepEqual([again.tutorial.seen, again.tutorial.last, again.tutorial.finishedAt, again.tutorial.offered, again.firstUse.step], [[], null, null, true, 'ai'])
    } finally { await leave(pool) }
  })
})
