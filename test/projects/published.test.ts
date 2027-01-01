import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { ProjectInfo } from '../../shared/contract.ts'
import type { Published } from '../../shared/published.ts'
import type { Data } from '../../src/common.ts'
import { cluesOf } from '../../src/projects/clues.ts'
import { sameName } from '../../src/projects/published.ts'
import { until } from '../host-app.ts'
import { person } from '../people.ts'
import { container, world } from '../system/world.ts'
import { temporaryFolder } from '../temporary.ts'
import { internet, type Answer } from './outside.ts'

const DAY = Date.parse('2026-12-20T12:00:00Z'), OTHER = { 'longe.exemplo.com': '203.0.113.99' }
const put = (root: string, files: Record<string, string>) => { for (const [name, content] of Object.entries(files)) { mkdirSync(dirname(join(root, name)), { recursive: true }); writeFileSync(join(root, name), content) } }
const origin = (repo: string) => ({ '.git/config': '[remote "origin"]\n\turl = https://github.com/' + repo + '.git\n' })
const app = (id: string, version: string, { watch = false, hub = '' } = {}) => ({
  'build.gradle.kts': `plugins { id("com.android.application") }\nandroid { defaultConfig {\n  // applicationId MUST match the phone\n  applicationId = "${id}"\n  versionName = "${version}"\n} }\n`,
  'src/main/AndroidManifest.xml': `<manifest>${watch ? '<uses-feature android:name="android.hardware.type.watch" />' : ''}<application>${hub ? `<meta-data android:name="pro.exemplo.APP_ID" android:value="${hub}" /><meta-data android:name="pro.exemplo.BASE_URL" android:value="https://apps.exemplo.com" />` : ''}<activity><intent-filter><category android:name="android.intent.category.LAUNCHER" /></intent-filter></activity></application></manifest>`,
})
const inside = (folder: string, files: Record<string, string>) => Object.fromEntries(Object.entries(files).map(([name, content]) => [folder + '/' + name, content]))
/** A repository the way GraphQL answers. */
const repo = (name: string, more: Data = {}) => ({ nameWithOwner: name, isFork: false, isPrivate: false, homepageUrl: '', viewerPermission: 'ADMIN', parent: null, repositoryTopics: { nodes: [] }, latestRelease: null, releases: { nodes: [] }, deployments: { nodes: [] }, ...more })
const release = (name: string, tag: string, assets: string[]) => ({ latestRelease: { tagName: tag, isDraft: false, publishedAt: new Date(DAY).toISOString(), url: `https://github.com/${name}/releases/tag/${tag}`, releaseAssets: { nodes: assets.map(item => ({ name: item })) } } })

interface Made { files: Record<string, string>; repo?: string }
/** A machine with these projects, this GitHub and this internet. */
async function published(t: TestContext, { projects, github = [], sites = {}, ips = {}, config = {} }: { projects: Record<string, Made>; github?: Data[] | null; sites?: Record<string, Answer>; ips?: Record<string, string>; config?: Data }) {
  const net = await internet(t, { 'relay.exemplo.com': 200, ...sites }, { ...OTHER, ...ips })
  const w = world(t, { files: Object.fromEntries(Object.entries(projects).flatMap(([name, { files, repo }]) => Object.entries({ ...files, ...(repo ? origin(repo) : {}) }).map(([file, content]) => ['casa/' + name + '/' + file, content]))), config: { published: {}, projects: [], ...config } })
  const say = (rows: Data[] | null) => w.tool('gh', rows === null ? 'exit 1' : `for one in "$@"; do case "$one" in query=*) Q="$one" ;; esac; done; printf '%s' "$Q" > "$STATE/pergunta"; exec ${process.execPath} -e '
    const rows = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")), asked = require("node:fs").readFileSync(process.argv[2], "utf8"), data = {}
    for (const [, at, owner, name] of asked.matchAll(/(r\\d+): repository\\(owner: "([^"]+)", name: "([^"]+)"/g)) data[at] = rows.find(row => (row.asked ?? row.nameWithOwner).toLowerCase() === (owner + "/" + name).toLowerCase()) ?? null
    console.log(JSON.stringify({ data }))' "$HOME/github.json" "$STATE/pergunta"`)
  const listen = (rows: Data[] | null) => { if (rows) writeFileSync(join(w.home, 'github.json'), JSON.stringify(rows)); say(rows) }
  listen(github)
  const ids = new Map<string, string>()
  for (const name of Object.keys(projects)) {
    const { status, body } = await w.app.call('POST', 'projects', { action: 'add', path: join(w.home, 'casa', name) }, w.as())
    assert.equal(status, 200, JSON.stringify(body))
    ids.set(name, body.project.id)
  }
  const list = async (who?: ReturnType<typeof person>): Promise<ProjectInfo[]> => (await w.app.call('GET', 'projects', {}, w.as(who))).body.items
  const of = async (name: string, who?: ReturnType<typeof person>): Promise<Published> => { const found = (await list(who)).find(item => item.id === ids.get(name)); assert.ok(found?.published, name + ' ainda sem leitura'); return found.published }
  const refresh = (name: string) => w.app.call('POST', 'projects', { action: 'refresh', project: ids.get(name), what: 'published' }, w.as())
  /** Reads everything once: asking for one reads the folder of that one. */
  for (const name of Object.keys(projects)) assert.equal((await refresh(name)).status, 200)
  await refresh(Object.keys(projects)[0]!)
  return { ...w, net, ids, list, of, refresh, github: listen }
}
const line = ({ kind, name, for: uses, version, behind, locked, unlisted, check }: Published['places'][number]) => [kind, name, uses?.join('+') ?? '', version ?? '', behind ?? '', [locked && 'senha', unlisted && 'fora da lista'].filter(Boolean).join(), check ? check.ok : null]

test('site declarado pelo projeto está no ar sem nenhuma publicação pelo Kanban, também com senha; fora do ar, diz por quê', async t => {
  const a = await published(t, {
    projects: {
      loja: { repo: 'ana/loja', files: { 'vps-deploy.json': '{"domain":"loja.exemplo.com"}', 'package.json': '{"name":"loja","private":true,"dependencies":{"next":"16"}}' } },
      painel: { repo: 'ana/painel', files: { 'docker-compose.yml': 'services:\n  web:\n    labels:\n      - "traefik.http.routers.web.rule=Host(`painel.exemplo.com`)"\n' } },
      caido: { repo: 'ana/caido', files: { 'vps-deploy.json': '{"domain":"caido.exemplo.com"}' } },
    },
    github: [repo('ana/loja'), repo('ana/painel'), repo('ana/caido')], sites: { 'loja.exemplo.com': 200, 'painel.exemplo.com': 401, 'caido.exemplo.com': 502 },
  })
  const loja = await a.of('loja')
  assert.deepEqual([loja.owner, loja.kinds, loja.places.map(line)], ['own', ['web'], [['site', 'loja.exemplo.com', '', '', '', '', true]]])
  assert.deepEqual([(await a.of('painel')).places[0].check?.ok, (await a.of('painel')).places[0].check?.status], [true, 401])
  const { check } = (await a.of('caido')).places[0]
  assert.deepEqual([check?.ok, check?.status, check?.why?.text], [false, 502, 'O servidor respondeu com o erro {{status}}.'])
  assert.ok(check!.at > 0)
  // It comes back, and whoever asks sees it at once.
  a.net.sites['caido.exemplo.com'] = 200
  await new Promise(done => setTimeout(done, 5))
  await a.refresh('caido')
  assert.equal((await a.of('caido')).places[0].check?.ok, true)
})

test('o que é de terceiros aparece com o dono e não ganha o site nem os downloads deles; a cópia também não', async t => {
  const theirs = { homepageUrl: 'https://site-deles.exemplo.com', ...release('outro/emulador', 'v9.0', ['emulador-windows.zip']) }
  const a = await published(t, {
    projects: {
      loja: { repo: 'ana/loja', files: { 'index.html': '' } },
      emulador: { repo: 'outro/emulador', files: { 'README.md': 'https://site-deles.exemplo.com https://discord.gg/abc', 'vps-deploy.json': '{"domain":"site-deles.exemplo.com"}' } },
      sumido: { repo: 'alguem/sumido', files: { 'index.html': '' } },
      copia: { repo: 'ana/copia', files: { 'README.md': 'https://original.exemplo.com' } },
      copiado: { repo: 'ana/copiado', files: { 'index.html': '' } },
      convite: { repo: 'ana/convite', files: { 'index.html': '' } },
    },
    github: [repo('ana/loja'), repo('outro/emulador', { viewerPermission: 'READ', ...theirs }), repo('ana/copia', { isFork: true, parent: { nameWithOwner: 'outro/original', homepageUrl: 'https://original.exemplo.com' }, homepageUrl: 'https://original.exemplo.com' }),
      repo('ana/copiado', { isFork: true, parent: { nameWithOwner: 'outro/original', homepageUrl: 'https://original.exemplo.com' }, homepageUrl: 'https://meu.exemplo.com' }), repo('ana/convite', { homepageUrl: 'https://discord.gg/abc' })],
    sites: { 'site-deles.exemplo.com': 200, 'original.exemplo.com': 200, 'meu.exemplo.com': 200 }, ips: { 'site-deles.exemplo.com': '203.0.113.99', 'original.exemplo.com': '203.0.113.99' },
  })
  const emulador = await a.of('emulador')
  assert.deepEqual([emulador.owner, emulador.of, emulador.places], ['third', 'outro/emulador', []])
  assert.deepEqual([(await a.of('sumido')).owner, (await a.of('sumido')).places], ['third', []])
  const copia = await a.of('copia')
  assert.deepEqual([copia.owner, copia.of, copia.places], ['fork', 'outro/original', []])
  assert.deepEqual((await a.of('copiado')).places.map(item => item.name), ['meu.exemplo.com'], 'a cópia com site próprio conta')
  assert.deepEqual((await a.of('convite')).places, [])
  assert.ok(!a.net.asked.some(url => /^(site-deles|original)/.test(url)))
})

test('aplicativo de celular e relógio mostra todos os lugares, com versão, data e o que ficou para trás', async t => {
  const a = await published(t, {
    projects: { toca: { repo: 'ana/toca', files: { ...inside('phone', app('com.exemplo.toca', '2.1.0', { hub: 'toca' })), ...inside('wear', app('com.exemplo.toca', '2.1.0', { watch: true, hub: 'toca' })), 'README.md': 'https://play.google.com/store/apps/details?id=com.exemplo.toca e https://play.google.com/store/apps/details?id=com.outra.coisa' } } },
    github: [repo('ana/toca', { repositoryTopics: { nodes: [{ topic: { name: 'game' } }] }, ...release('ana/toca', 'v2.0.0', ['toca-phone.apk', 'toca-wear.apk', 'toca.apk.sha256']), deployments: { nodes: [{ createdAt: new Date(DAY).toISOString(), latestStatus: { state: 'SUCCESS', environmentUrl: 'https://exemplo.github.io/toca/' } }] } })],
    sites: { 'exemplo.github.io': 200, 'apps.exemplo.com/v1/index.json': { json: { apps: [{ id: 'toca', channels: { android: { versionName: '2.1.0', date: '2026-12-20T12:00:00Z' }, wearos: { versionName: '1.9.0', date: '2026-12-20T12:00:00Z' } } }] } } },
  })
  const toca = await a.of('toca')
  assert.deepEqual([...toca.kinds].sort(), ['game', 'phone', 'watch', 'web'])
  assert.deepEqual(toca.places.map(line), [
    ['pages', 'exemplo.github.io', '', '', '', '', true],
    ['release', 'ana/toca', 'phone+watch', '2.0.0', '2.1.0', '', null],
    ['hub', 'apps.exemplo.com', 'phone', '2.1.0', '', '', null],
    ['hub', 'apps.exemplo.com', 'watch', '1.9.0', '2.1.0', '', null],
    ['store', 'Google Play', 'phone', '', '', '', null],
  ])
  assert.ok(toca.places.slice(0, 4).every(place => place.at === DAY))
})

test('o que só baixa com senha aparece para quem cuida da máquina, e para os outros nem o nome', async t => {
  const locked = { status: 401 }
  const a = await published(t, {
    projects: { cofre: { repo: 'ana/cofre', files: { ...inside('app', app('com.exemplo.cofre', '1.0.0', { hub: 'cofre' })) } } },
    github: [repo('ana/cofre', { isPrivate: true, ...release('ana/cofre', 'v1.0.0', ['cofre.apk']) })],
    sites: { 'apps.exemplo.com/v1/index.json': { json: { apps: [] } }, 'apps.exemplo.com/v1/cofre/android.json': { json: { appId: 'cofre', versionName: '1.0.0', url: 'https://apps.exemplo.com/files/cofre.apk' } }, 'apps.exemplo.com/files/cofre.apk': locked },
  })
  assert.deepEqual((await a.of('cofre')).places.map(line), [['release', 'ana/cofre', 'phone', '1.0.0', '', 'senha', null], ['hub', 'apps.exemplo.com', 'phone', '1.0.0', '', 'senha,fora da lista', null]])
  const low = person('sales', { projects: [a.ids.get('cofre')!] }), seen = await a.of('cofre', low)
  assert.ok(!low.can.includes('machines.view'))
  assert.deepEqual(seen.places, [])
  assert.ok(!JSON.stringify(seen).includes('apps.exemplo.com'))
})

test('um endereço só citado no texto precisa ter o nome do projeto e estar na casa dele', async t => {
  const a = await published(t, {
    projects: {
      'loja-web': { repo: 'ana/loja-web', files: { 'package.json': '{"private":true,"dependencies":{"vite":"8"}}', 'README.md': 'No ar em https://loja.exemplo.com, feito com https://longe.exemplo.com e https://painel.exemplo.com' } },
      longe: { repo: 'ana/longe', files: { 'index.html': '', 'README.md': 'Inspirado em https://longe.exemplo.com' } },
    },
    github: [repo('ana/loja-web'), repo('ana/longe')], sites: { 'loja.exemplo.com': 200, 'painel.exemplo.com': 200, 'longe.exemplo.com': 200 },
  })
  assert.deepEqual((await a.of('loja-web')).places.map(item => item.name), ['loja.exemplo.com'])
  assert.deepEqual((await a.of('longe')).places, [], 'tem o nome, mas mora na casa de outra pessoa')
  assert.ok(sameName('loja.exemplo.com', 'loja-web') && sameName('www.exemplo.com', 'MeuExemplo') && !sameName('api.exemplo.com', 'api') && !sameName('painel.exemplo.com', 'loja'))
})

const MINE = { 'vps-deploy.json': '{"domain":"loja.exemplo.com"}' }, UP = { 'loja.exemplo.com': 200 }
test('sem conta do GitHub nada vira de terceiros', async t => {
  const a = await published(t, { projects: { loja: { repo: 'ana/loja', files: MINE } }, github: null, sites: UP }), loja = await a.of('loja')
  assert.deepEqual([loja.owner, loja.places.map(item => item.name)], [undefined, ['loja.exemplo.com']])
})

test('o que o GitHub disse continua valendo depois de reiniciar sem ele', async t => {
  const a = await published(t, { projects: { toca: { repo: 'ana/toca', files: MINE } }, github: [repo('ana/toca', release('ana/toca', 'v1.0.0', ['toca.apk']))], sites: UP })
  assert.equal((await a.of('toca')).owner, 'own')
  a.github(null); a.restart()
  await a.refresh('toca')
  assert.deepEqual([(await a.of('toca')).owner, (await a.of('toca')).places.map(item => item.kind)], ['own', ['site', 'release']])
})

test('desligado no host.json, mostra o que os arquivos dizem e não sai à rede', async t => {
  const a = await published(t, { projects: { loja: { repo: 'ana/loja', files: MINE } }, github: [repo('ana/loja')], sites: UP, config: { published: false } })
  assert.deepEqual([(await a.of('loja')).places.map(line), a.net.asked], [[['site', 'loja.exemplo.com', '', '', '', '', null]], []])
})

test('o que esta máquina serve agora entra na lista mesmo sem o projeto dizer', async t => {
  const a = await published(t, { projects: { loja: { repo: 'ana/loja', files: { 'index.html': '' } } }, github: [repo('ana/loja')], sites: { 'servida.exemplo.com': 200 } })
  assert.deepEqual((await a.of('loja')).places, [])
  a.units.push(container('web', { project: a.ids.get('loja'), urls: ['https://servida.exemplo.com'] }))
  assert.deepEqual((await a.of('loja')).places.map(item => item.name), ['servida.exemplo.com'])
  await a.refresh('loja')
  assert.equal(await until(async () => (await a.of('loja')).places[0].check?.ok), true)
})

test('as pistas saem dos arquivos: computador, biblioteca, jogo, e nada de dentro de outro repositório', () => {
  const clues = (files: Record<string, string>) => { const root = join(temporaryFolder('otg-pistas-'), 'projeto'); put(root, files); return cluesOf(root) }
  const tauri = clues({ 'package.json': '{"version":"1.4.0"}', 'src-tauri/tauri.conf.json': '{"version":"../package.json","identifier":"com.exemplo.nota","plugins":{"updater":{"endpoints":["https://apps.exemplo.com/v1/nota/tauri.json"]}}}' })
  assert.deepEqual([tauri.kinds, tauri.desktop, tauri.updates], [['desktop'], '1.4.0', ['https://apps.exemplo.com/v1/nota/tauri.json']])
  assert.deepEqual(clues({ 'package.json': '{"name":"soma","version":"0.3.0","main":"index.js"}', 'README.md': 'https://www.npmjs.com/package/soma e https://www.npmjs.com/package/alheia' }).stores.map(item => item.url), ['https://www.npmjs.com/package/soma'])
  assert.deepEqual(clues({ 'project.godot': '' }).kinds, ['game'])
  const around = clues({ 'README.md': 'vários', '.git/config': '', 'dentro/.git/config': '', 'dentro/src/main/AndroidManifest.xml': '<category android:name="android.intent.category.LAUNCHER" />' })
  assert.deepEqual([around.kinds, around.apps], [[], []])
  // The name a copy brought with it is only a mention, which still has to be proved.
  const copied = clues({ 'public/CNAME': 'www.exemplo.com.br\n', 'index.html': '' })
  assert.deepEqual([copied.domains, copied.links], [[], [{ host: 'www.exemplo.com.br', strong: true }]])
})
