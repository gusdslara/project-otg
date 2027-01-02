import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import type { Helper } from '../shared/contract.ts'
import { detectAgents } from './agents.ts'
import { HttpError, publicUrl, type Data } from './common.ts'
import { locksOf } from './host.ts'
import { appFolder, detectEnvironment, launcherIn, repairUnit, systemdVersion, termuxBootIn, unitFileIn } from './setup.ts'
import { createHelper } from './system/helper.ts'
import { run, which } from './system/exec.ts'

export interface Check { state: 'ok' | 'warn' | 'error'; what: string; said: string; fix?: string }

/** How long the machine has to show up in the panel after the service starts. */
export const doctorTiming = { connectMs: 25_000, stepMs: 500 }
const LINES = { ok: 'ok     ', warn: 'aviso  ', error: 'ERRO   ' }

/** The connection as the service itself tells it: the last line that speaks of it is the one that counts. */
export function connection(log: string): 'on' | 'refused' | 'off' | undefined {
  const last = log.split('\n').findLast(line => /PC conectado ao intermediador|Intermediador indisponível/.test(line))
  return !last ? undefined : last.includes('PC conectado') ? 'on' : /: 40[13]$/.test(last.trim()) ? 'refused' : 'off'
}

/** The rule of sudo serves any program of this user, so a closed lock with the full rule closes only the panel. */
export function rootCheck(level: Helper, remote: unknown): Check {
  const what = 'Permissão com root'
  if (level === 'full' && !locksOf(remote).ops) return { state: 'warn', what, said: 'ver e mudar a máquina, com as operações travadas no host.json: a trava fecha só o painel, e outro programa deste usuário ainda muda a máquina', fix: 'Rode o instalador de novo com --helper read.' }
  return { state: 'ok', what, said: { none: 'nenhuma', read: 'só ver contêineres, sites e logs', full: 'ver e mudar a máquina' }[level] }
}

/** The key of the vault of a panel that runs in this same machine without Docker. Nothing is said where there is none, or where this user does not even see it. */
export function vaultChecks(folders = [process.env.OTG_STATE_DIR, '/var/lib/project-otg']): Check[] {
  return [...new Set(folders)].flatMap((folder): Check[] => {
    const file = folder && join(folder, 'secret.key')
    try { return file && statSync(file).mode & 0o077 ? [{ state: 'error', what: 'Chave do cofre', said: 'outros usuários podem ler ' + file + ', que abre as chaves dos provedores e o segundo fator', fix: 'chmod 600 ' + file }] : [] } catch { return [] }
  })
}

/** Who keeps the service running here, whether it is up, and what it has said since it started. */
async function service(data: Data, home: string): Promise<{ kind: string; up: boolean; log(): Promise<string | undefined>; start: string } | undefined> {
  const file = join(home, '.local/share/project-otg', data.id + '.log'), read = async () => { try { return readFileSync(file, 'utf8').slice(-20_000) } catch { return undefined } }
  if (which('systemctl')) {
    const { code, out } = await run('systemctl', ['--user', 'show', 'otg-host.service', '-p', 'LoadState,ActiveState,InvocationID'])
    const values = Object.fromEntries(out.split('\n').map(line => line.split('=', 2)))
    if (code === 0 && values.LoadState === 'loaded') return {
      kind: 'systemd', up: values.ActiveState === 'active', start: 'systemctl --user restart otg-host',
      log: async () => { const said = await run('journalctl', ['--user', '-q', '-o', 'cat', '-n', '200', ...(values.InvocationID ? ['_SYSTEMD_INVOCATION_ID=' + values.InvocationID] : ['-u', 'otg-host'])]); return said.code === 0 && said.out ? said.out : undefined },
    }
  }
  const runner = which('otg-host'), alone = async () => (await run(runner!, ['status'])).code === 0
  // The folder of the services exists in every Termux, even without the program that takes care of them: there, who keeps the OTG is otg-host.
  if (process.env.PREFIX && which('sv') && existsSync(join(process.env.PREFIX, 'var/service/otg-host'))) {
    const up = (await run('sv', ['status', 'otg-host'])).out.startsWith('run')
    if (up || !runner || !await alone()) return { kind: 'termux-services', up, log: read, start: 'sv restart otg-host' }
  }
  if (runner) return { kind: 'otg-host', up: await alone(), log: read, start: 'otg-host restart' }
}

/** Looks at everything between this machine and the panel. It changes nothing. */
export async function examine(configPath: string, home = homedir()): Promise<Check[]> {
  const found: Check[] = [], add = (state: Check['state'], what: string, said: string, fix?: string) => { found.push({ state, what, said, fix }) }
  const phone = detectEnvironment() === 'termux'
  add('ok', 'Node.js', process.versions.node)

  let data: Data
  try {
    data = JSON.parse(readFileSync(configPath, 'utf8'))
    if (!data?.id || !data.relay?.url || !data.relay?.token) throw new Error()
    publicUrl(data.relay.url)
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
    add('error', 'Configuração', missing ? 'não existe: ' + configPath : 'não dá para usar: ' + configPath, missing ? 'Adicione a máquina no painel e rode o comando que ele mostra.' : 'Confira o arquivo, ou volte a cópia ' + configPath + '.bak.')
    return found
  }
  const mode = statSync(configPath).mode & 0o077
  if (mode) add('error', 'Configuração', 'outros usuários podem ler a credencial em ' + configPath, 'chmod 600 ' + configPath)
  else add('ok', 'Configuração', `${data.name ?? data.id} (${data.id})`)

  found.push(...vaultChecks())

  const folders = (Array.isArray(data.projects) ? data.projects : []).filter((project: Data) => !existsSync(String(project?.cwd ?? '')))
  if (folders.length) add('warn', 'Projetos', 'pasta não encontrada: ' + folders.map((project: Data) => project?.cwd).join(', '))

  const running = await service(data, home)
  if (!running) add('error', 'Serviço', 'não está instalado', 'otg setup')
  else if (!running.up) add('error', 'Serviço', 'está parado', running.start)
  else add('ok', 'Serviço', 'ligado, por ' + running.kind)
  if (running?.kind === 'systemd') {
    const { out } = await run('loginctl', ['show-user', userInfo().username, '--property=Linger', '--value'])
    if (out.trim() === 'yes') add('ok', 'Começa com a máquina', 'sim')
    else add('warn', 'Começa com a máquina', 'para quando você sai dela', 'sudo loginctl enable-linger ' + userInfo().username)
    const unit = existsSync(unitFileIn(home)) ? readFileSync(unitFileIn(home), 'utf8') : ''
    if (unit && repairUnit(unit, { systemd: systemdVersion(), launcher: launcherIn(home) }) !== unit) add('warn', 'Unidade do serviço', 'é de uma versão antiga do OTG', 'otg setup --only-service')
  } else if (phone && !existsSync(termuxBootIn(home))) add('warn', 'Começa com o celular', 'não', 'Instale o Termux:Boot, da mesma loja do Termux, abra-o uma vez e rode otg setup --only-service.')

  if (running?.up && !data.tls) {
    const answers = () => fetch(`http://127.0.0.1:${data.port ?? 8788}/health`, { signal: AbortSignal.timeout(4000) }).then(answer => answer.ok, () => false)
    let local = await answers()
    for (const until = Date.now() + doctorTiming.connectMs; !local && Date.now() < until;) { await wait(doctorTiming.stepMs); local = await answers() }
    if (!local) add('error', 'Porta local', `o OTG não respondeu na porta ${data.port ?? 8788}`, running.start)
  }
  try {
    const db = new DatabaseSync(data.database, { readOnly: true })
    try { const said = Object.values(db.prepare('pragma quick_check(1)').get() ?? {})[0]; if (said === 'ok') add('ok', 'Banco local', data.database); else add('error', 'Banco local', 'está com defeito: ' + said, 'Pare o OTG e volte a cópia mais nova do banco.') } finally { db.close() }
  } catch { if (existsSync(data.database)) add('error', 'Banco local', 'não abre: ' + data.database); else add('warn', 'Banco local', 'ainda não existe; é criado quando o serviço liga') }

  if (!['127.0.0.1', '::1', 'localhost'].includes(data.bind ?? '127.0.0.1')) {
    if (data.tls) add('warn', 'Rede', 'aceita conexões da rede local, com TLS'); else add('error', 'Rede', 'escuta fora desta máquina sem TLS', 'Volte "bind" para 127.0.0.1 em ' + configPath)
  }

  const url = String(data.relay.url)
  try {
    const answer = await fetch(url + '/health', { signal: AbortSignal.timeout(10_000), redirect: 'manual' }), date = Date.parse(answer.headers.get('date') ?? '')
    if (!answer.ok) throw new HttpError(answer.status, '')
    add('ok', 'Painel', url + ' responde')
    const apart = Math.round(Math.abs(Date.now() - date) / 1000)
    if (apart > 60) add('warn', 'Relógio', `está ${apart} s fora do horário do painel; códigos podem ser recusados`, phone ? undefined : 'sudo timedatectl set-ntp true')
  } catch (error) {
    add('error', 'Painel', `${url} não respondeu${error instanceof HttpError ? ` como devia (${error.status})` : ''}`, 'Confira o endereço, a internet e se o painel está ligado.')
  }
  if (running?.up) {
    let state = connection(await running.log() ?? '')
    for (const until = Date.now() + doctorTiming.connectMs; state !== 'on' && state !== 'refused' && Date.now() < until;) { await wait(doctorTiming.stepMs); state = connection(await running.log() ?? '') }
    if (state === 'on') add('ok', 'Conexão', 'esta máquina está conectada ao painel')
    else if (state === 'refused') add('error', 'Conexão', 'o painel recusou a credencial desta máquina', 'Gere um código novo no painel, em Máquinas, e rode o instalador de novo.')
    else if (state === 'off') add('error', 'Conexão', 'o serviço não consegue falar com o painel', running.start)
    else add('warn', 'Conexão', 'o registro do serviço não diz; confira no painel')
  }

  const agents = (await detectAgents(true)).filter(agent => agent.available)
  if (agents.length) add('ok', 'Agentes', agents.map(agent => agent.name + (agent.version ? ' ' + agent.version : '')).join(', '))
  else add('warn', 'Agentes', 'nenhum instalado', 'Instale pelo painel, em Ferramentas, ou com: otg agents claude')
  if (!phone) found.push(rootCheck(await createHelper().level(), data.remote))
  return found
}

/** Everything in order ends in 0; a warning does not stop anything. */
export async function runDoctor(args: string[]) {
  if (args.includes('--help')) return console.log('Uso: otg doctor [host.json]\n\nConfere a instalação desta máquina e a conexão com o painel, sem mudar nada. Sai com 1 quando há um erro.')
  const checks = await examine(args[0] ?? join(homedir(), '.config/project-otg/host.json'))
  console.log('Project OTG em ' + appFolder())
  for (const { state, what, said, fix } of checks) {
    console.log(`  ${LINES[state]}${what}: ${said}`)
    if (fix && state !== 'ok') console.log('         Conserto: ' + fix)
  }
  const wrong = checks.filter(check => check.state === 'error').length
  console.log(wrong ? `${wrong === 1 ? 'Um problema' : wrong + ' problemas'} para resolver.` : 'Tudo certo.')
  if (wrong) process.exitCode = 1
}
