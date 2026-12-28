import { basename } from 'node:path'
import type { Busy } from '../../../shared/work.ts'
import { loginOf, programs, startedAt, type Program } from '../programs.ts'
import { detectEnvironment } from '../../setup.ts'
import { peek } from '../../system/places.ts'
import { inHere, logins, type Login } from '../logins.ts'
import type { Signal } from '../signal.ts'

const PACKAGES = /^(apt|apt-get|aptitude|dpkg|dnf5?|yum|rpm|zypper|pacman|apk|unattended-upgrade)$/
const BACKUPS = /^(restic|borg|borgmatic|duplicity|duplicacy|kopia|rsnapshot|timeshift|rsync|rclone|pg_dump|pg_dumpall|pg_basebackup|mysqldump|mariadb-dump|mongodump)$/
/** The ones of the same name that stay there forever, waiting for somebody. */
const WAITS = / (?:--daemon|mount|serve|rcd|server|scheduler)(?: |$)/
/** Some systems show each person only their own processes (hidepid): then who is by ssh and what root installs cannot be seen, and that is not "nobody". Android always does it, and has neither. */
const seesAll = () => Boolean(peek('/proc/1/cmdline')) || detectEnvironment() === 'termux'
const see = () => { if (!seesAll()) throw new Error('Processos de outros fora de vista.') }
const signal = (failed: string, find: (item: Program) => Pick<Busy, 'kind' | 'what'> | undefined): Signal => ({
  everyMs: 15_000, failed: { text: failed },
  read: () => { see(); return programs().flatMap(item => { const found = find(item), since = found && startedAt(item.pid); return found ? [{ ...found, project: null, ...(since ? { since } : {}) }] : [] }) },
})

const bySsh = (user: string): Pick<Busy, 'kind' | 'what'> => ({ kind: 'ssh', what: { text: 'SSH de {{user}}', params: { user } } })
/** Whoever is inside by ssh, scp, a remote editor or mosh. The process that only waits for the password does not count, nor a tunnel alone, nor a login that the system says is already closing. */
export const ssh: Signal = {
  everyMs: 15_000, failed: { text: 'Não deu para conferir quem está por ssh.' },
  async read() {
    const known = await logins(), stateOf = new Map(known?.map(login => [login.id, login])), told = new Set<string>()
    if (!known) see()
    const seen = programs().flatMap(({ pid, name, line }): Busy[] => {
      const [, user] = /^sshd(?:-session)?: ([^\s@]+)@\S+/.exec(line) ?? [], login: Login | undefined = user ? stateOf.get(loginOf(pid) ?? '') : undefined
      if (login) told.add(login.id)
      if (login ? !inHere(login) : !user && name !== 'mosh-server') return []
      const since = startedAt(pid)
      return [{ ...(user ? bySsh(user) : { kind: 'ssh' as const, what: { text: 'Conexão por mosh' } }), project: null, ...(since ? { since } : {}) }]
    })
    // Where the processes of others cannot be seen, the system still says who is in.
    return [...seen, ...(known ?? []).filter(login => login.remote && login.class !== 'greeter' && inHere(login) && !told.has(login.id)).map(({ user }) => ({ ...bySsh(user), project: null }))]
  },
}

/** Only looks, and changes nothing. The OTG itself asks what waits to be updated, and that would hold the machine every time. What is not here counts as an installation. */
function looks(tool: string, line: string): boolean {
  const words = line.split(' '), args = words.slice(words.findIndex(word => basename(word) === tool) + 1), first = args[0] ?? ''
  if (/^apt/.test(tool) && args.some(arg => /^(-s|--simulate|--just-print|--dry-run|--recon|--no-act|--assume-no)$/.test(arg))) return true
  if (tool === 'dpkg') return /^(-[lsLSpVC]|--(list|status|listfiles|search|get-selections|compare-versions|audit|verify|version|print-[\w-]+))$/.test(first)
  if (tool === 'rpm') return /^(-q|--query)/.test(first)
  if (tool === 'pacman') return /^-(Q|S[is])/.test(first)
  return /^(list|show|search|info|policy|check-upgrade|check-update|repoquery|list-updates|list-patches|lu|lp|version)$/.test(args.find(arg => !arg.startsWith('-') && !arg.includes('=')) ?? '')
}
/** A package cut in the middle of the installation leaves the system broken. The one that only waits for the machine to turn off is always there. */
export const packages = signal('Não deu para conferir se há pacotes sendo instalados.', ({ name, script, line }) => {
  const tool = PACKAGES.test(name) ? name : /^python/.test(name) && script && PACKAGES.test(script) ? script : undefined
  return tool && !looks(tool, line) ? { kind: 'system', what: { text: 'Pacotes sendo instalados ({{name}})', params: { name: tool } } } : undefined
})

/** A copy cut in the middle is no copy, and nobody notices until the day it is needed. */
export const backups = signal('Não deu para conferir se há uma cópia de segurança em andamento.', ({ name, script, line }) => {
  const program = [name, script].find(one => one && BACKUPS.test(one))
  return program && !WAITS.test(line) ? { kind: 'system', what: { text: 'Cópia em andamento ({{name}})', params: { name: program } } } : undefined
})
