import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { REPO } from './world.ts'

/**
 * Whoever installs this is not the author: no address of a real installation may come back as default, example or test.
 * Every address with a scheme or between quotes has to be here. A new one either is a public service, and goes to SERVICES, or becomes exemplo.com.
 */
const EXAMPLES = ['exemplo.com', 'exemplo.com.br', 'exemplo', 'example.com', 'example', 'example.org', 'example.net', 'test', 'invalid', 'local', 'localhost', 'internal']
/** Invented names that older tests already use. No new one enters: use exemplo.com. */
const INVENTED = ['meudominio.com', 'meusite.com.br', 'projeto.com', 'no-ar.com', 'externo.com', 'outro.com', 'provedor.com', 'seudominio.com', 'bad.com', 'a.com', 'c.com', 'h.com', 'x.com', 'x.y',
  // a key of git, a field and an operation of the contract, not addresses
  'github.com.helper', 'gitlab.com.helper', 'project.dev', 'dev.site']
const SERVICES = [
  // where the repositories are, and who publishes glab
  'gitlab.com',
  // agents and models
  'claude.ai', 'claude.com', 'anthropic.com', 'chatgpt.com', 'openai.com', 'antigravity.google', 'google.com', 'googleapis.com', 'google.dev', 'huggingface.co',
  // the Google Drive: the names Google gives to an app, and who publishes rclone
  'apps.googleusercontent.com', 'rclone.org',
  // code, packages and what they know of each version
  'github.com', 'githubusercontent.com', 'nodejs.org', 'npmjs.org', 'yarnpkg.com', 'pypi.org', 'python.org', 'pythonhosted.org', 'crates.io', 'rubygems.org', 'packagist.org', 'pub.dev', 'dartlang.org', 'golang.org',
  'postgresql.org', 'debian.org', 'samba.org',
  'apache.org', 'maven.org', 'gradle.org', 'spring.io', 'sonatype.org', 'sonatype.com', 'jitpack.io', 'nuget.org', 'sdkman.io', 'docker.io', 'docker.com', 'deps.dev', 'osv.dev', 'endoflife.date', 'hex.pm', 'bun.sh', 'bun.com',
  // where apps and libraries are published, and what people write as the site of a repository
  'itch.io', 'npmjs.com', 'discord.gg', 'exemplo.github.io',
  // documentation, licenses and formats
  'gnu.org', 'fsf.org', 'creativecommons.org', 'w3.org', 'whatwg.org', 'rfc-editor.org', 'freedesktop.org', 'microsoft.com', 'android.com', 'caddyserver.com', 'shadcn.com', 'f-droid.org', 'conventionalcommits.org',
  // providers the panel talks to
  'cloudflare.com', 'hostinger.com', 'magalu.cloud', 'amazonaws.com', 'aws.amazon.com', 'management.azure.com', 'login.microsoftonline.com', 'blob.storage.azure.net', 'blob.core.windows.net', 'iam.gserviceaccount.com', 'android.googleapis.com', 'tailscale.com',
  // compared in docs/v3
  'portainer.io', 'ubuntu.com', 'readthedocs.io', 'google.github.io', 'jdx.dev', 'i18next.com', 'lingui.dev', 'about.google',
]
/** Where this project lives is the only address of the author, and only where somebody has to download or read it. */
const HOME = ['scripts/instalar.sh', 'README.md', 'SECURITY.md', 'docs/instalacao.md', 'docs/instalar-em-um-computador.md', 'webapp/src/features/guide/UpdateNotice.tsx']
/** android/ has its own list, checked by its build. The rest is binary, generated or a list of passwords. */
const SKIP = /^android\/|(^|\/)bun\.lock$|common-passwords|\.(png|svg|ico|jpe?g|webp|woff2?|jar|gz|wav|onnx)$/

const known = new Set([...EXAMPLES, ...INVENTED, ...SERVICES])
const accepted = (host: string) => { const parts = host.split('.'); return !host.includes('.') || /^[\d.]+$/.test(host) || parts.some((_, at) => known.has(parts.slice(at).join('.'))) }
const TLD = '(?:com\\.br|com|pro|net|org|io|app|dev|br|me|cloud|online|site|tech|xyz)'
const hosts = (text: string) => [
  ...[...text.matchAll(/https?:\/\/(?:[^\s/@'"`<>]*@)?([a-z0-9.-]+)/gi)].map(match => match[1]),
  ...[...text.matchAll(new RegExp('[\'"`@ ]((?:[a-z0-9-]+\\.)+' + TLD + ')(?=[\'"`/:])', 'gi'))].map(match => match[1]),
].map(host => host!.toLowerCase().replace(/^[.-]+|\.+$/g, ''))
/** Addresses of the public internet. The ones reserved for documentation, private or local are free. */
const realAddress = (ip: string) => {
  const [a, b, c] = ip.split('.').map(Number) as [number, number, number]
  if (ip.split('.').some(part => Number(part) > 255)) return false
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19)) || (a === 100 && b >= 64 && b <= 127)
    || [a, b, c].join('.') === '192.0.2' || [a, b, c].join('.') === '198.51.100' || [a, b, c].join('.') === '203.0.113' || ['1.2.3.4', '1.1.1.1', '8.8.8.8'].includes(ip))
}
const files = () => execFileSync('git', ['-C', REPO, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter(name => name && !SKIP.test(name) && existsSync(join(REPO, name)))
const inGit = existsSync(join(REPO, '.git'))

test('nenhum domínio nem IP de uma instalação de verdade aparece no repositório', { skip: !inGit && 'só no git' }, () => {
  const found = files().flatMap(name => {
    const text = readFileSync(join(REPO, name), 'utf8')
    return [...hosts(text).filter(host => !accepted(host)), ...[...text.matchAll(/(?<![\d.,-])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g)].map(match => match[0]).filter(realAddress)].map(item => name + ': ' + item)
  })
  assert.deepEqual([...new Set(found)], [], 'use exemplo.com e 203.0.113.10, ou ponha o serviço público na lista deste teste')
})

test('o endereço do repositório só aparece onde alguém precisa baixar ou ler o código', { skip: !inGit && 'só no git' }, () => {
  const owner = /^REPO=([\w-]+)\//m.exec(readFileSync(join(REPO, 'scripts/instalar.sh'), 'utf8'))![1]!
  assert.deepEqual(files().filter(name => !HOME.includes(name) && readFileSync(join(REPO, name), 'utf8').toLowerCase().includes(owner.toLowerCase())), [])
})

test('o código dos apps Android fica no pacote do projeto, sem nome nem domínio de quem o escreveu', { skip: !inGit && 'só no git' }, () => {
  const sources = execFileSync('git', ['-C', REPO, 'ls-files', '-z', '--', 'android/**/*.java', 'android/**/*.kt'], { encoding: 'utf8' }).split('\0').filter(name => name && existsSync(join(REPO, name)))
  assert.ok(sources.length > 50)
  assert.deepEqual(sources.filter(name => !/^package otg(\.\w+)*;?$/m.test(readFileSync(join(REPO, name), 'utf8'))), [])
  assert.match(readFileSync(join(REPO, 'android/gl-updater/build.gradle.kts'), 'utf8'), /^ {4}namespace = "otg\./m)
})

test('um clone novo ignora o que a documentação manda criar: cópias do banco e do estado, chaves e telas', () => {
  // A repository of its own, without the rules that only exist in this machine.
  const folder = mkdtempSync(join(tmpdir(), 'otg-ignorar-'))
  try {
    execFileSync('git', ['init', '-q', folder]); writeFileSync(join(folder, '.gitignore'), readFileSync(join(REPO, '.gitignore')))
    const wanted = ['banco.dump', 'estado.tar', 'secret.key', 'otg-antes-v3/relay.json', 'otg-antes-20261227-101010/dados/casa.sqlite', 'otg-depois-20261227-101010/versao', 'deploy/backups/antes-1-estado.tar', 'deploy/.env', '.otg-prints/a.png', 'fotos-onda5/a.png', 'package-lock.json', 'docs/v3/seguranca.md']
    const ran = spawnSync('git', ['-C', folder, '-c', 'core.excludesFile=/dev/null', 'check-ignore', '--no-index', ...wanted], { encoding: 'utf8' })
    assert.deepEqual(ran.stdout.trim().split('\n'), wanted)
  } finally { rmSync(folder, { recursive: true, force: true }) }
})

test('a conferência pega um domínio e um IP de verdade', () => {
  // Put together here: written whole, the first test would find them in this file.
  const real = ['lojareal', 'pro'].join('.'), other = ['outra-loja', 'com', 'br'].join('.'), ip = [45, 67, 89, 10].join('.')
  assert.deepEqual(hosts(`curl https://painel.${real}/instalar.sh '${other}' https://otg.exemplo.com "api.github.com"`).filter(host => !accepted(host)), ['painel.' + real, other])
  assert.ok(!accepted('meu' + 'exemplo.com') && !accepted('exemplo.com.' + real))
  assert.deepEqual(['203.0.113.10', '10.0.0.1', '172.20.0.2', ip].filter(realAddress), [ip])
})
