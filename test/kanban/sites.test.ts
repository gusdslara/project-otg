import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { kanbanStream } from '../../src/kanban-routes.ts'
import { internet } from '../projects/outside.ts'
import { answering } from '../../src/projects/answers.ts'
import { errors, kanban, skip, startPostgres, stopCluster, until } from './support.ts'

await startPostgres()
after(async () => { await stopCluster(); assert.deepEqual(errors, []) })

test('o painel confere o endereço de produção de cada projeto, sem publicação nenhuma, e conta quando muda', { skip }, async t => {
  const net = await internet(t, { 'loja.exemplo.com': 401 }), w = await kanban({ watchSites: true }), project = await w.project({ url: 'https://loja.exemplo.com/' })
  await w.project({}, '/repos/sem-endereco', 'casa', 'dono/outro')
  const read = async (): Promise<Data> => (await w.client('GET', '/board')).body.projects.find((item: Data) => item.id === project.id)
  await w.service.watchSites(); await w.service.watchSites()
  const { check, url } = await read()
  assert.deepEqual([url, check.ok, check.status], ['https://loja.exemplo.com/', true, 401])
  assert.equal((await w.client('GET', '/projects')).body.projects.filter((item: Data) => item.check).length, 1)

  // Who is watching hears of it, with no number: it is not in the feed that is read again later.
  const heard: string[] = [], stop = new AbortController()
  const stream = kanbanStream(w.service, {}, () => true).stream!(text => { heard.push(text); return true }, stop.signal)
  await until(() => heard.length)
  net.sites['loja.exemplo.com'] = 503
  answering.okMs = 0
  await w.service.watchSites()
  const frame = await until(() => heard.find(text => text.includes('"check"')))
  assert.ok(!frame.startsWith('id:'))
  const said = JSON.parse(frame.slice(6))
  assert.deepEqual([said.type, said.project.id, said.project.host, said.project.check.ok, said.project.check.why.text], ['project', project.id, 'casa', false, 'O servidor respondeu com o erro {{status}}.'])
  stop.abort(); await stream
  assert.equal((await read()).check.ok, false)
})

test('desligada, a conferência do painel não sai à rede', { skip }, async t => {
  const net = await internet(t, { 'loja.exemplo.com': 200 }), w = await kanban()
  await w.project({ url: 'https://loja.exemplo.com/' })
  await w.service.watchSites()
  assert.equal((await w.client('GET', '/board')).body.projects[0].check, undefined)
  assert.deepEqual(net.asked, [])
})
