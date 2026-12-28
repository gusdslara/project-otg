import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { Engine } from '../../src/engine/index.ts'
import { scene, soma } from './scene.ts'
import { errors, sh, skip, startPostgres, stopCluster, until } from './support.ts'

await startPostgres()
after(async () => { await stopCluster(); assert.deepEqual(errors, []) })

test('queda antes ou depois de cada efeito: a retomada entrega sem duplicar nada', { skip }, async t => {
  // Every operation that changes something outside the engine is a place where the machine may lose power.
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
