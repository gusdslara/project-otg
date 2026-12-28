import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { cliCommand, isHost, quote, sshCliCommand, sshCommand, type Command, type SshPlace, type Talk } from '../shared/commands.ts'
import { temporaryFolder } from './temporary.ts'

const place: SshPlace = { user: 'ana', address: '203.0.113.10', port: 22 }
const ID = '0f3a7c52-1111-4222-8333-444455556666'
const said = (made: Command) => { assert.ok('command' in made, JSON.stringify(made)); return made.command }
const refused = (made: Command) => { assert.ok('why' in made, JSON.stringify(made)); return made.why.text }

test('cada CLI continua a mesma conversa pelo id, na pasta dela', () => {
  const at = (agent: string) => said(cliCommand({ agent, path: '/home/ana/loja', id: ID }))
  assert.equal(at('claude'), 'cd /home/ana/loja && claude --resume ' + ID)
  assert.equal(at('codex'), 'cd /home/ana/loja && codex resume ' + ID)
  assert.equal(at('antigravity'), 'cd /home/ana/loja && agy --conversation ' + ID)
  assert.equal(said(cliCommand({ agent: 'antigravity', path: '/home/ana/loja' })), 'cd /home/ana/loja && agy', 'sem id, uma nova')
  assert.equal(said(sshCommand(place)), 'ssh ana@203.0.113.10')
  assert.equal(said(sshCommand({ ...place, port: 8022 })), 'ssh -p 8022 ana@203.0.113.10')
  assert.equal(said(sshCommand({ ...place, address: '2001:db8::7' })), 'ssh ana@2001:db8::7')
})

test('o que a máquina informa e não serve vira um motivo, nunca um comando', () => {
  for (const address of ['-oProxyCommand=id', 'a b', 'a;id', '$(id)', 'x\nid', '', '.exemplo.com', 'a@b']) assert.ok('why' in sshCommand({ ...place, address }), address)
  for (const user of ['-l', 'ana;id', 'a b', '$(id)', 'ana\nid', 'ana@x', '']) assert.ok('why' in sshCommand({ ...place, user }), user)
  for (const port of [0, -1, 65536, 1.5, Number.NaN, '22;id' as unknown as number]) assert.ok('why' in sshCommand({ ...place, port }), String(port))
  assert.match(refused(sshCommand({ ...place, port: undefined })), /porta/)
  assert.match(refused(sshCommand({ user: 'ana', port: 22 })), /endereço conhecido/)
  for (const id of ['--dangerously-skip-permissions', '-r', 'a b', 'a;id', '$(id)', 'x\nid', '`id`', "a'b"]) assert.ok('why' in cliCommand({ agent: 'claude', path: '/x', id }), id)
  for (const path of ['relativa', '-x', '~/x', '/a\nid', '/a\rid', '/a\\b', '/a\x1b[2J', '/a\u{202e}b', '']) assert.ok('why' in cliCommand({ agent: 'claude', path }), JSON.stringify(path))
  assert.ok('why' in cliCommand({ agent: 'outro', path: '/x' }))
  assert.ok('why' in sshCliCommand(place, { agent: 'claude', path: 'x' }))
  assert.equal(isHost('fe80::1%eth0'), false)
})

/** What crosses two shells has nothing for any of them to read, installed here or not: this also holds for PowerShell and cmd, which do not run in this suite. */
const SEALED = /^ssh -t (?:-p \d+ )?[a-z0-9_]+@[0-9.]+ "echo ([A-Za-z0-9+/]+={0,2})\|base64 -d\|sh"$/
test('por ssh, nada do que a máquina informa fica à vista de um shell: vai codificado, e a pasta só volta a ser texto num sh', () => {
  for (const name of [...HOSTILE, '"; touch INVADIU; "', '日本 €']) {
    const path = '/home/ana/' + name, [, code] = SEALED.exec(said(sshCliCommand(place, { agent: 'claude', path, id: ID, busy: "L'IA $(touch INVADIU)" }))) ?? []
    assert.ok(code, name)
    assert.ok(Buffer.from(code, 'base64').toString('utf8').includes(' OTG_PASTA=' + quote(path) + ' '), name)
  }
  assert.match(said(cliCommand({ agent: 'claude', path: '/x', busy: 'a' })), / read OTG_ENTER /, 'no fish, _ não se grava')
  assert.ok('why' in cliCommand({ agent: 'claude', path: '/a' + String.fromCharCode(0xd800) }), 'metade de um caractere não atravessa a codificação')
})

/** A machine to enter: an ssh that does as sshd does (the words joined, given to the shell of the person, in a terminal with -t) and the CLIs in a folder that only the profile puts in the PATH. */
function world() {
  const path = temporaryFolder('otg-cmd-'), bin = join(path, 'bin'), home = join(path, 'casa'), own = join(home, '.local/bin')
  for (const folder of [bin, own]) mkdirSync(folder, { recursive: true })
  const program = (folder: string, name: string, text: string) => writeFileSync(join(folder, name), '#!/bin/sh\n' + text + '\n', { mode: 0o755 })
  program(bin, 'ssh', 'tty=no; port=22; while [ $# -gt 0 ]; do case "$1" in -t) tty=yes; shift;; -p) port=$2; shift 2;; -*) exit 90;; *) break;; esac; done\nprintf "%s\\n" "$tty $port $1" >> "$HOME/ssh"; shift\n[ $# -eq 0 ] && exit 0\nexport SHELL="$REMOTE"\n[ $tty = yes ] && exec script -qec "$*" /dev/null\nexec "$SHELL" -c "$*"')
  for (const name of ['claude', 'codex', 'agy']) program(own, name, 'printf "%s\\0" "' + name + '" "$PWD" "$@" > "$HOME/ouvido"; [ -t 0 ] && [ -t 1 ] && : > "$HOME/terminal"')
  for (const name of ['.profile', '.zprofile']) writeFileSync(join(home, name), 'PATH="$HOME/.local/bin:$PATH"\n')
  mkdirSync(join(home, '.config/fish'), { recursive: true })
  writeFileSync(join(home, '.config/fish/config.fish'), 'set -gx PATH $HOME/.local/bin $PATH\n')
  /** shell: of who pastes the command; remote: of the person in the machine. */
  const run = (command: string, { shell = 'bash', remote = shell, input = '', own: with_ = '' }: { shell?: string; remote?: string; input?: string; own?: string } = {}) => {
    for (const name of ['ouvido', 'terminal']) rmSync(join(home, name), { force: true })
    const [file, other] = [shell, remote].map(name => execFileSync('sh', ['-c', 'command -v ' + name], { encoding: 'utf8' }).trim())
    const { status } = spawnSync(file!, ['-c', command], { cwd: path, input, encoding: 'utf8', timeout: 20_000, env: { HOME: home, SHELL: file, REMOTE: other, TERM: 'xterm', PATH: (with_ && with_ + ':') + bin + ':/usr/bin:/bin', LANG: 'C.UTF-8' } })
    const heard = join(home, 'ouvido')
    return { status, terminal: existsSync(join(home, 'terminal')), heard: existsSync(heard) ? readFileSync(heard, 'utf8').split('\0').slice(0, -1) : undefined }
  }
  return { path, home, own, run, ssh: () => readFileSync(join(home, 'ssh'), 'utf8').trim().split('\n') }
}
const has = (name: string) => spawnSync('sh', ['-c', 'command -v ' + name]).status === 0
const SHELLS = ['bash', 'dash', 'zsh', 'fish'], shells = SHELLS.filter(has), lacking = SHELLS.filter(name => !has(name))
/** The terminal of ssh -t is imitated with the script of util-linux. */
const skip = /util-linux/.test(spawnSync('script', ['--version'], { encoding: 'utf8' }).stdout ?? '') ? false : 'falta o script do util-linux, que imita o terminal do ssh'
const without = (t: { diagnostic(text: string): void }) => { if (lacking.length) t.diagnostic('SEM PROVA, por não estarem instalados: ' + lacking.join(', ')) }
const HOSTILE = ["com 'aspas' e \"duplas\"", 'com espaço', '$(touch INVADIU)', '`touch INVADIU`', 'a; touch INVADIU', 'a && touch INVADIU #', '(touch INVADIU)', "a'; touch INVADIU; '", "'(touch INVADIU)'", '$HOME', '*', "'", "';touch INVADIU;'", '-n', 'ação é ç', '{a,b}', '!!', '%s', '~']

test('num shell de verdade, a pasta com qualquer sinal chega inteira e nada além da CLI roda, qualquer que seja o shell de cada ponta', { skip }, t => {
  without(t)
  const w = world()
  for (const name of HOSTILE) {
    const folder = join(w.home, name)
    mkdirSync(folder, { recursive: true })
    const talk: Talk = { agent: 'claude', path: folder, id: ID }
    for (const shell of shells) {
      assert.deepEqual(w.run(said(cliCommand(talk)), { shell, own: w.own }).heard, ['claude', folder, '--resume', ID], shell + ': ' + name)
      for (const remote of shells) {
        const { heard, terminal } = w.run(said(sshCliCommand(place, talk)), { shell, remote })
        assert.deepEqual([heard, terminal], [['claude', folder, '--resume', ID], true], 'por ssh, ' + shell + ' aqui e ' + remote + ' lá: ' + name)
      }
    }
    for (const at of [w.path, w.home, folder]) assert.equal(existsSync(join(at, 'INVADIU')), false, name)
  }
  assert.ok(w.ssh().every(line => line === 'yes 22 ana@203.0.113.10'), 'com terminal, senão a CLI não abre')
})

test('por ssh a CLI é achada pelo perfil de quem entra; no Termux, pelo bash e pela porta dele', { skip }, () => {
  const w = world(), talk: Talk = { agent: 'codex', path: w.home, id: ID }, inside = said(cliCommand(talk))
  assert.equal(w.run('ssh -t ana@203.0.113.10 ' + quote(inside)).heard, undefined, 'só o comando não acha a CLI')
  assert.deepEqual(w.run(said(sshCliCommand(place, talk))).heard, ['codex', w.home, 'resume', ID])
  const phone = said(sshCliCommand({ user: 'u0_a123', address: '192.168.0.9', port: 8022, phone: true }, talk))
  assert.deepEqual(w.run(phone).heard, ['codex', w.home, 'resume', ID])
  assert.equal(w.ssh().at(-1), 'yes 8022 u0_a123@192.168.0.9')
  assert.doesNotMatch(phone, /\/bin\/bash|SHELL/)
})

test('com a IA trabalhando, o comando avisa e só segue depois do Enter', { skip }, t => {
  without(t)
  const w = world(), talk: Talk = { agent: 'antigravity', path: w.home, id: ID, busy: "L'IA travaille. $(touch INVADIU) %d" }
  for (const shell of shells) for (const command of [said(sshCliCommand(place, talk)), said(cliCommand(talk))]) {
    assert.equal(w.run(command, { shell, own: w.own }).heard, undefined, shell + ': sem resposta não abre')
    assert.deepEqual(w.run(command, { shell, own: w.own, input: '\n' }).heard, ['agy', w.home, '--conversation', ID], shell)
  }
  assert.equal(existsSync(join(w.home, 'INVADIU')), false)
})
