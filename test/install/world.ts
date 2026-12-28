import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { createHash, scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { type AddressInfo } from 'node:net'
import { arch, tmpdir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from '../../src/common.ts'
import { createRelay } from '../../src/relay.ts'
import { freePort } from '../ports.ts'

export const REPO = fileURLToPath(new URL('../../', import.meta.url))
export const VERSION: string = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).version
export const user = userInfo().username
const sum = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')

/** What a release has, made once for all the tests of a file from the folder as it is. */
export function release() {
  const folder = mkdtempSync(join(tmpdir(), 'otg-release-'))
  execFileSync('sh', [join(REPO, 'scripts/pacote.sh'), folder, '--sujo'], { stdio: 'pipe' })
  return { folder, file: join(folder, `project-otg-${VERSION}.tar.gz`), sum, remove: () => rmSync(folder, { recursive: true, force: true }) }
}

/** The next version, published at its own address: the same content with another number, and what "change" does to it. */
export function publishNext(host: Machine, made: ReturnType<typeof release>, next: string, change: (folder: string) => void = () => {}) {
  const work = mkdtempSync(join(host.base, 'proxima-')), folder = join(work, 'project-otg-' + next), file = 'project-otg-' + next + '.tar.gz'
  execFileSync('tar', ['-xzf', made.file, '-C', work]); renameSync(join(work, 'project-otg-' + VERSION), folder)
  writeFileSync(join(folder, 'VERSAO'), next + '\n'); change(folder)
  execFileSync('tar', ['-czf', join(host.files, file), '-C', work, 'project-otg-' + next])
  writeFileSync(join(host.files, 'SHA256SUMS'), [made.file, join(host.files, file)].map(path => sum(path) + '  ' + path.split('/').at(-1) + '\n').join(''))
  host.mark('versoes-' + next); rmSync(work, { recursive: true })
}

/** A real relay on this machine, with one machine registered and a code for it. */
export async function panel(machine = 'vps-dev') {
  const salt = 'otg-instalar', password = 'uma senha comprida de teste'
  const relay = createRelay({ [machine]: '0'.repeat(64) }, { poll: 200, job: 2000, online: 2000 }, { salt, hash: scryptSync(password, salt, 32).toString('hex') }, undefined, () => true)
  const server = serve({ bind: '127.0.0.1', port: 0, web: false }, relay)
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const call = async (path: string, token?: string, body?: unknown) => (await fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined })).json() as Promise<Record<string, string>>
  const { token } = await call('/v1/login', undefined, { password })
  await call('/v1/elevate', token, { password })
  return {
    url, code: async () => (await call(`/v1/hosts/${machine}/enrollment`, token)).code,
    async close() { server.closeAllConnections(); await new Promise<void>(done => { server.close(() => done()) }) },
  }
}

/** Programs that only touch the folder of the test. Everything that would reach the system is pretended below. */
const REAL = ['sh', 'bash', 'cat', 'grep', 'awk', 'sed', 'tr', 'mkdir', 'chmod', 'ls', 'mv', 'cp', 'rm', 'date', 'tail', 'head', 'wc', 'touch', 'setsid', 'nohup', 'env', 'dirname', 'basename', 'uname', 'mktemp', 'ln', 'cut', 'tar', 'gzip', 'readlink', 'sha256sum', 'id', 'sleep', 'kill', 'ps', 'seq', 'stat', 'git', 'tee', 'printf', 'test', 'true', 'find', 'sort']

export interface Installed { code: number; out: string }
/** A machine of pretend: its own home, its own /etc, and each program that would change the real one replaced. */
export function machine({ systemd = true, termux = false, root = false, node = true, answers }: { systemd?: boolean; termux?: boolean; root?: boolean; node?: boolean; answers?: string } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'otg-maquina-')), home = join(base, 'home'), sys = join(base, 'root'), bin = join(base, 'bin'), state = join(base, 'estado'), files = join(base, 'publicado')
  for (const folder of [home, bin, state, files, join(sys, 'etc/sudoers.d'), join(sys, 'run')]) mkdirSync(folder, { recursive: true })
  for (const name of REAL) { const found = spawnSync('/bin/sh', ['-c', 'command -v "$1"', 'sh', name], { encoding: 'utf8' }).stdout.trim(); if (found.startsWith('/')) symlinkSync(found, join(bin, name)) }
  const tool = (name: string, body: string) => { rmSync(join(bin, name), { force: true }); writeFileSync(join(bin, name), `#!/bin/sh\nSTATE='${state}' SYS='${sys}' FILES='${files}' REPO='${REPO}' NODE='${process.execPath}'\nprintf '%s\\n' "${name} $*" >>"$STATE/chamadas"\n${body}\n`, { mode: 0o755 }) }
  // Another person of the machine, whose home is another folder of the test. The variables pass, except the ones that lead to the real system.
  tool('runuser', `shift 5; while :; do case $1 in PATH=*|XDG_RUNTIME_DIR=*) shift ;; [A-Z]*=*) export "$1"; shift ;; *) break ;; esac; done; exec "$@"`)
  const visudo = ['/usr/sbin/visudo', '/usr/bin/visudo'].find(existsSync)

  writeFileSync(join(sys, 'etc/os-release'), 'ID=debian\nPRETTY_NAME="Debian GNU/Linux 13 (trixie)"\n')
  writeFileSync(join(sys, 'etc/passwd'), 'root:x:0:0:root:/root:/bin/bash\n')
  // The addresses of the release and of nodejs.org are files of a folder; "cortado" is a download that ends halfway.
  tool('curl', `out='' url=''; while [ "$#" -gt 0 ]; do case $1 in -o) out=$2; shift ;; --proto|--retry|--connect-timeout) shift ;; http*) url=$1 ;; esac; shift; done
echo "$url" >>"$STATE/enderecos"; name=\${url##*/}
case $url in */releases/download/v${VERSION}/*|*nodejs.org*|*.sh) ;; */releases/download/v*) tag=\${url#*/download/v}; [ -e "$STATE/versoes-\${tag%%/*}" ] || exit 22 ;; *) exit 22 ;; esac
[ -f "$FILES/$name" ] || exit 22
if [ -e "$STATE/cortado-$name" ]; then head -c 3000 "$FILES/$name" >"$out"; exit 18; fi
cp "$FILES/$name" "$out"`)
  // The packages of the repository stand for what npm would bring; the script is asked for the same as the real one.
  const npm = `[ "$1" = install ] || { [ "$1" = ci ] && [ -s package-lock.json ]; } || exit 1; [ ! -e "$STATE/npm-falha" ] || { echo 'sem rede' >&2; exit 1; }
rm -rf node_modules; mkdir node_modules; for one in "$REPO"/node_modules/*; do ln -s "$one" node_modules/; done`
  if (node) { tool('node', 'exec "$NODE" "$@"'); tool('npm', npm) }
  tool('visudo', visudo ? `exec ${visudo} "$@"` : 'test -s "$2"')
  // As the real one: root for the installer when there is a password (interactive), and with -n only what a rule lets through.
  tool('sudo', `quiet=0; [ "$1" != -n ] || { quiet=1; shift; }
if [ "$1" = /usr/local/lib/otg/otg-admin ]; then
  all=$(cat "$SYS/etc/sudoers.d/otg-admin" 2>/dev/null) some=$(cat "$SYS/etc/sudoers.d/otg-read" 2>/dev/null)
  case "$all" in *"otg-admin") ;; *) case "$some:$2" in *"otg-admin read *:read") ;; *) echo 'sudo: a password is required' >&2; exit 1 ;; esac ;; esac
  shift; sed -e "s#^ROOT=''#ROOT='$SYS'#" -e "s#^PATH=.*#PATH='$STATE/raiz:$PATH'#" "$SYS/usr/local/lib/otg/otg-admin" >"$STATE/ajudante"
  mkdir -p "$STATE/raiz"; printf '#!/bin/sh\necho 0\n' >"$STATE/raiz/id"; chmod 755 "$STATE/raiz/id"; exec sh "$STATE/ajudante" "$@"
fi
[ "$quiet" = 0 ] || [ -e "$STATE/sudo-livre" ] || { echo 'sudo: a password is required' >&2; exit 1; }
[ -e "$STATE/sudo-existe" ] || { echo 'sudo: not allowed' >&2; exit 1; }
exec "$@"`)
  tool('loginctl', 'case $1 in enable-linger) [ ! -e "$STATE/linger-recusa" ] || exit 1; echo yes >"$STATE/linger" ;; show-user) cat "$STATE/linger" 2>/dev/null || echo no ;; esac')
  if (systemd && !termux) {
    mkdirSync(join(sys, 'run/systemd/system'), { recursive: true })
    // It starts what the unit says, with what the unit says, and nothing else.
    tool('systemctl', `unit="$HOME/.config/systemd/user/otg-host.service" pid=$(cat "$STATE/pid" 2>/dev/null || :)
[ "$1" = --user ] || exit 1; shift
case $1 in
  --version) echo 'systemd 257' ;;
  cat) cat "$unit" ;;
  daemon-reload|enable) [ -f "$unit" ] || exit 1; [ "$2" != --now ] || "$0" --user start ;;
  stop|restart|start)
    [ -f "$unit" ] || exit 5
    if [ "$1" != start ] && [ -n "$pid" ]; then kill "$pid" 2>/dev/null; while kill -0 "$pid" 2>/dev/null; do sleep 0.05; done; rm -f "$STATE/pid"; fi
    [ "$1" != stop ] || exit 0
    [ ! -e "$STATE/nao-liga" ] || exit 1
    : >"$STATE/diario"
    cd "$(sed -n 's/^WorkingDirectory=//p' "$unit")"
    env -i HOME="$HOME" "$(sed -n 's/^Environment=//p' "$unit")" setsid $(sed -n 's/^ExecStart=//p' "$unit") >>"$STATE/diario" 2>&1 </dev/null &
    echo $! >"$STATE/pid" ;;
  show) case "$*" in *ExecStart*) echo "{ path=x ; argv[]=$(sed -n 's/^ExecStart=//p' "$unit") ; ignore_errors=no }"; exit 0 ;; *WorkingDirectory*) sed -n 's/^WorkingDirectory=//p' "$unit"; exit 0 ;; esac
    [ -f "$unit" ] || { echo LoadState=not-found; exit 0; }
    echo LoadState=loaded; if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then echo ActiveState=active; else echo ActiveState=failed; fi; echo InvocationID=1 ;;
esac`)
    tool('journalctl', 'cat "$STATE/diario" 2>/dev/null')
  }
  if (termux) { mkdirSync(join(base, 'usr/bin'), { recursive: true }); tool('pkg', 'for one in "$@"; do case $one in nodejs) ln -s "$NODE" "' + bin + '/node" ;; tmux) printf "#!/bin/sh\n" >"' + bin + '/tmux"; chmod 755 "' + bin + '/tmux" ;; esac; done'); if (!node) tool('npm', npm) }
  if (root) tool('id', 'case $1 in -u) echo 0 ;; *) echo root ;; esac')

  const script = join(base, 'instalar.sh'), tty = join(base, 'tela')
  if (answers !== undefined) writeFileSync(tty, answers)
  let source = readFileSync(join(REPO, 'scripts/instalar.sh'), 'utf8').replace(/^ROOT=''$/m, () => `ROOT='${sys}'`).replace(/^TTY=.*$/m, () => `TTY='${tty}'`)
  writeFileSync(script, source)

  const env = { HOME: home, PATH: bin, LANG: 'C.UTF-8', OTG_FIRST_PORT: String(10_000 + process.pid % 190 * 50), OTG_SYSTEMD_DIR: join(sys, 'run/systemd/system'), ...(termux ? { TERMUX_VERSION: '0.118.1', PREFIX: join(base, 'usr') } : {}) }
  const run = (file: string, args: string[], { input = '', more = {}, started }: { input?: string; more?: Record<string, string>; started?: (pid: number) => void } = {}) => new Promise<Installed>(done => {
    const child = execFile(file, args, { env: { ...env, ...more }, cwd: home, timeout: 90_000 }, (error, out, err) => done({ code: !error ? 0 : typeof error.code === 'number' ? error.code : -1, out: out + err }))
    started?.(child.pid!)
    child.stdin!.on('error', () => {}); child.stdin!.end(input)
  })
  return {
    base, home, sys, bin, state, files, env, tool, run, script,
    publish(from: string) { cpSync(from, files, { recursive: true }) },
    /** The Node.js "published" is a small file that calls the real one, with its sum written in the script as the real sum is. */
    publishNode() {
      const name = 'node-v' + /^NODE_VERSION=(.+)$/m.exec(source)![1] + '-linux-' + arch(), folder = join(base, name)
      mkdirSync(join(folder, 'bin'), { recursive: true })
      writeFileSync(join(folder, 'bin/node'), `#!/bin/sh\nexec ${process.execPath} "$@"\n`, { mode: 0o755 })
      cpSync(join(bin, 'curl'), join(folder, 'bin/npm')); writeFileSync(join(folder, 'bin/npm'), `#!/bin/sh\nSTATE='${state}' REPO='${REPO}'\n${npm}\n`, { mode: 0o755 })
      execFileSync('tar', ['-czf', join(files, name + '.tar.gz'), '-C', base, name])
      writeFileSync(script, source = source.replace(new RegExp(`^[0-9a-f]{64} linux-${arch()}$`, 'm'), () => sum(join(files, name + '.tar.gz')) + ' linux-' + arch()))
    },
    mark: (name: string) => writeFileSync(join(state, name), ''),
    install: (args: string[], options?: { input?: string; more?: Record<string, string>; started?: (pid: number) => void }) => run('/bin/sh', [script, ...args], options),
    calls: () => { try { return readFileSync(join(state, 'chamadas'), 'utf8') } catch { return '' } },
    read: (path: string) => { try { return readFileSync(join(base, path), 'utf8') } catch { return undefined } },
    /** Everything written in the machine, to look for something that should not be there. */
    everything(): [string, string][] {
      const walk = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap(item => item.name === 'versoes' || item.name === 'node_modules' ? [] : item.isDirectory() ? walk(join(folder, item.name)) : item.isFile() ? [join(folder, item.name)] : [])
      return [home, state, sys].flatMap(walk).map(path => [path, readFileSync(path, 'latin1')])
    },
    async close() {
      for (const file of [join(state, 'pid'), ...(existsSync(join(home, '.local/share/project-otg')) ? readdirSync(join(home, '.local/share/project-otg')).filter(name => name.endsWith('.pid')).map(name => join(home, '.local/share/project-otg', name)) : [])]) {
        const pid = existsSync(file) ? Number(readFileSync(file, 'utf8')) : 0
        if (pid > 1) try { process.kill(pid); for (let left = 60; left--;) { process.kill(pid, 0); await new Promise(done => setTimeout(done, 50)) } process.kill(pid, 'SIGKILL') } catch { /* It ended. */ }
      }
      try { chmodSync(base, 0o700) } catch { /* Already gone. */ }
      rmSync(base, { recursive: true, force: true, maxRetries: 5 })
    },
  }
}
export type Machine = ReturnType<typeof machine>
/**
 * A port of its own for a machine that stops and starts again. The setup takes the first free one from OTG_FIRST_PORT, and between a stop and a
 * start another program could take it; nothing here starts a service again as systemd does.
 */
export async function ownPort(host: Machine) {
  const port = await freePort(), file = join(host.home, '.config/project-otg/host.json')
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), port }, null, 2), { mode: 0o600 })
  if (existsSync(join(host.home, '.config/systemd/user/otg-host.service'))) await host.run(join(host.bin, 'systemctl'), ['--user', 'restart', 'otg-host'])
}
/** Docker of pretend with the panel already activated. "copia-falha" is a dump that does not work. */
export const withDocker = (host: Machine) => host.tool('docker', `case "$*" in
  'compose ps -q db') cat "$STATE/ligado" 2>/dev/null; exit 0 ;;
  'compose up'*) echo db >"$STATE/ligado" ;;
  *pg_dump*) [ ! -e "$STATE/copia-falha" ] ;;
  *'setup admin --state') echo active ;;
esac`)
export const folderOf = dirname
