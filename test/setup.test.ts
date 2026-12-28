import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
const execFileAsync = promisify(execFile)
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
import { digest, secret, serve } from '../src/common.ts'
import { createRelay } from '../src/relay.ts'

test('detectEnvironment identifica Termux, Linux e macOS', () => {
  assert.equal(detectEnvironment({ TERMUX_VERSION: '0.118.1' }, 'linux'), 'termux')
  assert.equal(detectEnvironment({ PREFIX: '/data/data/com.termux/files/usr' }, 'linux'), 'termux')
  assert.equal(detectEnvironment({}, 'linux'), 'linux')
  assert.equal(detectEnvironment({}, 'darwin'), 'macos')
})

test('slugifyId normaliza acentos e caracteres inválidos', () => {
  assert.equal(slugifyId('Celular (Termux)!'), 'celular-termux')
  assert.equal(slugifyId('Notebook_PC'), 'notebook_pc')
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
    relayUrl: 'https://otg.exemplo.com/',
    token: 'tok_abc',
    databasePath: '/data/data/com.termux/files/home/.local/share/project-otg/termux.sqlite',
    port: 8788,
    hasClaude: false,
    projects: [{ id: 'home', name: 'Home', cwd: '/data/data/com.termux/files/home' }],
  })
  assert.equal(cfg.id, 'termux')
  assert.equal(cfg.relay.url, 'https://otg.exemplo.com')
  assert.equal(cfg.claudeHooks, false)
})

test('parseSetupArgs aceita múltiplas flags e valida valores ausentes', () => {
  const parsed = parseSetupArgs([
    '--id', 'vps-dev',
    '--name', 'VPS de desenvolvimento',
    '--relay', 'https://otg.exemplo.com',
    '--token-stdin',
    '--dir', '/tmp/a',
    '--dir', '/tmp/b',
    '--port', '8790',
    '--no-service',
  ])
  assert.equal(parsed.id, 'vps-dev')
  assert.equal(parsed.name, 'VPS de desenvolvimento')
  assert.equal(parsed.port, 8790)
  assert.equal(parsed.stdin, 'token')
  assert.deepEqual(parsed.dirs, ['/tmp/a', '/tmp/b'])
  assert.equal(parsed.noService, true)
  assert.throws(() => parseSetupArgs(['--id']), /Faltou o valor/)
  // A secret has no option with a value: any user of the machine reads the list of processes.
  for (const args of [['--token', 'segredo-inventado'], ['--token=segredo-inventado'], ['--enroll', 'segredo-inventado']]) assert.throws(() => parseSetupArgs(args), (error: Error) => /não vão na linha de comando/.test(error.message) && !error.message.includes('segredo-inventado'))
})

test('renderers de systemd e Termux geram scripts válidos', () => {
  const unit = renderSystemdUnit({
    hostId: 'vps-dev',
    repoDir: '/home/user/project-otg',
    nodeBin: '/usr/bin/node',
    configPath: '/home/user/.config/project-otg/host.json',
    pathEnv: '/usr/bin:/bin',
  })
  assert.match(unit, /Description=Project OTG Host \(vps-dev\)/)
  assert.match(unit, /ExecStart=\/usr\/bin\/node \/home\/user\/project-otg\/src\/main\.ts host \/home\/user\/\.config\/project-otg\/host\.json/)

  // sudo only passes when the owner accepted one of the two permissions.
  assert.match(unit, /^NoNewPrivileges=yes$/m)
  assert.doesNotMatch(renderSystemdUnit({ hostId: 'vps-dev', repoDir: '/r', nodeBin: '/n', configPath: '/c', pathEnv: '/bin', sudo: true }), /NoNewPrivileges/)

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
    logFile: '/data/data/com.termux/files/home/.local/share/project-otg/termux.log',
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
      '--relay', 'https://otg.exemplo.com',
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
    assert.equal(saved.relay.url, 'https://otg.exemplo.com')
    assert.ok(typeof saved.relay.token === 'string' && saved.relay.token.length >= 20)
    assert.match(output, new RegExp(digest(saved.relay.token)))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('CLI setup resgata OTG_ENROLL_CODE no relay, grava host.json chmod 600 e não imprime token em claro', async () => {
  const salt = 'otg-e2e-enroll'
  const password = secret()
  let savedHash = ''
  const relayHandler = createRelay(
    { termux: digest(secret()) },
    { poll: 50, job: 500, online: 500 },
    { salt, hash: scryptSync(password, salt, 32).toString('hex') },
    undefined,
    (_hostId, hash) => { savedHash = hash; return true },
  )
  const server = serve({ bind: '127.0.0.1', port: 0, web: false }, relayHandler)
  const root = mkdtempSync(join(tmpdir(), 'otg-setup-enroll-'))
  try {
    await once(server, 'listening')
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

    const loginRes = await fetch(`${baseUrl}/v1/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    })
    const { token: webToken } = await loginRes.json() as { token: string }
    await fetch(`${baseUrl}/v1/elevate`, { method: 'POST', headers: { Authorization: `Bearer ${webToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) })
    const enrollRes = await fetch(`${baseUrl}/v1/hosts/termux/enrollment`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${webToken}` },
    })
    assert.equal(enrollRes.status, 200)
    const { code } = await enrollRes.json() as { code: string }

    const workDir = join(root, 'projetos')
    const configPath = join(root, 'config', 'host.json')
    const dbPath = join(root, 'data', 'termux.sqlite')
    mkdirSync(workDir, { recursive: true })

    const { stdout: output } = await execFileAsync(process.execPath, [
      join(process.cwd(), 'src', 'main.ts'),
      'setup',
      '--id', 'termux',
      '--name', 'Celular (Termux)',
      '--relay', baseUrl,
      '--dir', workDir,
      '--config', configPath,
      '--database', dbPath,
      '--no-service',
    ], {
      env: {
        HOME: root,
        PATH: '/usr/bin:/bin',
        TERMUX_VERSION: '0.118.1',
        OTG_ENROLL_CODE: code,
      },
      encoding: 'utf8',
    })

    const saved = JSON.parse(readFileSync(configPath, 'utf8'))
    assert.equal(statSync(configPath).mode & 0o777, 0o600)
    assert.equal(digest(saved.relay.token), savedHash)
    assert.ok(!output.includes(saved.relay.token), 'Token definitivo nunca deve ser impresso em stdout')
    assert.match(output, /Ativação concluída!/)
  } finally {
    rmSync(root, { recursive: true, force: true })
    if (server.listening) {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
  }
})

test('com o Claude no PC, o setup mostra como ligar o terminal e não mexe na configuração do Claude', () => {
  const root = mkdtempSync(join(tmpdir(), 'otg-setup-hook-'))
  try {
    const bin = join(root, 'bin'), configPath = join(root, 'minha config', 'host.json'), hook = join(root, 'minha config', 'otg-claude-hook.json')
    mkdirSync(bin)
    writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "2.1.0 (Claude Code)"\n', { mode: 0o755 })
    const env = { HOME: root, PATH: `${bin}:/usr/bin:/bin` }
    const output = execFileSync(process.execPath, [join(process.cwd(), 'src', 'main.ts'), 'setup', '--id', 'casa', '--relay', 'https://otg.example.com', '--dir', root,
      '--config', configPath, '--database', join(root, 'casa.sqlite'), '--no-service'], { env, encoding: 'utf8' })
    const step = /1\. node (.+)/.exec(output)![1]
    assert.match(output, /2\. claude --settings '.*otg-claude-hook\.json'/)
    assert.ok(!existsSync(join(root, '.claude')), 'a configuração do Claude é do dono')
    // The line printed is the one that works, also with a space in the folder.
    execFileSync('/bin/sh', ['-c', `"${process.execPath}" ${step}`], { env })
    assert.ok(JSON.parse(readFileSync(hook, 'utf8')).hooks.PermissionRequest)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
