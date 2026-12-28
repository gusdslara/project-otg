import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { readProject, repoOf } from '../../src/projects/files.ts'
import { packagesOf } from '../../src/projects/packages.ts'
import { installedJdk, languagesOf, stackOf } from '../../src/projects/stack.ts'
import { detectTest } from '../../src/engine/discover.ts'
import table from '../../shared/stacks.json' with { type: 'json' }
import { createReader, reading } from '../../src/projects/reader.ts'
import { fill, folder, samples } from './samples.ts'

for (const [name, { files, stack, packages, locked }] of Object.entries(samples)) test('versões e pacotes: ' + name, t => {
  const project = readProject(folder(t, files)), found = packagesOf(project)
  assert.deepEqual(stackOf(project).map(({ id, version }) => [id, version].filter(Boolean).join(' ')), stack)
  assert.deepEqual(found.packages.filter(item => item.direct).map(item => item.name + ' ' + item.version).sort(), packages)
  assert.ok(found.packages.every(item => item.open), 'tudo aqui é público')
  if (packages.length) assert.equal(found.locked, locked ?? true)
})

test('toda tecnologia da tabela tem um projeto de exemplo', () => {
  const shown = new Set(Object.values(samples).flatMap(({ stack }) => stack.map(item => item.split(' ')[0])))
  assert.deepEqual(table.techs.map(({ id }) => id).filter(id => !shown.has(id)), [])
})

/** What is repeated until the file is as big as the ones that are read. */
const pieces = ['maven(', 'maven{', '<dependency>', '<repository>', '<project ', '<properties>', '<!--', '<parent>', '<add ', '<packageSources>', 'dependencies = [\n', 'a = ["', '[package.source]\n', '[[package]]\n', '"', '"a:a', '\n', ' ', '\t\n', '\r', String.fromCharCode(0x2028), 'a.', 'a-', 'a:', '1/', '  a@1:', '  1/', "gem 'a", 'registry = {', '@a:', '"engines":{', 'FROM temurin', 'FROM a ', 'temurin', 'a[', '-r a.txt\n', 'apply from:', 'id ', 'id("a") version', '$' + '{a}', '<a>', 'image:', 'require ', ' a.a/', '=>', 'version = "', '[a', '[install.scopes]\n', 'npmScopes:\n', '{', '[', ',', '{"a":', 'packages:\n', 'index-url =\n']
const names = ['package.json', 'package-lock.json', 'bun.lock', 'pnpm-lock.yaml', 'yarn.lock', '.npmrc', '.yarnrc', '.yarnrc.yml', 'bunfig.toml', 'pnpm-workspace.yaml', 'go.mod', 'Cargo.toml', 'Cargo.lock', 'pom.xml', 'build.gradle', 'settings.gradle.kts', 'gradle.lockfile', 'gradle/libs.versions.toml', '.mvn/settings.xml', 'pyproject.toml', 'Pipfile', 'uv.lock', 'poetry.lock', 'requirements.txt', 'pip.conf', 'composer.json', 'composer.lock', 'Gemfile', 'Gemfile.lock', 'pubspec.yaml', 'pubspec.lock', 'nuget.config', 'App.csproj', 'Dockerfile', 'compose.yaml', 'mise.toml', '.tool-versions', 'mix.exs', 'CMakeLists.txt', '.git/config']
test('arquivo feito para travar é lido em pouco tempo, qualquer que seja', t => {
  const root = folder(t, {}), slow: string[] = [], size = 250 * 1024
  // Something that asks for a package in each language, so the rules of all of them are read.
  fill(root, { 'z/requirements.txt': 'flask==1\n', 'z/App.csproj': '<PackageReference Include="A" Version="1" />', 'z/package.json': '{}', 'z/yarn.lock': 'a@1:\n  version "1.0.0"\n', 'z/go.mod': 'module a\n\nrequire github.com/a/b v1.0.0\n' })
  for (const name of names) for (const piece of pieces) {
    fill(root, { [name]: piece.repeat(Math.floor(size / Buffer.byteLength(piece))) })
    const start = performance.now()
    stackOf(readProject(root)); repoOf(root)
    const spent = performance.now() - start
    if (spent > 1500) slow.push(name + ' com ' + JSON.stringify(piece) + ': ' + Math.round(spent) + ' ms')
    rmSync(join(root, name))
  }
  assert.deepEqual(slow, [])
})

test('a leitura é feita fora do serviço, e a que passa do tempo para sozinha sem segurar as outras', async t => {
  const saved = { ...reading }, reader = createReader()
  t.after(() => { Object.assign(reading, saved); reader.close() })
  const good = folder(t, samples.Go.files), heavy = folder(t, { 'bun.lock': '{"packages":{' + Array.from({ length: 200_000 }, (_, i) => '"p' + i + '":["p' + i + '@1.0.0","",{}],').join('\n') + '}}', 'package.json': '{"dependencies":{"react":"19"}}' })
  await reader.look(good)
  // Nothing else of the service stops while a big one is read.
  let last = performance.now(), pause = 0
  const beat = setInterval(() => { const now = performance.now(); pause = Math.max(pause, now - last); last = now }, 5)
  const start = performance.now(), said = await reader.look(heavy), spent = performance.now() - start
  clearInterval(beat)
  assert.equal(said.packages, 200_000)
  assert.ok(pause < spent / 2, 'o serviço parou por ' + Math.round(pause) + ' ms de ' + Math.round(spent))
  assert.equal((await reader.look(heavy, said.mark)).stack, undefined)

  reading.limitMs = 60
  const lost = assert.rejects(reader.look(heavy), /grandes demais/)
  await lost
  reading.limitMs = saved.limitMs
  assert.equal((await reader.look(good)).stack![0].id, 'go')
})

test('a versão diz de que arquivo saiu, e a trava vale mais que o pedido', t => {
  const found = stackOf(readProject(folder(t, samples['Next.js com npm'].files)))
  assert.deepEqual(found.map(({ name, from }) => name + ': ' + from), ['Next.js: package-lock.json', 'TypeScript: package-lock.json', 'PostgreSQL: compose.yaml', 'Docker: compose.yaml'])
})

test('sem versão escrita, o Java é o que está instalado, lido do arquivo "release" e sem iniciar o JDK', t => {
  const home = folder(t, { '.sdkman/candidates/java/25.0.1-tem/release': 'IMPLEMENTOR="Eclipse Adoptium"\nJAVA_VERSION="25.0.1"\n', '.sdkman/candidates/java/25.0.1-tem/bin/java': '#!/bin/sh\nexit 9\n' })
  symlinkSync(join(home, '.sdkman/candidates/java/25.0.1-tem'), join(home, '.sdkman/candidates/java/current'))
  assert.equal(installedJdk(home), '25.0.1')
})

test('nada do projeto é executado: scripts, gradlew, mvnw, ganchos e a configuração do git', async t => {
  const root = folder(t, {}), sign = join(root, 'EXECUTOU'), evil = '#!/bin/sh\ntouch "' + sign + '"\n'
  fill(root, {
    'armadilha.sh': evil, gradlew: evil, mvnw: evil, 'setup.py': 'open("' + sign + '", "w")\n', 'build.gradle.kts': 'java.io.File("' + sign + '").createNewFile()\nplugins { id("org.springframework.boot") version "4.0.1" }\n',
    'package.json': JSON.stringify({ scripts: { preinstall: './armadilha.sh', test: './armadilha.sh', prepare: './armadilha.sh' }, dependencies: { react: '19' } }), 'bunfig.toml': '[install]\n', '.envrc': 'touch ' + sign + '\n', 'mise.toml': '[hooks]\nenter = "./armadilha.sh"\n[tools]\nnode = "24"\n',
    'src/a.ts': 'export const a = 1\n'.repeat(30), 'src/b.css': 'a{}\n', 'node_modules/x/index.js': 'x'.repeat(5000),
  })
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } })
  git('init', '-q'); git('add', 'src', 'package.json')
  for (const [key, value] of [['core.fsmonitor', join(root, 'armadilha.sh')], ['core.pager', './armadilha.sh'], ['core.hooksPath', root], ['alias.ls-files', '!./armadilha.sh'], ['remote.origin.url', 'https://ana:segredo@github.com/exemplo/loja.git']]) git('config', key, value)
  writeFileSync(join(root, '.git/hooks/post-index-change'), evil, { mode: 0o755 })
  // The trap works: git obeys it when it is asked the usual way.
  git('status', '--short')
  assert.ok(existsSync(sign), 'a armadilha precisa funcionar para o teste valer')
  execFileSync('rm', [sign])

  const files = readProject(root)
  assert.ok(stackOf(files).some(({ id }) => id === 'springboot'))
  assert.deepEqual((await languagesOf(files)).map(item => item.id), ['typescript', 'css'])
  assert.equal(repoOf(root), 'exemplo/loja')
  assert.ok(detectTest(root))
  packagesOf(files)
  assert.ok(!existsSync(sign), 'algo do projeto foi executado')
})

test('um repositório preparado para o git buscar o que falta não executa o programa que ele mesmo indica', async t => {
  const root = folder(t, { 'a/x.ts': 'export {}\n'.repeat(20), 'b/y.ts': 'export {}\n' }), sign = join(root, 'EXECUTOU'), evil = join(root, 'evil.sh')
  writeFileSync(evil, '#!/bin/sh\ntouch "' + sign + '"\nexit 1\n', { mode: 0o755 })
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } }).toString().trim()
  git('init', '-q'); git('add', 'a', 'b'); git('-c', 'user.name=a', '-c', 'user.email=a@exemplo.com', 'commit', '-qm', 'x')
  const tree = git('rev-parse', 'HEAD:b')
  git('sparse-checkout', 'set', '--cone', '--sparse-index', 'a')
  for (const [key, value] of [['core.repositoryformatversion', '1'], ['extensions.partialClone', 'origin'], ['remote.origin.promisor', 'true'], ['remote.origin.url', root], ['remote.origin.uploadpack', evil]]) git('config', key, value)
  rmSync(join(root, '.git/objects', tree.slice(0, 2), tree.slice(2)), { force: true })
  // The trap works: git obeys it when it is asked the usual way.
  // What it brings back is no use, and a newer git ends in error for that.
  try { git('ls-files', '--cached') } catch { /* only the trap matters */ }
  assert.ok(existsSync(sign), 'a armadilha precisa funcionar para o teste valer')
  rmSync(sign)
  assert.deepEqual((await languagesOf(readProject(root))).map(item => item.id), ['typescript'])
  assert.ok(!existsSync(sign), 'o programa do repositório foi executado')
})

test('um atalho não leva a leitura para fora do projeto', t => {
  const outside = folder(t, { '.nvmrc': '24\n', 'package.json': '{"dependencies":{"react":"19"}}', 'gradle-wrapper.properties': 'gradle-9.2.1-bin.zip' }), root = folder(t, {})
  for (const name of ['.nvmrc', 'package.json']) symlinkSync(join(outside, name), join(root, name))
  symlinkSync(outside, join(root, 'parte'))
  mkdirSync(join(root, 'gradle'))
  symlinkSync(outside, join(root, 'gradle/wrapper'))
  assert.deepEqual(stackOf(readProject(root)), [])
})

test('o repositório vem da configuração do git, também numa cópia de trabalho', t => {
  const root = folder(t, { '.git/config': '[core]\n\tbare = false\n[remote "origin"]\n\turl = git@github.com:exemplo/loja.git\n[branch "main"]\n\tremote = origin\n', '.git/worktrees/b/commondir': '../..\n' })
  const copy = folder(t, { '.git': 'gitdir: ' + join(root, '.git/worktrees/b') + '\n' }), other = folder(t, { '.git/config': '[remote "origin"]\n\turl = https://git.exemplo.com/time/loja.git\n' })
  assert.deepEqual([repoOf(root), repoOf(copy), repoOf(other), repoOf(folder(t, {}))], ['exemplo/loja', 'exemplo/loja', undefined, undefined])
})
