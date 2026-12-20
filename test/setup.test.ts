import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  buildHostConfig,
  detectEnvironment,
  discoverProjects,
  parseSetupArgs,
  renderHostRunnerScript,
  renderSystemdUnit,
  renderTermuxServiceRun,
  slugifyId,
} from '../src/setup.ts'
import { digest } from '../src/common.ts'

test('detectEnvironment identifica Termux, Linux e macOS', () => {
  assert.equal(detectEnvironment({ TERMUX_VERSION: '0.118.1' }, 'linux'), 'termux')
  assert.equal(detectEnvironment({ PREFIX: '/data/data/com.termux/files/usr' }, 'linux'), 'termux')
  assert.equal(detectEnvironment({}, 'linux'), 'linux')
  assert.equal(detectEnvironment({}, 'darwin'), 'macos')
})

test('slugifyId normaliza acentos e caracteres inválidos', () => {
  assert.equal(slugifyId('Celular (Termux)!'), 'celular-termux')
  assert.equal(slugifyId('Trabalho_PC'), 'trabalho_pc')
  assert.equal(slugifyId('   !!!   ', 'padrao'), 'padrao')
})

test('discoverProjects detecta repositórios em ~/dev e faz fallback para $HOME', () => {
  const root = mkdtempSync(join(tmpdir(), 'otg-setup-proj-'))
  try {
    // Sem pasta dev -> fallback para home
    const emptyProjects = discoverProjects([], root)
    assert.equal(emptyProjects.length, 1)
    assert.equal(emptyProjects[0].id, 'home')
    assert.equal(emptyProjects[0].cwd, root)

    // Com ~/dev e um repo git
    const devDir = join(root, 'dev')
    const repoDir = join(devDir, 'meu-app')
    mkdirSync(join(repoDir, '.git'), { recursive: true })
    const found = discoverProjects([], root)
    assert.ok(found.some(p => p.id === 'meu-app' && p.cwd === repoDir))
    assert.ok(found.some(p => p.id === 'dev' && p.cwd === devDir))

    // Diretórios explícitos sobrescrevem auto-descoberta
    const explicit = discoverProjects([repoDir], root)
    assert.equal(explicit.length, 1)
    assert.equal(explicit[0].cwd, repoDir)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('buildHostConfig desativa claudeHooks quando claude não está instalado (ex: Termux)', () => {
  const cfg = buildHostConfig({
    hostId: 'termux',
    hostName: 'Celular (Termux)',
    relayUrl: 'https://projetos.gustavolara.pro/',
    token: 'tok_abc',
    databasePath: '/data/data/com.termux/files/home/.local/share/project-otg/termux.sqlite',
    port: 8788,
    hasClaude: false,
    projects: [{ id: 'home', name: 'Home', cwd: '/data/data/com.termux/files/home' }],
  })
  assert.equal(cfg.id, 'termux')
  assert.equal(cfg.relay.url, 'https://projetos.gustavolara.pro')
  assert.equal(cfg.claudeHooks, false)
})

test('parseSetupArgs aceita múltiplas flags e valida valores ausentes', () => {
  const parsed = parseSetupArgs([
    '--id', 'trabalho',
    '--name', 'PC Trabalho',
    '--relay', 'https://projetos.gustavolara.pro',
    '--token', 'segredo',
    '--dir', '/tmp/a',
    '--dir', '/tmp/b',
    '--port', '8790',
    '--no-service',
  ])
  assert.equal(parsed.id, 'trabalho')
  assert.equal(parsed.name, 'PC Trabalho')
  assert.equal(parsed.port, 8790)
  assert.deepEqual(parsed.dirs, ['/tmp/a', '/tmp/b'])
  assert.equal(parsed.noService, true)
  assert.throws(() => parseSetupArgs(['--id']), /Faltou o valor/)
})

test('renderers de systemd e Termux geram scripts válidos', () => {
  const unit = renderSystemdUnit({
    hostId: 'trabalho',
    repoDir: '/home/user/project-otg',
    nodeBin: '/usr/bin/node',
    configPath: '/home/user/.config/project-otg/host.json',
    pathEnv: '/usr/bin:/bin',
  })
  assert.match(unit, /Description=Project OTG Host \(trabalho\)/)
  assert.match(unit, /ExecStart=\/usr\/bin\/node \/home\/user\/project-otg\/src\/main\.ts host \/home\/user\/\.config\/project-otg\/host\.json/)

  const runner = renderHostRunnerScript({
    repoDir: '/data/data/com.termux/files/home/project-otg',
    nodeBin: '/data/data/com.termux/files/usr/bin/node',
    configPath: '/data/data/com.termux/files/home/.config/project-otg/host.json',
    logFile: '/data/data/com.termux/files/home/.local/share/project-otg/termux.log',
    pidFile: '/data/data/com.termux/files/home/.local/share/project-otg/termux.pid',
    pathEnv: '/data/data/com.termux/files/usr/bin',
    isTermux: true,
  })
  assert.match(runner, /termux-wake-lock/)
  assert.match(runner, /start\|stop\|restart\|status\|logs\|fg/)

  const svRun = renderTermuxServiceRun({
    repoDir: '/data/data/com.termux/files/home/project-otg',
    nodeBin: '/data/data/com.termux/files/usr/bin/node',
    configPath: '/data/data/com.termux/files/home/.config/project-otg/host.json',
    pathEnv: '/data/data/com.termux/files/usr/bin',
  })
  assert.match(svRun, /^#!\/data\/data\/com\.termux\/files\/usr\/bin\/sh/)
})

test('CLI setup gera host.json chmod 600 para Termux somente com agy (sem claude)', () => {
  const root = mkdtempSync(join(tmpdir(), 'otg-setup-cli-'))
  try {
    const fakeBin = join(root, 'bin')
    const workDir = join(root, 'projetos')
    const configPath = join(root, 'config', 'host.json')
    const dbPath = join(root, 'data', 'termux.sqlite')
    mkdirSync(fakeBin, { recursive: true })
    mkdirSync(workDir, { recursive: true })

    // Simula ambiente Termux onde só existe `agy` (e não existe `claude`)
    const agyScript = join(fakeBin, 'agy')
    writeFileSync(agyScript, '#!/usr/bin/env sh\necho "antigravity 1.6.0"\n', { mode: 0o755 })
    chmodSync(agyScript, 0o755)

    const output = execFileSync(process.execPath, [
      join(process.cwd(), 'src', 'main.ts'),
      'setup',
      '--id', 'termux',
      '--name', 'Celular (Termux)',
      '--relay', 'https://projetos.gustavolara.pro',
      '--dir', workDir,
      '--config', configPath,
      '--database', dbPath,
      '--no-service',
    ], {
      env: {
        HOME: root,
        PATH: `${fakeBin}:/usr/bin:/bin`,
        TERMUX_VERSION: '0.118.1',
      },
      encoding: 'utf8',
    })

    assert.match(output, /Project OTG configurado \(termux\)/)
    assert.match(output, /Antigravity \(AGY\): disponível/)
    assert.match(output, /Claude Code: não instalado/)

    const mode = statSync(configPath).mode & 0o777
    assert.equal(mode, 0o600)

    const saved = JSON.parse(readFileSync(configPath, 'utf8'))
    assert.equal(saved.id, 'termux')
    assert.equal(saved.name, 'Celular (Termux)')
    assert.equal(saved.claudeHooks, false)
    assert.equal(saved.relay.url, 'https://projetos.gustavolara.pro')
    assert.ok(typeof saved.relay.token === 'string' && saved.relay.token.length >= 20)
    assert.match(output, new RegExp(digest(saved.relay.token)))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
