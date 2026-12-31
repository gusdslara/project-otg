import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { SshProbe, SshTarget, Text } from '../../shared/contract.ts'
import { HttpError, string, type Data } from '../common.ts'
import type { HostContext } from '../modules.ts'
import { run } from './exec.ts'
import { text, word } from './operation.ts'

const ADDRESS = /^(?=.{1,253}$)([a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?|[0-9a-fA-F:]+:[0-9a-fA-F:.]*)$/
const USER = /^[a-z_][a-zA-Z0-9._-]{0,31}$/
const MACHINE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/
const FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}$/
const KEYS = ['id_ed25519', 'id_ecdsa', 'id_rsa', 'id_ed25519_otg']

/** Reads the other machine and changes nothing in it. The text is fixed: nothing of the request enters it. */
const LOOK = `printf 'kernel=%s\\narch=%s\\n' "$(uname -s)" "$(uname -m)"
[ -r /etc/os-release ] && sed -n 's/^\\(ID\\|ID_LIKE\\|NAME\\|PRETTY_NAME\\|VERSION_ID\\)=/os.\\1=/p' /etc/os-release
printf 'cores=%s\\n' "$(getconf _NPROCESSORS_ONLN 2>/dev/null)"
[ -r /proc/meminfo ] && awk '$1 == "MemTotal:" { print "ram=" $2 }' /proc/meminfo
if [ -d "$HOME/.config/project-otg" ] || [ -e "$HOME/.config/systemd/user/otg-host.service" ] || command -v otg-host >/dev/null 2>&1; then echo otg=1; fi
if [ "$(id -u)" = 0 ] || sudo -n true >/dev/null 2>&1; then echo root=1; fi
`

/** The ssh-agent of this service, when there is one: "run" keeps it out of every other command. */
export const agentSocket = (): Record<string, string> => process.env.SSH_AUTH_SOCK ? { SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK } : {}

export function createSsh({ db, stateDir }: Pick<HostContext, 'db' | 'stateDir'>) {
  const folder = join(stateDir, 'ssh'), known = (id: string) => join(folder, id + '.known')
  const read = (row: Data): SshTarget => ({ id: row.id, name: row.name, user: row.user, address: row.address, port: row.port, fingerprint: row.fingerprint ?? null, ...(row.machine ? { machine: row.machine } : {}) })
  const items = (): SshTarget[] => (db.prepare('SELECT * FROM ssh_targets ORDER BY name').all() as Data[]).map(read)
  const publicKey = () => { for (const name of KEYS) try { return readFileSync(join(homedir(), '.ssh', name + '.pub'), 'utf8').trim() } catch { /* The next one. */ } return null }

  /** Whatever the person already has goes first: keys, ssh-agent and ~/.ssh/config. The OTG makes its own only after a refusal, to have one to show. */
  async function needKey() {
    if (publicKey() || KEYS.some(name => existsSync(join(homedir(), '.ssh', name)))) return
    mkdirSync(join(homedir(), '.ssh'), { recursive: true, mode: 0o700 })
    const { code } = await run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'otg', '-f', join(homedir(), '.ssh/id_ed25519_otg')])
    if (code !== 0) throw new HttpError(503, 'Não consegui criar a chave de ssh desta máquina. Confira se o ssh-keygen está instalado.')
  }

  function asked(data: Data): Omit<SshTarget, 'id' | 'fingerprint'> & { fingerprint?: string } {
    const port = data.port === undefined ? 22 : data.port
    if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) throw new HttpError(400, 'Porta inválida.')
    return {
      name: string(data.name, 'Nome', 60).trim(), user: word(data.user, USER, 'usuário'), address: word(data.address, ADDRESS, 'endereço'), port,
      ...(data.fingerprint === undefined ? {} : { fingerprint: word(data.fingerprint, FINGERPRINT, 'impressão digital') }),
    }
  }

  /** The keys the server shows, each with its fingerprint. Nothing is sent to it yet. */
  async function hostKeys(address: string, port: number): Promise<{ line: string; fingerprint: string }[]> {
    const { out } = await run('ssh-keyscan', ['-T', '6', '-p', String(port), '-t', 'ed25519,ecdsa,rsa', '--', address], { timeout: 12_000 })
    const lines = out.split('\n').filter(line => /^\S+ (ssh-|ecdsa-)\S+ \S+$/.test(line))
    if (!lines.length) throw new HttpError(409, 'Esta máquina não respondeu por ssh. Confira o endereço, a porta e o firewall dela.')
    const found = await Promise.all(lines.map(async line => ({ line, fingerprint: /SHA256:[A-Za-z0-9+/]{43}/.exec((await run('ssh-keygen', ['-l', '-f', '-'], { input: line + '\n' })).out)?.[0] ?? '' })))
    const order = (line: string) => line.includes(' ssh-ed25519 ') ? 0 : line.includes(' ecdsa-') ? 1 : 2
    return found.filter(item => item.fingerprint).sort((a, b) => order(a.line) - order(b.line))
  }
  async function trusted(target: { address: string; port: number; fingerprint?: string }) {
    const keys = await hostKeys(target.address, target.port)
    const saved = target.fingerprint ?? items().find(item => item.address === target.address && item.port === target.port)?.fingerprint
    const key = saved ? keys.find(item => item.fingerprint === saved) : keys[0]
    if (!key) throw new HttpError(409, saved ? 'A impressão digital desta máquina não é a que foi conferida. Não conectei: pode ser outra máquina no mesmo endereço.' : 'Não consegui ler a impressão digital desta máquina.')
    return key
  }
  function keepKnown(id: string, line: string) {
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    writeFileSync(known(id), line + '\n', { mode: 0o600 })
  }

  /** The start of every ssh command: the server must be the one that was checked, and nothing is asked on the way. */
  function argsOf(target: Pick<SshTarget, 'id' | 'user' | 'address' | 'port'>): string[] {
    const own = join(homedir(), '.ssh/id_ed25519_otg')
    return ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'UserKnownHostsFile=' + known(target.id), '-o', 'GlobalKnownHostsFile=/dev/null', '-o', 'ForwardAgent=no', '-o', 'ClearAllForwardings=yes', '-o', 'ConnectTimeout=10',
      ...(existsSync(own) ? ['-i', own] : []), '-p', String(target.port), '-l', target.user, '--', target.address]
  }

  async function probe(data: Data): Promise<SshProbe> {
    const wanted = asked(data)
    const key = await trusted(wanted), id = 'probe-' + randomBytes(4).toString('hex')
    keepKnown(id, key.line)
    try {
      const target: SshTarget = { id, name: wanted.name, user: wanted.user, address: wanted.address, port: wanted.port, fingerprint: key.fingerprint }
      const { code, out, err } = await run('ssh', [...argsOf(target), 'sh -s'], { input: LOOK, timeout: 18_000, env: agentSocket() })
      if (code !== 0 && !out.includes('kernel=')) {
        const denied = /Permission denied/i.test(err)
        if (denied) await needKey()
        throw new HttpError(409, denied ? 'A máquina respondeu, mas não aceitou a chave desta. Ponha a chave pública no authorized_keys de lá.' : 'Não consegui entrar por ssh nesta máquina.', { publicKey: publicKey() })
      }
      const facts = new Map(out.split('\n').flatMap(line => { const cut = line.indexOf('='); return cut > 0 ? [[line.slice(0, cut), line.slice(cut + 1).trim().replace(/^["']|["']$/g, '').slice(0, 200)] as const] : [] }))
      const kernel = facts.get('kernel') ?? '', system = facts.get('os.ID') || kernel.toLowerCase() || 'unknown', supported = kernel === 'Linux' || kernel === 'Darwin'
      const cores = Number(facts.get('cores')), ram = Number(facts.get('ram')) * 1024
      const reason: Text = text('Ainda não instalamos em {{system}}.', { system: kernel || '?' })
      return {
        target: { ...target, id: '' }, os: { id: system, name: facts.get('os.PRETTY_NAME') || facts.get('os.NAME') || kernel || '?', ...(facts.get('os.VERSION_ID') ? { version: facts.get('os.VERSION_ID') } : {}), arch: facts.get('arch') || '?' },
        ...(cores > 0 ? { cores } : {}), ...(ram > 0 ? { ram } : {}), supported, ...(supported ? {} : { reason }), hasOtg: facts.has('otg'), root: facts.has('root'),
      }
    } finally { rmSync(known(id), { force: true }) }
  }

  async function save(data: Data) {
    const wanted = asked(data)
    if (!wanted.fingerprint) throw new HttpError(400, 'Confira a impressão digital antes de salvar.')
    const machine = data.machine === undefined ? null : word(data.machine, MACHINE, 'máquina')
    const key = await trusted(wanted), same = items().find(item => item.address === wanted.address && item.port === wanted.port && item.user === wanted.user)
    const id = same?.id ?? 'ssh-' + randomBytes(5).toString('hex')
    keepKnown(id, key.line)
    db.prepare('INSERT INTO ssh_targets(id, name, user, address, port, fingerprint, machine) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, fingerprint = excluded.fingerprint, machine = COALESCE(excluded.machine, machine)')
      .run(id, wanted.name, wanted.user, wanted.address, wanted.port, key.fingerprint, machine)
    return { items: items() }
  }
  function remove(data: Data) {
    const id = string(data.id, 'Destino', 64)
    if (!db.prepare('DELETE FROM ssh_targets WHERE id = ?').run(id).changes) throw new HttpError(404, 'Este destino não está cadastrado.')
    rmSync(known(id), { force: true })
    return { items: items() }
  }
  return {
    list: () => ({ publicKey: publicKey(), items: items() }), probe, save, remove, argsOf,
    get(id: string): SshTarget | undefined { const row = db.prepare('SELECT * FROM ssh_targets WHERE id = ?').get(id) as Data | undefined; return row && read(row) },
  }
}
export type SshTargets = ReturnType<typeof createSsh>
