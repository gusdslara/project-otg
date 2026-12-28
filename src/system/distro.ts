import { platform, release } from 'node:os'
import { run, which, type Command } from './exec.ts'
import { peek, present } from './places.ts'

export type Family = 'debian' | 'fedora' | 'suse' | 'arch' | 'alpine' | 'termux' | 'brew' | 'unknown'
export interface Distro { family: Family; name: string
  /** The package manager works as this same user. */
  own: boolean }

const FAMILIES: Record<string, Family> = { debian: 'debian', ubuntu: 'debian', fedora: 'fedora', rhel: 'fedora', centos: 'fedora', suse: 'suse', opensuse: 'suse', sles: 'suse', arch: 'arch', alpine: 'alpine' }

/** Which column of the table is the one of this system: ID first, then ID_LIKE. */
export function distro(): Distro {
  if (process.env.TERMUX_VERSION) return { family: 'termux', name: 'Termux', own: true }
  if (platform() === 'darwin') return { family: 'brew', name: 'macOS', own: true }
  const values = Object.fromEntries((peek('/etc/os-release') ?? '').split('\n').flatMap(line => { const part = /^([A-Z_]+)=(["']?)(.*)\2$/.exec(line.trim()); return part ? [[part[1], part[3]]] : [] }))
  const ids = [values.ID, ...String(values.ID_LIKE ?? '').split(' ')].filter(Boolean)
  const family = ids.map(id => FAMILIES[id] ?? (id.startsWith('opensuse') ? 'suse' : undefined)).find(Boolean)
  return { family: family ?? 'unknown', name: values.PRETTY_NAME || values.ID || platform(), own: false }
}

const c = (file: string, ...args: string[]): Command => ({ file, args })
/** The command of each system, to run as this user or to copy. */
export const COMMANDS: Record<Exclude<Family, 'unknown'>, { install(name: string): Command; all: Command[]; security?: Command[]; auto?: Record<'on' | 'off', Command[]>; clean: Command }> = {
  debian: {
    install: name => c('apt-get', 'install', '--no-remove', name), all: [c('apt-get', 'update'), c('apt-get', 'upgrade', '--with-new-pkgs')], security: [c('apt-get', 'update'), c('unattended-upgrade', '-v')],
    auto: { on: [c('apt-get', 'install', 'unattended-upgrades'), c('dpkg-reconfigure', '-plow', 'unattended-upgrades')], off: [c('dpkg-reconfigure', 'unattended-upgrades')] }, clean: c('apt-get', 'clean'),
  },
  fedora: {
    install: name => c('dnf', 'install', name), all: [c('dnf', 'upgrade')], security: [c('dnf', 'upgrade', '--security')],
    auto: { on: [c('dnf', 'install', 'dnf-automatic'), c('systemctl', 'enable', '--now', 'dnf-automatic-install.timer')], off: [c('systemctl', 'disable', '--now', 'dnf-automatic-install.timer')] }, clean: c('dnf', 'clean', 'packages'),
  },
  suse: { install: name => c('zypper', 'install', name), all: [c('zypper', 'update')], security: [c('zypper', 'patch', '--category', 'security')], clean: c('zypper', 'clean') },
  arch: { install: name => c('pacman', '-S', '--needed', name), all: [c('pacman', '-Syu')], clean: c('pacman', '-Sc') },
  alpine: { install: name => c('apk', 'add', name), all: [c('apk', 'upgrade', '--update-cache')], clean: c('apk', 'cache', 'clean') },
  termux: { install: name => c('pkg', 'install', '-y', name), all: [c('pkg', 'upgrade', '-y')], clean: c('apt-get', 'clean') },
  brew: { install: name => c('brew', 'install', name), all: [c('brew', 'update'), c('brew', 'upgrade')], clean: c('brew', 'cleanup') },
}

/** security null: this system does not say which ones are of security. */
export interface Pending { security: number | null; total: number; downloadBytes?: number }

const UNITS: Record<string, number> = { B: 1, kB: 1000, KB: 1000, MB: 1e6, GB: 1e9 }
/** "Need to get 84.2 MB/90 MB of archives", when apt says it. */
export function downloadOf(output: string): number | undefined {
  const found = /Need to get ([\d,.]+) (B|kB|KB|MB|GB)/.exec(output)
  return found ? Math.round(Number(found[1].replaceAll(',', '')) * UNITS[found[2]]) : undefined
}
export function aptPending(output: string): Pending {
  const rows = output.split('\n').filter(line => /^Inst /.test(line))
  // An origin such as "Ubuntu:24.04/noble-security" or "Debian-Security:13/stable-security".
  return { total: rows.length, security: rows.filter(line => /-security\b/i.test(line)).length }
}

/** What waits to be updated. It reads the lists that the system already has, as this user, and changes nothing. */
export async function pendingUpdates({ family } = distro()): Promise<Pending | undefined> {
  const said = (file: string, ...args: string[]) => run(file, args, { timeout: 30_000 })
  const count = (output: string, line: RegExp) => output.split('\n').filter(one => line.test(one)).length
  if (family === 'debian') {
    const { code, out } = await said('apt-get', '-s', '-o', 'Debug::NoLocking=true', '-o', 'APT::Get::Show-User-Simulation-Note=false', 'dist-upgrade')
    return code === 0 ? aptPending(out) : undefined
  }
  if (family === 'fedora') {
    const [all, only] = await Promise.all([said('dnf', '-q', 'check-upgrade'), said('dnf', '-q', 'check-upgrade', '--security')])
    // 100 means that there is something to update.
    return [0, 100].includes(all.code) ? { total: count(all.out, /^\S+\.\S+\s+\S+\s+\S+/), security: [0, 100].includes(only.code) ? count(only.out, /^\S+\.\S+\s+\S+\s+\S+/) : null } : undefined
  }
  if (family === 'suse') {
    const [all, only] = await Promise.all([said('zypper', '--non-interactive', '--quiet', 'list-updates'), said('zypper', '--non-interactive', '--quiet', 'list-patches', '--category', 'security')])
    return all.code === 0 ? { total: count(all.out, /^v\s*\|/), security: only.code === 0 ? count(only.out, /\|\s*needed\s*\|/) : null } : undefined
  }
  const [file, args, line]: [string, string[], RegExp] = family === 'arch' ? ['checkupdates', [], /->/] : family === 'alpine' ? ['apk', ['version', '-l', '<'], /\s<\s/]
    : family === 'termux' ? ['apt', ['list', '--upgradable'], /\[upgradable from/] : family === 'brew' ? ['brew', ['outdated', '--quiet'], /\S/] : ['', [], /$^/]
  if (!file || !which(file)) return undefined
  const { code, out } = await said(file, ...args)
  // "checkupdates" leaves with 2 when there is nothing.
  return code === 0 || (family === 'arch' && code === 2) ? { total: count(out, line), security: null } : undefined
}

/** Whether what was installed only starts to count after a restart. Undefined when this system does not say. */
export async function needsReboot({ family } = distro()): Promise<boolean | undefined> {
  if (family === 'debian') return present('/run/reboot-required') || present('/var/run/reboot-required')
  if (family === 'arch' || family === 'alpine') return !present('/usr/lib/modules/' + release()) && !present('/lib/modules/' + release())
  const [file, args, yes] = family === 'fedora' ? ['needs-restarting', ['-r'], 1] as const : family === 'suse' ? ['zypper', ['needs-rebooting'], 102] as const : ['', [], 0] as const
  if (!file || !which(file)) return undefined
  const { code } = await run(file, [...args], { timeout: 20_000 })
  return code === yes ? true : code === 0 ? false : undefined
}

/** Whether the system installs its own security updates. */
export async function autoUpdates({ family } = distro()): Promise<boolean | undefined> {
  if (family === 'debian') {
    const { code, out } = await run('apt-config', ['dump', 'APT::Periodic::Unattended-Upgrade'])
    return code === 0 ? /"[1-9]\d*";/.test(out) && Boolean(which('unattended-upgrade')) : undefined
  }
  if (family === 'fedora') {
    const states = await Promise.all(['dnf5-automatic.timer', 'dnf-automatic.timer', 'dnf-automatic-install.timer'].map(async timer => (await run('systemctl', ['is-enabled', timer])).out.trim()))
    return states.includes('enabled')
  }
}

/** Exactly this package, as the lists of the system know it. A name that apt would read as an order never passes. */
export async function packageInfo(name: string, { family } = distro()): Promise<{ known: boolean; downloadBytes?: number }> {
  const said = (file: string, ...args: string[]) => run(file, args, { timeout: 30_000 })
  const listed = (output: string) => output.split('\n').some(line => line.trim() === name)
  if (family === 'debian' || family === 'termux') {
    const { out } = await said('apt-cache', 'show', '--no-all-versions', name)
    if (!out.split('\n').includes('Package: ' + name)) return { known: false }
    return { known: true, downloadBytes: family === 'debian' ? downloadOf((await said('apt-get', '-s', '-o', 'Debug::NoLocking=true', 'install', '--no-remove', name)).out) : undefined }
  }
  if (family === 'fedora') return { known: listed((await said('dnf', '-q', 'repoquery', '--qf', '%{name}\n', name)).out) }
  if (family === 'suse') return { known: (await said('zypper', '--non-interactive', '--quiet', 'search', '--match-exact', '--type', 'package', name)).code === 0 }
  if (family === 'arch') return { known: (await said('pacman', '-Si', name)).code === 0 }
  if (family === 'alpine') return { known: listed((await said('apk', 'search', '-x', '-q', name)).out) }
  if (family === 'brew') return { known: (await said('brew', 'info', '--json=v2', name)).code === 0 }
  return { known: false }
}
