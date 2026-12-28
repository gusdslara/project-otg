import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Dependency, Known, ProjectDetail } from '../../shared/contract.ts'
import type { Data } from '../../src/common.ts'
import { compare, jumpOf, newestOf, parseScan, scanner } from '../../src/projects/dependencies.ts'
import { readProject } from '../../src/projects/files.ts'
import { packagesOf } from '../../src/projects/packages.ts'
import { web } from '../../src/tools/latest.ts'
import { until } from '../host-app.ts'
import { world } from '../system/world.ts'
import { fill, folder, samples, type Files } from './samples.ts'

const lock = (packages: Record<string, unknown>) => JSON.stringify({ lockfileVersion: 3, packages: { '': {}, ...packages } })
const at = (url: string, version = '1.0.0') => ({ version, resolved: url })

/** What osv-scanner answers, in the format of the real one (2.8.1). */
const answer = { results: [{ source: { path: 'x', type: 'lockfile' }, packages: [
  { package: { name: 'next', version: '16.1.2', ecosystem: 'npm' }, groups: [{ ids: ['GHSA-aaaa-bbbb-cccc'], max_severity: '8.1' }, { ids: ['CVE-2026-1'], max_severity: '' }],
    vulnerabilities: [{ id: 'GHSA-aaaa-bbbb-cccc', affected: [{ package: { name: 'next', ecosystem: 'npm' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '15.9.9' }, { introduced: '16.0.0' }, { fixed: '16.1.6' }] }] }] }, { id: 'CVE-2026-1', database_specific: { severity: 'LOW' }, affected: [] }] },
  { package: { name: 'semver', version: '7.7.1', ecosystem: 'npm' }, groups: [{ ids: ['GHSA-dddd-eeee-ffff'], max_severity: '9.8' }], vulnerabilities: [{ id: 'GHSA-dddd-eeee-ffff', affected: [] }] },
] }] }

/** A machine whose "internet" is a pretend curl and a pretend deps.dev, both keeping what they were asked. */
function place(t: TestContext, files: Files, { config = {}, sum = true }: { config?: Data; sum?: boolean } = {}) {
  const w = world(t, { config, files: Object.fromEntries(Object.entries(files).map(([name, content]) => ['projeto/' + name, content])) }), asked: string[] = []
  const program = '#!/bin/sh\nfor one in "$@"; do case "$before" in --output-file) out=$one ;; --lockfile) cp "${one#osv-scanner:}" "' + w.base + '/perguntado.json" ;; esac; before=$one; done\n[ ! -e "' + w.base + '/sem-rede" ] || exit 127\ncp "' + w.base + '/resposta.json" "$out"; exit 1\n'
  writeFileSync(join(w.base, 'programa'), program); writeFileSync(join(w.base, 'resposta.json'), JSON.stringify(answer))
  w.tool('curl', 'case "$*" in *osv-scanner*) while [ "$1" != -o ]; do shift; done; cp "' + w.base + '/programa" "$2" ;; *) exit 7 ;; esac')
  w.tool('nice', 'shift 2; exec "$@"')
  const saved = { ...scanner, sums: scanner.sums }, fetch = web.fetch, newest: Record<string, string> = { next: '16.2.0', react: '20.0.0', typescript: '5.9.3' }
  Object.assign(scanner, { kind: 'linux-x64', sums: { 'linux-x64': sum ? createHash('sha256').update(program).digest('hex') : 'f'.repeat(64) } })
  web.fetch = async url => { asked.push(url); const name = decodeURIComponent(url.split('/').at(-1)!); return newest[name] ? Response.json({ versions: [{ versionKey: { version: '99.0.0-beta' } }, { versionKey: { version: newest[name] }, isDefault: true }] }) : new Response('', { status: 404 }) }
  t.after(() => { Object.assign(scanner, saved); web.fetch = fetch })
  const post = (body: Data) => w.app.call('POST', 'projects', { project: 'otg', ...body }, w.as())
  const detail = async (): Promise<ProjectDetail & { checks: Data }> => (await w.app.call('GET', 'projects/otg', {}, w.as())).body.project
  /** Asks for the check and waits for its end. */
  const check = async () => { const { status, body } = await post({ action: 'refresh', what: 'dependencies' }); assert.equal(status, 200, JSON.stringify(body)); return until(async () => { const found = await detail(); return found.checks.busy.length ? undefined : found }) }
  return { ...w, asked, post, detail, check, scanned: () => JSON.stringify(existsSync(join(w.base, 'perguntado.json')) ? JSON.parse(readFileSync(join(w.base, 'perguntado.json'), 'utf8')) : {}) }
}
const valueOf = <T>(item: Known<T>): T => { assert.ok('value' in item, JSON.stringify(item)); return item.value }

test('conferir as dependências: vulneráveis primeiro, com a versão que corrige, e as atrasadas pelo tamanho do salto', async t => {
  const a = place(t, samples['Next.js com npm'].files), found = await a.check()
  assert.deepEqual(valueOf(found.dependencies).map(item => [item.name, item.current, item.latest, item.jump, item.issues?.map(issue => [issue.severity, issue.fixedIn])]), [
    // Nobody asked for semver: it is here because it has a failure.
    ['semver', '7.7.1', undefined, undefined, [['critical', undefined]]], ['next', '16.1.2', '16.2.0', 'minor', [['high', '16.1.6'], ['low', undefined]]],
    ['react', '19.2.1', '20.0.0', 'major', undefined], ['typescript', '5.9.3', undefined, undefined, undefined],
  ])
  assert.deepEqual(valueOf(found.deps), { vulnerable: 2, worst: 'critical', outdated: 2 })
  assert.equal(valueOf(found.dependencies)[1].issues![0].url, 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc')
  assert.deepEqual(found.checks, { from: ['package-lock.json'], locked: true, total: 4, withheld: 0, busy: [] })
  // The answer has the time it was measured, stays after a restart and does not ask again in the same day.
  const once = a.asked.length
  assert.equal(once, 3)
  a.restart()
  assert.equal(valueOf((await a.detail()).deps).vulnerable, 2)
  await a.check()
  assert.equal(a.asked.length, once)
  assert.equal(a.calls('curl').filter(call => call.args.join(' ').includes('osv-scanner')).length, 1, 'o programa é baixado uma vez')
})

test('a lista não espera a conferência, e diz que ela está em curso', async t => {
  const a = place(t, samples['Next.js com npm'].files)
  a.tool('curl', 'while [ ! -e "$STATE/baixar" ]; do espera-real 0.02; done; while [ "$1" != -o ]; do shift; done; cp "' + a.base + '/programa" "$2"')
  assert.equal((await a.post({ action: 'refresh', what: 'dependencies' })).status, 200)
  const now = await a.detail()
  assert.deepEqual([now.checks.busy, 'unknown' in now.deps && now.deps.why?.text], [['dependencies'], 'Conferindo agora.'])
  a.say('baixar')
  await until(async () => 'value' in (await a.detail()).deps)
})

test('programa que não é o publicado nunca é executado', async t => {
  const a = place(t, samples['Next.js com npm'].files, { sum: false }), found = await a.check()
  assert.equal('unknown' in found.deps && found.deps.why?.text, 'O arquivo baixado não é o que foi publicado. Nada foi instalado.')
  assert.equal(a.scanned(), '{}')
  assert.deepEqual(readdirSync(join(a.app.path, '.local/share/otg/bin')), [])
})

test('programa trocado depois de baixado é jogado fora, e o certo é baixado de novo', async t => {
  const a = place(t, samples['Next.js com npm'].files), bin = join(a.app.path, '.local/share/otg/bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'osv-scanner-' + scanner.version), '#!/bin/sh\ntouch "' + a.base + '/invadido"\n', { mode: 0o755 })
  valueOf((await a.check()).deps)
  assert.ok(!existsSync(join(a.base, 'invadido')))
})

test('sem internet a falha é dita, e uma conferência boa depois a apaga', async t => {
  const a = place(t, samples['Next.js com npm'].files)
  writeFileSync(join(a.base, 'sem-rede'), '')
  const found = await a.check()
  assert.deepEqual('unknown' in found.deps && [found.deps.unknown, found.deps.why?.text], ['error', 'O verificador de dependências não conseguiu consultar a base de falhas. Confira a internet desta máquina.'])
  a.drop('../sem-rede')
  assert.equal(valueOf((await a.check()).deps).vulnerable, 2)
})

test('sem o deps.dev as falhas aparecem do mesmo jeito, e o que faltou é dito', async t => {
  const a = place(t, samples['Next.js com npm'].files)
  web.fetch = async () => { throw new Error('sem rede') }
  const partial = await a.check()
  assert.deepEqual([valueOf(partial.deps).vulnerable, partial.checks.partial], [2, true])
})

/** One project for each way of having a package that is not public. "segredo" is in the name of all of them. */
const guava = 'com.google.guava:guava', pom = (inside: string, group = 'br.parceiro', more = '') => '<project><groupId>br.exemplo</groupId>' + more + '<dependencies>' + inside + '<dependency><groupId>' + group + '</groupId><artifactId>segredo</artifactId><version>1.0</version></dependency><dependency><groupId>com.google.guava</groupId><artifactId>guava</artifactId><version>33.5.0-jre</version></dependency></dependencies></project>'
const repository = (url: string) => '<repositories><repository><id>casa</id><url>' + url + '</url></repository></repositories>', gradle = (more = '', group = 'br.parceiro') => more + "\nrepositories { mavenCentral() }\ndependencies { implementation '" + group + ":segredo:1.0'; implementation 'com.google.guava:guava:33.5.0-jre' }\n", house = 'allprojects { repositories { maven { url "https://maven.exemplo.com" } } }\n'
const scoped = (name: string) => ({ 'package.json': JSON.stringify({ name, dependencies: { react: '19', '@exemplo/segredo': '1', '@types/node': '26' } }), 'package-lock.json': lock({ 'node_modules/@exemplo/segredo': at('https://registry.npmjs.org/@exemplo/segredo/-/segredo-1.0.0.tgz'), 'node_modules/react': at('https://registry.npmjs.org/react/-/react-19.2.1.tgz', '19.2.1'), 'node_modules/@types/node': at('https://registry.npmjs.org/@types/node/-/node-26.0.0.tgz', '26.0.0') }) })
/** alone: it only holds for the folder of the project itself. */
const closed: Record<string, { files: Files; home?: Files; open: string[]; alone?: true }> = {
  'npm: endereço na trava': { files: { 'package.json': '{"dependencies":{"segredo-a":"1","react":"19","@exemplo/segredo":"1"}}', 'package-lock.json': lock({ 'node_modules/segredo-a': at('https://npm.exemplo.com/segredo-a/-/segredo-a-1.0.0.tgz'), 'node_modules/@exemplo/segredo': at('https://npm.pkg.github.com/download/@exemplo/segredo/1.0.0/x'), 'node_modules/react': at('https://registry.npmjs.org/react/-/react-19.2.1.tgz', '19.2.1') }) }, open: ['react'] },
  'npm: escopo no .npmrc do projeto': { files: { '.npmrc': '@exemplo:registry=https://npm.exemplo.com/\n//npm.exemplo.com/:_authToken=abc\n', 'package.json': '{"dependencies":{"react":"19","@exemplo/segredo":"1"}}', 'package-lock.json': lock({ 'node_modules/@exemplo/segredo': { version: '1.0.0' }, 'node_modules/react': { version: '19.2.1' } }) }, open: ['react'] },
  'npm: registro geral no .npmrc da conta': { files: { 'package.json': '{"dependencies":{"segredo":"1"}}', 'package-lock.json': lock({ 'node_modules/segredo': { version: '1.0.0' } }) }, home: { '.npmrc': 'registry=https://npm.exemplo.com/\n' }, open: [] },
  'bun: endereço na trava e escopo no bunfig': { files: { 'package.json': '{"dependencies":{"react":"19"}}', 'bunfig.toml': '[install.scopes]\nexemplo = { token = "abc", url = "https://npm.exemplo.com/" }\n', 'bun.lock': '{"packages":{"react":["react@19.2.1","",{},"x"],"segredo":["segredo@1.0.0","https://npm.exemplo.com/segredo.tgz",{},"x"],"@exemplo/segredo":["@exemplo/segredo@1.0.0","",{},"x"],"segredo-git":["segredo-git@github:exemplo/segredo-git#abc",{},"x"],}}' }, open: ['react'] },
  'pnpm: tarball e escopo': { files: { 'package.json': '{}', '.npmrc': '@exemplo:registry=https://npm.exemplo.com/\n', 'pnpm-lock.yaml': "packages:\n\n  '@exemplo/segredo@1.0.0':\n    resolution: {integrity: x}\n\n  react@19.2.1:\n    resolution: {integrity: x}\n\n  segredo@1.0.0:\n    resolution: {integrity: x, tarball: https://npm.exemplo.com/segredo.tgz}\n" }, open: ['react'] },
  'yarn: endereço e escopo do Yarn novo': { files: { 'package.json': '{}', '.yarnrc.yml': 'npmScopes:\n  exemplo:\n    npmRegistryServer: "https://npm.exemplo.com"\n    npmAuthToken: abc\n', 'yarn.lock': '"react@npm:^19":\n  version: 19.2.1\n  resolution: "react@npm:19.2.1"\n\n"@exemplo/segredo@npm:^1":\n  version: 1.0.0\n  resolution: "@exemplo/segredo@npm:1.0.0"\n\n"segredo-git@https://github.com/exemplo/segredo.git":\n  version: 1.0.0\n  resolution: "segredo-git@https://github.com/exemplo/segredo.git#commit=abc"\n' }, open: ['react'] },
  'npm: privado no próprio npmjs, do escopo do projeto': { files: scoped('@exemplo/loja'), open: ['react', '@types/node'] },
  'npm: privado no próprio npmjs, do dono do repositório': { files: { ...scoped('loja'), '.git/config': '[remote "origin"]\n\turl = git@github.com:Exemplo/loja.git\n' }, open: ['react', '@types/node'], alone: true },
  'npm: conta com chave do npmjs': { files: scoped('loja'), home: { '.npmrc': '//registry.npmjs.org/:_authToken=abc\n' }, open: ['react', '@types/node'] },
  'npm: chave que vem de uma variável, no projeto': { files: { ...scoped('loja'), '.npmrc': '//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n' }, open: ['react', '@types/node'] },
  'npm: arquivo de registros grande demais para ler': { files: { '.npmrc': '# x\n'.repeat(150_000) + 'registry=https://npm.exemplo.com/\n', 'package.json': '{"dependencies":{"segredo":"1"}}', 'package-lock.json': lock({ 'node_modules/segredo': { version: '1.0.0' } }) }, open: [] },
  'bun: escopo do npmjs com chave': { files: { 'package.json': '{"dependencies":{"react":"19"}}', 'bunfig.toml': '[install.scopes]\n"@exemplo" = { token = "$CHAVE", url = "https://registry.npmjs.org/" }\n', 'bun.lock': '{"packages":{"react":["react@19.2.1","",{},"x"],"@exemplo/segredo":["@exemplo/segredo@1.0.0","",{},"x"]}}' }, open: ['react'] },
  'pnpm: escopo no rc da conta': { files: { 'package.json': '{}', 'pnpm-lock.yaml': "packages:\n\n  '@exemplo/segredo@1.0.0':\n    resolution: {integrity: x}\n\n  react@19.2.1:\n    resolution: {integrity: x}\n" }, home: { '.config/pnpm/rc': '@exemplo:registry=https://npm.exemplo.com/\n' }, open: ['react'] },
  'pnpm: registros no pnpm-workspace.yaml': { files: { 'package.json': '{}', 'pnpm-workspace.yaml': "packages:\n  - web\nregistries:\n  default: https://registry.npmjs.org/\n  '@exemplo': https://npm.exemplo.com/\n", 'web/package.json': '{}', 'web/pnpm-lock.yaml': "packages:\n\n  '@exemplo/segredo@1.0.0':\n    resolution: {integrity: x}\n\n  react@19.2.1:\n    resolution: {integrity: x}\n" }, open: ['react'] },
  'yarn antigo: registro geral no .yarnrc': { files: { 'package.json': '{}', '.yarnrc': 'registry "https://npm.exemplo.com/"\n', 'yarn.lock': 'segredo@^1:\n  version "1.0.0"\n' }, open: [] },
  'npm: público numa parte e privado em outra': { files: { 'package.json': '{}', 'a/.npmrc': '@exemplo:registry=https://npm.exemplo.com/\n', 'a/package.json': '{}', 'a/package-lock.json': lock({ 'node_modules/@exemplo/segredo': { version: '1.0.0' } }), 'b/package.json': '{}', 'b/package-lock.json': lock({ 'node_modules/@exemplo/segredo': { version: '2.0.0' }, 'node_modules/react': { version: '19.2.1' } }) }, open: ['react'] },
  'Go: servidor da casa, mesmo dono e GOPRIVATE': { files: { 'go.mod': 'module github.com/exemplo/loja\n\nrequire (\n\tgit.exemplo.com/time/segredo v1.0.0\n\tgithub.com/exemplo/segredo v1.0.0\n\tgithub.com/parceiro/segredo v1.0.0\n\tgithub.com/gofiber/fiber/v3 v3.1.0\n)\n' }, home: { '.config/go/env': 'GOPRIVATE=github.com/parceiro/*\n' }, open: ['github.com/gofiber/fiber/v3'] },
  'Go: módulo sem domínio, do mesmo dono no git': { files: { '.git/config': '[remote "origin"]\n\turl = https://github.com/exemplo/loja\n', 'go.mod': 'module loja\n\nrequire (\n\tgithub.com/exemplo/segredo v1.0.0\n\tgithub.com/gofiber/fiber/v3 v3.1.0\n)\n' }, open: ['github.com/gofiber/fiber/v3'], alone: true },
  'Rust: outro registro e git': { files: { 'Cargo.toml': '', 'Cargo.lock': '[[package]]\nname = "segredo"\nversion = "1.0.0"\nsource = "registry+https://crates.exemplo.com/index"\n\n[[package]]\nname = "segredo-git"\nversion = "1.0.0"\nsource = "git+https://github.com/exemplo/segredo#abc"\n\n[[package]]\nname = "segredo-local"\nversion = "1.0.0"\n\n[[package]]\nname = "serde"\nversion = "1.0.1"\nsource = "sparse+https://index.crates.io/"\n' }, open: ['serde'] },
  'Maven: repositório da casa e o próprio grupo': { files: { 'pom.xml': '<project><groupId>br.exemplo</groupId><repositories><repository><id>casa</id><url>https://maven.exemplo.com/releases</url></repository></repositories><dependencies><dependency><groupId>br.exemplo.comum</groupId><artifactId>segredo</artifactId><version>1.0</version></dependency><dependency><groupId>br.parceiro</groupId><artifactId>segredo</artifactId><version>1.0</version></dependency><dependency><groupId>com.google.guava</groupId><artifactId>guava</artifactId><version>33.5.0-jre</version></dependency></dependencies></project>' }, open: ['com.google.guava:guava'] },
  'Gradle: repositório de endereço que não está escrito': { files: { 'build.gradle.kts': 'repositories { mavenCentral(); maven { url = uri(System.getenv("CASA")) } }\ndependencies { implementation("br.parceiro:segredo:1.0"); implementation("com.google.guava:guava:33.5.0-jre") }\n' }, open: ['com.google.guava:guava'] },
  'Maven: com.github num repositório da casa': { files: { 'pom.xml': pom('', 'com.github.exemplo', repository('https://maven.pkg.github.com/exemplo/loja')) }, open: [guava] },
  'Maven: repositório no .mvn/settings.xml': { files: { 'pom.xml': pom(''), '.mvn/settings.xml': '<settings><profiles><profile>' + repository('https://maven.exemplo.com') + '</profile></profiles></settings>' }, open: [guava], alone: true },
  'Maven: configuração dita na linha do comando': { files: { 'pom.xml': pom(''), '.mvn/maven.config': '-s ../casa.xml\n' }, open: [guava], alone: true },
  'Maven: pai que não está no projeto': { files: { 'pom.xml': pom('', 'br.parceiro', '<parent><groupId>br.casa</groupId><artifactId>pai</artifactId><version>1</version></parent>') }, open: [guava] },
  'Maven: parte do mesmo dono, sem repositório nenhum': { files: { 'pom.xml': pom('', 'br.exemplo.outro').replace('<groupId>br.exemplo<', '<groupId>br.exemplo.loja<') }, open: [guava] },
  'Gradle: repositório num arquivo trazido por "apply from"': { files: { 'build.gradle': gradle('apply from: "$rootDir/gradle/casa.gradle"'), 'gradle/casa.gradle': house }, open: [guava] },
  'Gradle: "apply from" de um endereço': { files: { 'build.gradle': gradle('apply from: "https://exemplo.com/casa.gradle"') }, open: [guava] },
  'Gradle: repositório no init.gradle da conta': { files: { 'build.gradle': gradle() }, home: { '.gradle/init.gradle': house }, open: [guava] },
  'Gradle: repositório no init.d da conta': { files: { 'build.gradle': gradle() }, home: { '.gradle/init.d/casa.gradle.kts': 'allprojects { repositories { maven("https://maven.exemplo.com") } }\n' }, open: [guava] },
  'Gradle: JitPack também monta repositório privado': { files: { 'build.gradle': gradle("repositories { maven { url 'https://jitpack.io' } }\ndependencies { implementation 'org.tukaani:xz:1.10' }", 'com.github.parceiro') }, open: [guava, 'org.tukaani:xz'] },
  'Python: índice a mais': { files: { 'requirements.txt': '--extra-index-url https://pip.exemplo.com/simple\nsegredo==1.0\n' }, open: [] },
  'Python: índice a mais num arquivo trazido por outro': { files: { 'requirements.txt': '-r base.txt\nsegredo==1.0\n', 'base.txt': '--extra-index-url https://pip.exemplo.com/simple\n' }, open: [] },
  'Python: arquivo trazido que não está no projeto': { files: { 'requirements.txt': '-r ../base.txt\nsegredo==1.0\n' }, open: [] },
  'Python: índice a mais no pip.conf da conta': { files: { 'requirements.txt': 'segredo==1.0\n' }, home: { '.config/pip/pip.conf': '[global]\nindex-url = https://pypi.org/simple\nextra-index-url = https://pip.exemplo.com/simple\n' }, open: [] },
  'Python: índice a mais em outra linha do pip.conf': { files: { 'requirements.txt': 'segredo==1.0\n' }, home: { '.pip/pip.conf': '[global]\ntimeout = 60\nextra-index-url =\n    https://pypi.org/simple\n    https://pip.exemplo.com/simple\n' }, open: [] },
  'Python: índice da casa no pyproject': { files: { 'requirements.txt': 'segredo==1.0\n', 'pyproject.toml': '[[tool.uv.index]]\nname = "casa"\nurl = "https://pip.exemplo.com/simple"\n' }, open: [] },
  'Python: uv e Poetry': { files: { 'uv.lock': '[[package]]\nname = "segredo"\nversion = "1.0"\nsource = { registry = "https://pip.exemplo.com/simple" }\n\n[[package]]\nname = "django"\nversion = "6.0"\nsource = { registry = "https://pypi.org/simple" }\n', 'poetry.lock': '[[package]]\nname = "segredo-b"\nversion = "1.0"\n\n[package.source]\ntype = "legacy"\nurl = "https://pip.exemplo.com/simple"\nreference = "casa"\n' }, open: ['django'] },
  'PHP: outro repositório': { files: { 'composer.json': '{}', 'composer.lock': JSON.stringify({ packages: [{ name: 'exemplo/segredo', version: '1.0.0', dist: { url: 'https://php.exemplo.com/x.zip' } }, { name: 'monolog/monolog', version: '3.0.0', 'notification-url': 'https://packagist.org/downloads/' }] }) }, open: ['monolog/monolog'] },
  'Ruby: outra fonte': { files: { 'Gemfile.lock': 'GEM\n  remote: https://gems.exemplo.com/\n  specs:\n    segredo (1.0.0)\n\nGEM\n  remote: https://rubygems.org/\n  specs:\n    rack (3.2.0)\n\nGIT\n  remote: https://github.com/exemplo/segredo.git\n  specs:\n    segredo-git (1.0.0)\n' }, open: ['rack'] },
  'Dart: outro servidor': { files: { 'pubspec.lock': 'packages:\n  http:\n    dependency: "direct main"\n    description:\n      name: http\n      url: "https://pub.dev"\n    source: hosted\n    version: "1.6.0"\n  segredo:\n    dependency: "direct main"\n    description:\n      name: segredo\n      url: "https://pub.exemplo.com"\n    source: hosted\n    version: "1.0.0"\n' }, open: ['http'] },
  '.NET: fonte da casa': { files: { 'nuget.config': '<configuration><packageSources><add key="casa" value="https://nuget.exemplo.com/v3/index.json" /></packageSources></configuration>', 'App.csproj': '<Project><ItemGroup><PackageReference Include="Segredo" Version="1.0.0" /></ItemGroup></Project>' }, open: [] },
  '.NET: fonte que vem de uma variável': { files: { 'NuGet.config': '<configuration><packageSources><add key="nuget.org" value="https://api.nuget.org/v3/index.json" /><add key="casa" value="%FONTE_DA_CASA%" /></packageSources></configuration>', 'App.csproj': '<Project><ItemGroup><PackageReference Include="Segredo" Version="1.0.0" /></ItemGroup></Project>' }, open: [] },
  '.NET: fonte a mais no próprio projeto': { files: { 'App.csproj': '<Project><PropertyGroup><RestoreAdditionalProjectSources>../pacotes</RestoreAdditionalProjectSources></PropertyGroup><ItemGroup><PackageReference Include="Segredo" Version="1.0.0" /></ItemGroup></Project>' }, open: [] },
}
for (const [name, { files, home = {}, open }] of Object.entries(closed)) test('pacote privado fica na máquina: ' + name, t => {
  const root = folder(t, files), house = folder(t, home), { HOME: saved, GRADLE_USER_HOME: gradle, XDG_CONFIG_HOME: config } = process.env
  process.env.HOME = house
  delete process.env.GRADLE_USER_HOME
  delete process.env.XDG_CONFIG_HOME
  try {
    const { packages } = packagesOf(readProject(root))
    assert.deepEqual(packages.filter(item => item.open).map(item => item.name).sort(), [...open].sort())
    assert.ok(packages.some(item => !item.open), 'o privado precisa ter sido lido')
    assert.ok(!packages.some(item => item.open && /segredo/i.test(item.name)))
  } finally { process.env.HOME = saved; if (gradle) process.env.GRADLE_USER_HOME = gradle; if (config) process.env.XDG_CONFIG_HOME = config }
})

test('pacote privado não aparece em consulta nenhuma: nem no verificador, nem no deps.dev, nem no curl', async t => {
  const all = Object.fromEntries(Object.entries(closed).filter(([, { alone, home }]) => !alone && (!home || home['.config/go/env'])).flatMap(([, { files }], i) => Object.entries(files).map(([file, content]) => ['p' + i + '/' + file, content])))
  const a = place(t, all), before = new Set(readdirSync(tmpdir()).filter(name => name.startsWith('otg-dependencias-')))
  fill(a.app.path, { '.config/go/env': 'GOPRIVATE=github.com/parceiro/*\n' })
  const found = await a.check(), out = a.scanned() + a.asked.join('\n') + JSON.stringify(a.calls('curl'))
  assert.match(out, /react/); assert.match(out, /gofiber/)
  assert.doesNotMatch(out, /segredo/i)
  assert.doesNotMatch(out, /exemplo\.com|projeto|_authToken/)
  const items = valueOf(found.dependencies) as (Dependency & { withheld?: true })[]
  assert.ok(items.some(item => item.name === '@exemplo/segredo' && item.withheld && !item.latest), 'aparece na tela, dito como não consultado')
  assert.ok(found.checks.withheld >= 10)
  assert.deepEqual(readdirSync(tmpdir()).filter(name => name.startsWith('otg-dependencias-') && !before.has(name)), [])
})

test('a conta com chave do npmjs e índice a mais do pip: os nomes privados não saem da máquina', async t => {
  const a = place(t, { ...scoped('loja'), 'requirements.txt': 'flask==3.1.2\nsegredo-pip==1.0\n' })
  fill(a.app.path, { '.npmrc': '//registry.npmjs.org/:_authToken=abc\n', '.config/pip/pip.conf': '[global]\nindex-url = https://pypi.org/simple\nextra-index-url = https://pip.exemplo.com/simple\n' })
  await a.check()
  const out = a.scanned() + a.asked.join('\n') + JSON.stringify(a.calls('curl'))
  assert.match(out, /react/)
  assert.doesNotMatch(out, /segredo|_authToken|abc/i)
})

test('uma conferência que falha não apaga a anterior: fica o que se sabia, com a hora, e a falha ao lado', async t => {
  const a = place(t, samples['Next.js com npm'].files), first = (await a.check()).deps
  assert.equal(valueOf(first).vulnerable, 2)
  writeFileSync(join(a.base, 'sem-rede'), '')
  const second = await a.check()
  assert.deepEqual(second.deps, first)
  assert.match(second.checks.error!.text, /^O verificador de dependências não conseguiu/)
  a.drop('../sem-rede')
  assert.equal((await a.check()).checks.error, undefined)
})

test('sem trava não há o que conferir, e o motivo diz que arquivo existe e o que falta', async t => {
  const { deps, stack } = await place(t, { 'package.json': '{"dependencies":{"next":"^16.1.2"}}' }).detail()
  assert.deepEqual('unknown' in deps && [deps.unknown, deps.why?.params], ['unsupported', { file: 'package.json' }])
  assert.match(('unknown' in deps && deps.why?.text) || '', /falta um arquivo de trava/)
  assert.deepEqual([stack[0].name, stack[0].version, stack[0].from], ['Next.js', '16.1.2', 'package.json'])
})

test('desligada no host.json, nada é baixado nem consultado', async t => {
  const a = place(t, samples['Next.js com npm'].files, { config: { dependencies: false } })
  assert.equal((await a.post({ action: 'refresh', what: 'dependencies' })).status, 409)
  const { body } = await a.app.call('GET', 'machine', {}, a.as())
  assert.deepEqual(body.machine.features.dependencies, { ready: false, reason: 'A consulta de dependências está desligada no host.json desta máquina.' })
  assert.deepEqual([a.asked, a.calls('curl').filter(call => /osv/.test(call.args.join(' ')))], [[], []])
})

test('comparar versões e o tamanho do salto', () => {
  assert.ok(compare('1.9.0', '1.10.0') < 0 && compare('2.0.0-rc.1', '2.0.0') < 0 && compare('1.0', '1.0.1') < 0 && compare('v3.1.0', '3.1.0') === 0 && compare('33.5.0-jre', '33.5.0-jre') === 0 && compare('6.0.1.Final', '6.0.0.Final') > 0)
  assert.deepEqual([jumpOf('1.2.3', '2.0.0'), jumpOf('1.2.3', '1.3.0'), jumpOf('1.2.3', '1.2.4'), jumpOf('1.2.3', '1.2.3'), jumpOf('2.0.0-beta', '1.9.0')], ['major', 'minor', 'patch', undefined, undefined])
  assert.deepEqual([...parseScan('{"results":null}')], [])
})

test('a versão nova é sempre uma que já saiu, também no Maven, que marca como atual a que ainda está em teste', () => {
  const list = (current: string, ...all: string[]) => newestOf([...all, current].map(version => ({ versionKey: { version }, isDefault: version === current })))
  assert.equal(list('1.14.0-alpha03', '1.12.0', '1.13.0', '1.14.0-beta01'), '1.13.0')
  assert.equal(list('2.12.0-rc01', '2.11.1'), '2.11.1')
  assert.equal(list('33.8.0-jre', '33.7.0-jre'), '33.8.0-jre')
  assert.equal(list('v1.13.0', 'v1.12.0'), '1.13.0')
  assert.equal(list('1.0.0-beta.1'), null)
  assert.equal(newestOf([]), null)
})
