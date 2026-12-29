import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID, scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { digest, type Data } from '../../src/common.ts'
import { Store } from '../../src/store.ts'
import { pretendAgy, until } from '../host-app.ts'
import { REPO } from '../install/world.ts'
import { database, skip as withoutPostgres } from '../kanban/support.ts'
import { freePort } from '../ports.ts'

const tagged = (() => { try { execFileSync('git', ['-C', REPO, 'rev-parse', '-q', '--verify', 'v0.3.1^{commit}'], { stdio: 'pipe' }); return true } catch { return false } })()
/** Asked after startPostgres(): only then it is known whether there is one. */
export const missing = () => withoutPostgres || (!tagged && 'falta a tag v0.3.1 neste git')
export const PASSWORD = 'senha do painel antigo'
export type Version = 'nova' | '0.3.1'

/** The code of the tag, taken from git to a folder of its own: what version 0.3.1 answers is always asked to it, and never written by hand. */
export function takeOut(folder: string): string {
  mkdirSync(folder)
  execFileSync('sh', ['-c', 'git -C "$1" archive v0.3.1 | tar -xf - -C "$2"', 'sh', REPO, folder])
  symlinkSync(join(REPO, 'node_modules'), join(folder, 'node_modules'))
  return folder
}

/** The relay and the host of any version, each one a process, always over the same database and the same folders. agents: with a pretend Antigravity that answers. */
export async function world({ agents = false } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'otg-volta-')), state = join(base, 'estado'), file = join(base, 'relay.json'), project = join(base, 'projeto'), url = await database()
  for (const folder of [state, project]) mkdirSync(folder)
  const before = takeOut(join(base, 'v0.3.1'))
  const port = await freePort(), salt = 'sal-de-teste'
  writeFileSync(file, JSON.stringify({ bind: '127.0.0.1', port, web: false, hosts: { notebook: digest('maquina') }, webPassword: { salt, hash: scryptSync(PASSWORD, salt, 32).toString('hex') } }), { mode: 0o600 })
  writeFileSync(join(state, 'devices.json'), JSON.stringify({ notebook: [digest('fone')] }), { mode: 0o600 })
  writeFileSync(join(state, 'access.json'), JSON.stringify({ owners: [digest('fone')] }), { mode: 0o600 })
  const main = (version: Version) => join(version === 'nova' ? REPO : before, 'src/main.ts'), running: Partial<Record<'relay' | 'host', { stop(): Promise<void> }>> = {}
  async function start(mode: 'relay' | 'host', version: Version, config: string, env: Record<string, string>, ready: string) {
    await running[mode]?.stop()
    const child = spawn(process.execPath, [main(version), mode, config], { env: { PATH: process.env.PATH, HOME: base, OTG_RESOURCES: 'off', ...env }, stdio: 'pipe' })
    let output = ''
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', text => { output += text })
    const ended = once(child, 'close')
    running[mode] = { async stop() { if (child.exitCode === null) child.kill(); await ended } }
    await until(() => { assert.equal(child.exitCode, null, output); return output.includes(ready) }, 30_000)
  }
  /** It finds no agent and no tool of this computer: only the pretend one, when the test asks for it. */
  const machine = join(base, 'host.json'), tools = join(base, 'bin')
  mkdirSync(tools)
  for (const name of ['claude', 'codex', 'agy', 'systemctl', 'systemd-run', 'docker', 'podman', 'sudo', 'crontab', 'tmux', 'avahi-publish-service']) writeFileSync(join(tools, name), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
  // Who is asked whether a conversation finished says that it did.
  writeFileSync(join(tools, 'claude'), '#!/bin/sh\ncase "$*" in *--json-schema*) echo \'{"structured_output":{"finished":true,"certain":true,"missing":[]}}\'; exit 0;; esac\nexit 1\n', { mode: 0o700 })
  if (agents) {
    pretendAgy(tools)
    // A repository, because the board only has cards of repositories.
    writeFileSync(join(project, 'leia.md'), 'antes\n')
    for (const args of [['init', '-q', '-b', 'main'], ['remote', 'add', 'origin', 'https://github.com/exemplo/app.git'], ['config', 'user.name', 'Teste'], ['config', 'user.email', 'teste@exemplo.com'], ['add', 'leia.md'], ['commit', '-q', '-m', 'início']]) execFileSync('git', ['-C', project, ...args], { stdio: 'pipe' })
  }
  const address = 'http://127.0.0.1:' + port
  return {
    state, base, tools, address, machine: 'maquina',
    stop: () => running.relay?.stop(),
    start: (version: Version) => start('relay', version, file, { OTG_STATE_DIR: state, OTG_KANBAN_DATABASE_URL: url }, 'Intermediador OTG disponível.'),
    async host(version: Version) {
      const local = await freePort()
      writeFileSync(machine, JSON.stringify({ id: 'notebook', name: 'notebook', bind: '127.0.0.1', port: local, web: false, usage: false, versions: false, database: join(base, 'host.sqlite'), projects: agents ? [{ id: 'otg', name: 'OTG', cwd: project }] : [], relay: { url: address, token: 'maquina' } }), { mode: 0o600 })
      // The app of before knows how to answer a request, and that is what is compared.
      if (version === 'nova') { const store = new Store(join(base, 'host.sqlite')); store.configure('permissions', 'ask'); store.close() }
      await start('host', version, machine, { PATH: tools + ':' + process.env.PATH }, 'PC conectado ao intermediador.')
      return 'http://127.0.0.1:' + local
    },
    code: (version: Version) => /pareamento: ([0-9A-F]{12})/.exec(execFileSync(process.execPath, [main(version), 'pair', machine], { env: { PATH: process.env.PATH, HOME: base }, encoding: 'utf8' }))![1],
    async call(method: string, path: string, token = '', body?: Data) {
      const answer = await fetch(address + path, { method, headers: { Connection: 'close', 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID(), ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body && JSON.stringify(body) })
      return { status: answer.status, body: await answer.json() as Data }
    },
    async close() { await running.host?.stop(); await running.relay?.stop(); rmSync(base, { recursive: true, force: true }) },
  }
}
export type World = Awaited<ReturnType<typeof world>>
