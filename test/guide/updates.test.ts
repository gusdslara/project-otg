import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Updates } from '../../shared/guide.ts'
import type { RelayCall, RelayContext } from '../../src/relay-modules.ts'
import { web } from '../../src/tools/latest.ts'
import { updatesModule } from '../../src/updates/index.ts'

const CHANGELOG = `# O que mudou

## 1.10.0

### Novo

- **Dez.**

## 1.9.1

- Nove e um.

## 1.9.0

- Nove.
`
function published(t: TestContext, version: string | undefined, changelog: string | undefined = CHANGELOG) {
  const before = web.fetch, asked: string[] = []
  web.fetch = async url => {
    asked.push(url)
    if (url.endsWith('/releases/latest')) return version ? Response.json({ tag_name: 'v' + version, assets: [{ name: `project-otg-${version}.tar.gz` }, { name: 'SHA256SUMS' }] }) : Promise.reject(new Error('sem rede'))
    return changelog === undefined ? new Response('', { status: 404 }) : new Response(changelog)
  }
  const stateDir = mkdtempSync(join(tmpdir(), 'otg-versoes-'))
  t.after(() => { web.fetch = before; rmSync(stateDir, { recursive: true, force: true }) })
  return { asked, stateDir }
}
const call = async (module: ReturnType<ReturnType<typeof updatesModule>>, route: string) => (await module.routes![route]!({} as RelayCall)).body as unknown as Updates
const open = (options: Parameters<typeof updatesModule>[0]) => updatesModule(options)({} as RelayContext)

test('mostra a versão nova e só o que mudou desde a daqui, da mais nova para a mais antiga', async t => {
  const { asked, stateDir } = published(t, '1.10.0'), module = open({ stateDir, version: '1.9.0', docker: true })
  t.after(() => module.close!())
  assert.deepEqual(await call(module, 'GET updates'), { version: '1.9.0', at: null, notes: [], how: 'docker' }, 'abrir a tela não pergunta nada a ninguém')
  const found = await call(module, 'POST updates')
  assert.equal(found.latest, '1.10.0')
  assert.deepEqual(found.notes, [{ version: '1.10.0', text: '### Novo\n\n- **Dez.**' }, { version: '1.9.1', text: '- Nove e um.' }])
  assert.ok(asked.at(-1)!.endsWith('/v1.10.0/CHANGELOG.md'))
  const many = asked.length
  await call(module, 'POST updates')
  assert.equal(asked.length, many, 'no mesmo minuto não pergunta de novo')
})

test('na mesma versão, sem internet, sem o texto e desligado', async t => {
  const same = published(t, '1.9.0'), here = open({ stateDir: same.stateDir, version: '1.9.0', here: 'casa', docker: false })
  t.after(() => here.close!())
  const answer = await call(here, 'POST updates')
  assert.deepEqual([answer.latest, answer.how, answer.machine, answer.notes], [undefined, 'machine', 'casa', []])

  const away = published(t, undefined), alone = open({ stateDir: away.stateDir, version: '1.9.0', docker: false })
  assert.deepEqual([(await call(alone, 'POST updates')).failed, (await call(alone, 'GET updates')).how], [true, 'manual'])

  const bare = published(t, '2.0.0'); web.fetch = (fetch => (url, signal) => url.endsWith('.md') ? Promise.resolve(new Response('', { status: 404 })) : fetch(url, signal))(web.fetch)
  const plain = await call(open({ stateDir: bare.stateDir, version: '1.9.0' }), 'POST updates')
  assert.deepEqual([plain.latest, plain.notes], ['2.0.0', []])

  const silent = published(t, '2.0.0'), off = await call(open({ stateDir: silent.stateDir, version: '1.9.0', off: true }), 'POST updates')
  assert.deepEqual([off.off, off.latest, off.failed, silent.asked.length], [true, undefined, undefined, 0])
})
