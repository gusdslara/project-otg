import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { temporaryFolder } from '../temporary.ts'

/** The programs of the real system that only read or write inside the folder of the test. Everything else has to be pretended: nothing of the test can reach the machine. */
const REAL = ['sh', 'bash', 'cat', 'grep', 'awk', 'sed', 'od', 'tr', 'mkdir', 'chmod', 'find', 'ls', 'mv', 'cp', 'rm', 'date', 'tail', 'head', 'sort', 'wc', 'touch', 'setsid', 'nohup', 'env', 'dirname', 'basename', 'uname', 'mktemp', 'ln', 'cut', 'flock']
const where = (name: string) => { try { return execFileSync('/bin/sh', ['-c', 'command -v "$1"', 'sh', name], { encoding: 'utf8' }).trim() } catch { return '' } }
export const HELPER = fileURLToPath(new URL('../../scripts/otg-admin', import.meta.url))

export interface Call { name: string; args: string[] }

/** A system of pretend in a folder: its files in "root", its programs in "bin", and a record of what each program was asked. */
export function fakeSystem({ distro = 'debian', systemd = true, shell = 'sh' }: { distro?: string; systemd?: boolean; shell?: string } = {}) {
  const base = temporaryFolder('otg-sistema-'), root = join(base, 'root'), bin = join(base, 'bin'), log = join(base, 'chamadas'), state = join(base, 'estado')
  for (const folder of ['bin', 'estado', 'root/proc', 'root/etc/ufw', 'root/etc/default', 'root/etc/ssh/sshd_config.d', 'root/etc/apt/apt.conf.d', 'root/home/ana/.ssh', 'root/usr/local/lib/otg']) mkdirSync(join(base, folder), { recursive: true })
  for (const name of REAL) { const real = where(name); if (real.startsWith('/')) symlinkSync(real, join(bin, name)) }
  symlinkSync(where('sleep'), join(bin, 'espera-real'))
  const put = (path: string, content: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), content) }
  const get = (path: string) => { try { return readFileSync(join(root, path), 'utf8') } catch { return undefined } }

  /** Each argument ends in a unit separator, so a space inside of one is never confused with another. A call is one single write: programs that run together do not mix. */
  const tool = (name: string, body = '') => {
    rmSync(join(bin, name), { force: true })
    writeFileSync(join(bin, name), `#!/bin/sh
us=$(printf '\\037'); call="\${0##*/}$us"; for one in "$@"; do call="$call$one$us"; done; printf '%s\\036' "$call" >>'${log}'
unset us call one
ROOT='${root}' STATE='${state}'
${body}
`, { mode: 0o755 })
  }
  const calls = (name?: string): Call[] => (existsSync(log) ? readFileSync(log, 'utf8') : '').split('\x1e').filter(Boolean).map(line => { const [first, ...args] = line.split('\x1f').slice(0, -1); return { name: first, args } }).filter(call => !name || call.name === name)

  put('etc/os-release', { debian: 'ID=ubuntu\nID_LIKE=debian\nPRETTY_NAME="Ubuntu 24.04"\n', fedora: 'ID=fedora\nPRETTY_NAME="Fedora 43"\n', suse: 'ID="opensuse-leap"\nID_LIKE="suse opensuse"\n', arch: 'ID=arch\n', alpine: 'ID=alpine\n' }[distro] ?? 'ID=' + distro + '\nPRETTY_NAME="Sistema ' + distro + '"\n')
  put('etc/passwd', 'root:x:0:0:root:/root:/bin/bash\nana:x:1000:1000::/home/ana:/bin/bash\n')
  put('etc/group', 'root:x:0:\nana:x:1000:\njogos:x:1500:ana\n')
  put('etc/fstab', 'UUID=0 / ext4 defaults 0 1\n')
  put('etc/ssh/sshd_config', 'Include /etc/ssh/sshd_config.d/*.conf\nPort 2222\nPasswordAuthentication yes\nPermitRootLogin yes\n')
  put('home/ana/.ssh/authorized_keys', 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIexemplo ana@notebook\n')
  put('proc/1/cmdline', '/sbin/init\0')
  put('proc/swaps', 'Filename Type Size Used Priority\n')
  put('proc/meminfo', 'MemTotal: 8000000 kB\nMemAvailable: 4000000 kB\n')
  if (systemd) mkdirSync(join(root, 'run/systemd/system'), { recursive: true })

  tool('id', 'case "$*" in -u) echo 0 ;; "-u "*) echo 1001 ;; esac')
  tool('df', 'printf "Filesystem 1024-blocks Used Available Capacity Mounted\\nx 90000000 1 50000000 1%% /\\n"')
  tool('stat', 'echo ext2/ext3')
  tool('timeout', 'shift 3; exec "$@"')
  tool('dd', 'for one in "$@"; do case $one in of=*) echo swap >"${one#of=}" ;; esac; done')
  tool('mkswap'); tool('swapon', '[ ! -e "$STATE/swapon-falha" ] || exit 1; printf "/swapfile-otg file 1048576 0 -2\\n" >>"$ROOT/proc/swaps"'); tool('swapoff', 'printf "Filename Type Size Used Priority\\n" >"$ROOT/proc/swaps"')
  // The clock of the test: "sleep" ends when the file "passou" appears, and a timer of systemd is only written down.
  tool('sleep', 'case $1 in 60) while [ -d "$STATE" ] && [ ! -e "$STATE/passou" ]; do espera-real 0.02; done ;; esac')
  // What goes to a unit of the user runs, on its own; what goes to a timer of the system waits for "fire".
  tool('systemd-run', `[ ! -e "$STATE/systemd-run-falha" ] || exit 1
  [ "$1" = --user ] || exit 0
  while [ "$1" != -- ]; do case $1 in --setenv=*) export "\${1#--setenv=}" ;; esac; shift; done; shift
  setsid "$@" </dev/null >/dev/null 2>&1 &`)
  tool('systemctl', `case "$*" in
    *LoadState*--value*) case "$*" in *sumido*) echo not-found ;; *) echo loaded ;; esac ;;
    *Id*--value*) for one in "$@"; do :; done; if [ -e "$STATE/apelido" ]; then cat "$STATE/apelido"; else echo "$one"; fi ;;
    show*) cat "$STATE/servicos" 2>/dev/null ;;
    'is-active --quiet ssh.service') exit 0 ;;
    is-active*) exit 3 ;;
  esac`)
  for (const name of ['apt-get', 'unattended-upgrade', 'dnf', 'zypper', 'pacman', 'apk', 'reboot', 'loginctl', 'userdel', 'journalctl', 'btrfs', 'rc-service']) tool(name)
  tool('apt-cache', 'for one in "$@"; do :; done; case $one in nao-existe) ;; *) echo "Package: $one" ;; esac')
  tool('dpkg-query', 'for one in "$@"; do :; done; case $one in dbus-x11) printf installed ;; *) exit 1 ;; esac')
  tool('sshd', `case $1 in
    -t) [ ! -e "$STATE/ssh-recusa" ] ;;
    -T) if [ -s "$ROOT/etc/ssh/sshd_config.d/00-otg.conf" ]; then printf 'port 2222\\npermitrootlogin no\\npasswordauthentication no\\nkbdinteractiveauthentication no\\n'; else printf 'port 2222\\npermitrootlogin yes\\npasswordauthentication yes\\nkbdinteractiveauthentication no\\n'; fi ;;
  esac`)
  tool('ss', 'cat "$STATE/ss" 2>/dev/null; exit 0')
  tool('useradd', 'for one in "$@"; do :; done; echo "$one:x:1001:1001::/home/$one:/bin/bash" >>"$ROOT/etc/passwd"; mkdir -p "$ROOT/home/$one" "$ROOT/run/user/1001"; : >"$ROOT/run/user/1001/bus"')
  tool('groupadd', 'echo "$1:x:1501:" >>"$ROOT/etc/group"'); tool('groupdel', 'sed -i "/^$1:/d" "$ROOT/etc/group"')
  tool('runuser', '[ ! -e "$STATE/instalar-falha" ] || exit 1; printf "%s|%s|%s|%s" "$OTG_CODE" "$OTG_RELAY" "$OTG_MACHINE" "$OTG_YES" >"$STATE/instalado"')
  tool('curl', 'case "$*" in *2019*) cat "$STATE/caddy" 2>/dev/null || exit 7 ;; esac')
  tool('docker', `case "$1" in
    version) [ ! -e "$STATE/docker-fechado" ] && echo 29 ;;
    ps) [ ! -e "$STATE/docker-fechado" ] || [ -n "\${SUDO_USER-}" ] || exit 1
      case "$*" in *aq*) echo aaa ;; *Ports*) cat "$STATE/docker-ps" 2>/dev/null ;; *Image*) cat "$STATE/docker-imagens" 2>/dev/null ;; *) echo web ;; esac ;;
    inspect) case "$*" in *Config.Cmd*) for one in "$@"; do grep "^./$one. " "$STATE/docker-comandos" 2>/dev/null; done; : ;; *) cat "$STATE/docker-inspect" 2>/dev/null ;; esac ;;
    logs) echo '2026-12-26T10:00:00Z pronto' ;;
    *) [ ! -e "$STATE/docker-fechado" ] || [ -n "\${SUDO_USER-}" ] || exit 1 ;;
  esac`)
  // ufw keeps its rules in the same files as the real one, and apart from them what the kernel is using ("ufw-em-uso"): as in the
  // real one, "enable" with the firewall already up loads nothing, and the files alone do not say what passes.
  put('etc/ufw/ufw.conf', 'ENABLED=no\n'); put('etc/ufw/user.rules', ''); put('etc/default/ufw', 'DEFAULT_INPUT_POLICY="ACCEPT"\n')
  tool('ufw', `rules="$ROOT/etc/ufw/user.rules" live="$STATE/ufw-em-uso"
  on() { grep -q yes "$ROOT/etc/ufw/ufw.conf"; }
  load() { cat "$ROOT/etc/default/ufw" "$rules" >"$live"; }
  case "$*" in
    status*) on || { echo 'Status: inactive'; exit 0; }
      echo 'Status: active'; echo; [ "\${2-}" != verbose ] || echo 'Default: deny (incoming), allow (outgoing), disabled (routed)'
      printf 'To                         Action      From\\n--                         ------      ----\\n'
      if [ "\${2-}" = numbered ]; then awk '{ printf "[%2d] %s\\n", NR, $0 }' "$rules"; else cat "$rules"; fi ;;
    'show added') awk '{ print "ufw allow " $1 }' "$rules" ;;
    'default deny incoming') echo 'DEFAULT_INPUT_POLICY="DROP"' >"$ROOT/etc/default/ufw"; ! on || load ;;
    '--force enable') [ ! -e "$STATE/ufw-falha" ] || exit 1; echo ENABLED=yes >"$ROOT/etc/ufw/ufw.conf"; if [ -e "$live" ]; then echo "Firewall already started, use 'force-reload'"; else load; fi ;;
    '--force disable') echo ENABLED=no >"$ROOT/etc/ufw/ufw.conf"; rm -f "$live" ;;
    reload) [ ! -e "$STATE/ufw-falha" ] || exit 1; if on; then load; else echo 'Firewall not enabled (skipping reload)'; fi ;;
    '--force delete '*) sed -i "$3d" "$rules"; ! on || load ;;
    'allow '*) printf '%-26s ALLOW IN    Anywhere\\n' "$2" >>"$rules"; ! on || load ;;
  esac`)

  // The same file that goes to the machine, with only its three addresses changed for the ones of this folder.
  const helper = join(root, 'usr/local/lib/otg/otg-admin')
  const source = readFileSync(HELPER, 'utf8'), moved = source.replace('PATH=/usr/sbin:/usr/bin:/sbin:/bin\n', `PATH='${bin}'\n`).replace("ROOT=''\n", `ROOT='${root}'\n`).replace('SELF=/usr/local/lib/otg/otg-admin\n', `SELF='${helper}'\n`).replace('#!/bin/sh', '#!' + join(bin, shell))
  if (moved.split('\n').filter((line, i) => line !== source.split('\n')[i]).length !== 4) throw new Error('O ajudante mudou: confira as constantes do começo.')
  writeFileSync(helper, moved)
  chmodSync(helper, 0o755)

  /** Both rules of sudoers as they are written in the header of the helper: sudo matches the whole line of arguments with the wildcard. */
  const rule = (level: 'none' | 'read' | 'full') => tool('sudo', `[ "$1" = -n ] || exit 1; shift
  program=$1; shift
  [ "$program" = '${helper}' ] || { echo 'sudo: a password is required' >&2; exit 1; }
  ${level === 'full' ? ':' : level === 'read' ? 'case "$*" in "read "*) ;; *) echo "sudo: a password is required" >&2; exit 1 ;; esac' : 'echo "sudo: a password is required" >&2; exit 1'}
  SUDO_USER=ana; export SUDO_USER
  exec "$program" "$@"`)
  rule('full')

  return {
    base, root, bin, helper, put, get, tool, calls, rule,
    say: (name: string, content = '') => writeFileSync(join(state, name), content),
    told: (name: string) => { try { return readFileSync(join(state, name), 'utf8') } catch { return undefined } },
    /** A firewall that was already up when the test began, with these ports open. */
    wall: (...ports: string[]) => {
      put('etc/ufw/ufw.conf', 'ENABLED=yes\n'); put('etc/default/ufw', 'DEFAULT_INPUT_POLICY="DROP"\n'); put('etc/ufw/user.rules', ports.map(port => port.padEnd(26) + ' ALLOW IN    Anywhere\n').join(''))
      writeFileSync(join(state, 'ufw-em-uso'), String(get('etc/default/ufw')) + get('etc/ufw/user.rules'))
    },
    forget: () => rmSync(log, { force: true }),
    without: (...names: string[]) => { for (const name of names) rmSync(join(bin, name), { force: true }) },
    /** The helper itself, already as root. */
    admin: (args: string[], { input = '', user = 'ana' }: { input?: string; user?: string } = {}) => {
      const { status, stdout, stderr } = spawnSync(helper, args, { input, encoding: 'utf8', env: { SUDO_USER: user }, timeout: 20_000 })
      return { code: status, out: stdout, err: stderr }
    },
    /** What systemd would do 60 s later. */
    fire: () => {
      const timer = calls('systemd-run').filter(call => call.args.includes('--on-active=60')).at(-1)
      if (!timer) throw new Error('Nenhuma volta foi agendada.')
      const at = timer.args.indexOf(helper)
      return spawnSync(timer.args[at], timer.args.slice(at + 1), { encoding: 'utf8', env: {} }).status
    },
    // What still runs may write its last line meanwhile.
    close: () => rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }),
  }
}
export type FakeSystem = ReturnType<typeof fakeSystem>
