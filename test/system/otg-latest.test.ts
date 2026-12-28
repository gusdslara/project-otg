import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { isNewer } from '../../shared/version.ts'
import { places } from '../../src/system/places.ts'
import { web } from '../../src/tools/latest.ts'
import { REPO } from '../install/world.ts'
import { world } from './world.ts'

const FROM = /^REPO=(.+)$/m.exec(readFileSync(join(REPO, 'scripts/instalar.sh'), 'utf8'))![1]!
const release = (version: string, names = ['project-otg-' + version + '.tar.gz', 'SHA256SUMS', 'instalar.sh']) => ({ tag_name: 'v' + version, assets: names.map(name => ({ name })) })

test('a versão compara por número, e a de teste vem antes da final', () => {
  const pairs: [string | undefined, string | undefined, boolean][] = [
    ['1.10.0', '1.9.0', true], ['1.9.0', '1.10.0', false], ['1.0.0', '1.0.0', false], ['v1.0.1', '1.0.0', true], ['0.3.1', '1.0.0', false],
    ['1.0.0', '1.0.0-rc.1', true], ['1.0.0-rc.1', '1.0.0', false], ['1.0.0-rc.10', '1.0.0-rc.9', true], [undefined, '1.0.0', false], ['main', '1.0.0', false], ['1.0.0', undefined, false],
  ]
  for (const [a, b, wanted] of pairs) assert.equal(isNewer(a, b), wanted, a + ' > ' + b)
})

test('com "versions": false no host.json, a máquina não pergunta por versão nova a ninguém', async t => {
  const asked: string[] = [], real = web.fetch
  web.fetch = async url => { asked.push(url); throw new Error('sem internet') }
  t.after(() => { web.fetch = real })
  const a = world(t, { config: { versions: false } })
  await a.app.host.newest.look()
  assert.equal((await a.app.call('GET', 'tools', {}, a.as())).status, 200)
  assert.deepEqual([asked, a.app.host.newest.version()], [[], undefined])
})

test('a máquina pergunta uma vez por dia pela versão publicada, só anuncia a que tem o pacote, e o plano aceita a que ela anunciou', async t => {
  const a = world(t), asked: string[] = [], real = web.fetch
  let answer: () => Response = () => { throw new Error('sem internet') }
  web.fetch = async url => { asked.push(url); return answer() }
  t.after(() => { web.fetch = real })
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const otg = () => a.app.host.pollInfo().info!.otg, look = () => a.app.host.newest.look(), later = (hours: number) => t.mock.timers.setTime(Date.now() + hours * 3_600_000)

  assert.deepEqual([asked, otg().latest], [[], undefined], 'subir a máquina não sai para a internet')
  await look(); await look()
  assert.deepEqual([asked, otg().latest], [['https://api.github.com/repos/' + FROM + '/releases/latest'], undefined], 'sem internet tenta de novo só em uma hora')
  // A release made only of apps has nothing this machine can install.
  later(1); answer = () => Response.json(release('8.0.0', ['otg-phone.apk']))
  await look()
  assert.deepEqual([asked.length, otg().latest], [2, undefined])
  await look(); later(23); await look()
  assert.equal(asked.length, 2, 'uma vez por dia')
  later(1); answer = () => Response.json(release('9.1.0'))
  await look()
  assert.deepEqual([asked.length, otg().latest], [3, '9.1.0'])
  assert.equal((await a.app.call('GET', 'machine', {}, a.as())).body.machine.otg.latest, '9.1.0')
  a.restart()
  await look()
  assert.deepEqual([asked.length, otg().latest], [3, '9.1.0'], 'o que ela sabe sobrevive ao reinício')

  a.put('atualizar.sh', '#!/bin/bash\n# aceita --version\n')
  places.updater = join(a.root, 'atualizar.sh')
  assert.deepEqual((await a.plan('otg.update', { version: otg().latest! })).title, { text: 'Atualizar o OTG para {{version}}', params: { version: '9.1.0' } })
  // Taken down by who published it: it is no longer offered.
  later(24); answer = () => new Response('{}', { status: 404 })
  await look()
  assert.equal(otg().latest, undefined)
})
