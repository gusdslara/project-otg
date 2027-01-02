import './system/node-path.ts'
import { chmodSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { X509Certificate } from 'node:crypto'
import { homedir } from 'node:os'
import { spawn, spawnSync } from 'node:child_process'
import { digest, HttpError, id, object, publicUrl, reply, secret, serve, string, type Data, type Reply, type Request } from './common.ts'
import { createGithub } from './github-api.ts'
import { createHost, locksOf } from './host.ts'
import { createPush } from './push.ts'
import { startAutomation } from './automation.ts'
import { startDelivery } from './delivery.ts'
import { systemdScope } from './engine/scope.ts'
import { createKanban } from './kanban/index.ts'
import { mask } from './kanban/text.ts'
import { kanbanNotices } from './kanban-routes.ts'
import { connectRelay, createRelay } from './relay.ts'
import { teamPanel } from './team/panel.ts'
import { createWearPhoneRelay, WEARPHONE_PATH } from './wearphone-relay.ts'
import { createAudit } from './access/audit.ts'
import { createDirectory } from './access/directory.ts'
import { createMachines } from './access/machines.ts'
import { financeModule } from './finance/index.ts'
import { createFinanceStore } from './finance/store.ts'
import { githubModule } from './github/index.ts'
import { withNames } from './names/index.ts'
import type { NamesLink } from './names/service.ts'
import { updatesModule } from './updates/index.ts'
import { routeUpgrades } from './upgrade.ts'
import { Store } from './store.ts'
import { claudeHook, hookSettings, readHookInput } from './claude-hook.ts'
import { installAgents, runSetup } from './setup.ts'
import { runSetupAdmin, runSetupHostinger, runSetupRelay } from './setup-relay.ts'
import { isLocal, keepPanel, openPanel, runOpen, runSetupLocal } from './local/index.ts'
import { runUpdate } from './local/package.ts'
import { runGuide } from './guide/terminal.ts'
import { runDoctor } from './doctor.ts'
import { runDev } from './dev/cli.ts'
import { runHold } from './power/cli.ts'
import { endingsIn, startWatchdog, watchdogRules } from './watchdog.ts'

process.umask(0o077)
let [mode, file] = process.argv.slice(2)

function config() {
  const path = string(file, 'Arquivo de configuração', 4096)
  if (statSync(path).mode & 0o077) throw new Error('Proteja o arquivo de configuração com chmod 600.')
  return object(JSON.parse(readFileSync(path, 'utf8')))
}

const told = (error: unknown) => mask(error instanceof Error ? error.message.slice(0, 300) : 'falha desconhecida')

/** Secondary state, such as who was connected. A missing or damaged file starts empty and never stops the service. */
function readSaved(path: string | undefined): Data | undefined {
  if (path) try { return object(JSON.parse(readFileSync(path, 'utf8'))) } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`${path} está ilegível e foi ignorado.`)
  }
}

function keep(path: string | undefined, value: Data, what: string) {
  if (!path) return
  try {
    writeFileSync(path + '.tmp', JSON.stringify(value), { mode: 0o600 })
    renameSync(path + '.tmp', path)
  } catch { console.error(`Não foi possível guardar ${what}.`) }
}

const UNREACHABLE = /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE|57P0[123]|timeout expired|Connection terminated/

/** Waits for a database that is not answering without holding the rest of the service. Any other failure is thrown on the first try. */
async function openLater<T>(open: () => Promise<T>, ready: (value: T) => void, name = 'do Kanban', rest = 'O resto do serviço funciona'): Promise<() => T | undefined> {
  let value: T | undefined
  const attempt = async () => { value = await open(); ready(value) }
  const away = (error: unknown) => UNREACHABLE.test([(error as Data)?.code, error instanceof Error ? error.message : '', ...((error as Data)?.errors ?? []).map((item: Data) => item?.code)].join(' '))
  const later = (wait: number) => setTimeout(() => {
    attempt().then(() => console.log(`Banco ${name} disponível.`), error => {
      // A migration that fails must be seen: the supervisor starts the service again and the log keeps the reason.
      if (!away(error)) { console.error(told(error)); process.exit(1) }
      later(Math.min(60_000, wait * 2))
    })
  }, wait)
  try { await attempt() } catch (error) {
    if (!away(error)) throw error
    console.error(`O banco ${name} não respondeu. ${rest} e a conexão será tentada de novo.`)
    later(2000)
  }
  return () => value
}

/** Few connections: what a module asks is short, and the same Postgres serves the board and the accounts. */
async function poolOf(databaseUrl: string) {
  const { default: pg } = await import('pg')
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 4, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 30_000, statement_timeout: 20_000 })
  pool.on('error', error => console.error('Módulos:', (error as Data).code ?? error.name))
  return pool
}

function listening(server: ReturnType<typeof serve>, port: number) {
  return new Promise<void>((resolve, reject) => {
    server.once('listening', resolve)
    server.once('error', error => reject((error as NodeJS.ErrnoException).code === 'EADDRINUSE'
      ? new Error(`A porta ${port} já está em uso. Outro serviço OTG pode estar rodando nesta máquina.`) : error))
  })
}

function registerHostToken() {
  const token = secret()
  console.log(JSON.stringify({ token, hash: digest(token) }, null, 2))
}

function loopback(bind: string) {
  return ['127.0.0.1', '::1', 'localhost'].includes(bind)
}

function bindOptions(data: Data) {
  const port = Number(data.port ?? 8787)
  const bind = data.bind ?? '127.0.0.1'
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) throw new Error('Porta inválida.')
  if (!loopback(bind) && !data.tls && !(mode === 'relay' && data.behindProxy === true)) throw new Error('Configure TLS antes de escutar fora de loopback.')
  return { bind, port, tls: data.tls, web: data.web !== false }
}

function pairing(data: Data, store: Store) {
  const url = new URL('otg://pair')
  url.searchParams.set('name', data.name)
  url.searchParams.set('id', id(data.id, 'Máquina'))
  if (data.relay) url.searchParams.set('remote', publicUrl(data.relay.url))
  if (data.localUrl) {
    if (!data.tls) throw new Error('O endereço LAN exige TLS.')
    url.searchParams.set('local', publicUrl(data.localUrl))
    url.searchParams.set('pin', new X509Certificate(readFileSync(data.tls.cert)).fingerprint256.replaceAll(':', ''))
  }
  if (!url.searchParams.has('remote') && !url.searchParams.has('local')) throw new Error('Configure relay.url ou localUrl para parear.')
  const code = store.issuePairing()
  url.searchParams.set('code', code)
  if (process.argv.includes('--qr')) {
    const rendered = spawnSync('qrencode', ['-t', 'ANSIUTF8', '-o', '-'], { input: url.href, encoding: 'utf8' })
    if (rendered.status === 0) console.log(rendered.stdout)
    else console.error('QR indisponível. Use o link de pareamento.')
  }
  console.log(url.href)
  console.log('Código de pareamento: ' + code)
  console.log('Expira em 10 minutos e aceita um dispositivo.')
}

/** Without a folder of its own to write to, the credential given out goes back to relay.json. */
function writeHostHash(hostId: string, hash: string): boolean {
  try {
    const raw = object(JSON.parse(readFileSync(file, 'utf8')))
    const nextJson = JSON.stringify({ ...raw, hosts: { ...object(raw.hosts), [hostId]: hash } }, null, 2) + '\n'
    const tmp = `${file}.tmp.${process.pid}`
    try {
      writeFileSync(tmp, nextJson, { mode: 0o600 })
      chmodSync(tmp, 0o600)
      renameSync(tmp, file)
    } catch {
      writeFileSync(file, nextJson, { mode: 0o600 })
      chmodSync(file, 0o600)
    }
    return true
  } catch {
    return false
  }
}

async function boot() {
  if (mode === 'host-token') return registerHostToken()
  if (mode === 'setup') return file === 'local' ? runSetupLocal(process.argv.slice(4)) : file === 'relay' ? runSetupRelay(process.argv.slice(4)) : file === 'admin' ? runSetupAdmin(process.argv.slice(4)) : file === 'hostinger' ? runSetupHostinger(process.argv.slice(4)) : runSetup(process.argv.slice(3))
  // With nothing after it, otg is for who just wants to use it: the first steps, and the panel once they are done.
  if (mode === 'guia' || (!mode && process.stdin.isTTY)) return runGuide(mode ? process.argv.slice(3) : ['--uma-vez'])
  if (mode === 'versao' || mode === '--version') return console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version)
  if (mode === 'atualizar') { process.exitCode = runUpdate(process.argv.slice(3)); return }
  if (mode === 'abrir') return runOpen(process.argv.slice(3))
  if (mode === 'doctor') return runDoctor(process.argv.slice(3))
  if (mode === 'dev') return runDev(process.argv.slice(3))
  if (mode === 'manter-ligada') return runHold(process.argv.slice(3))
  // Which locks of this machine are closed, for the installer and for whoever wants to check. With a name, only the answer.
  if (mode === 'travas') {
    const locks = Object.entries(locksOf(object(JSON.parse(readFileSync(join(homedir(), '.config/project-otg/host.json'), 'utf8'))).remote)), said = (open: boolean) => open ? 'aberta' : 'fechada'
    if (file && !locks.some(([name]) => name === file)) throw new Error('As travas são ops, terminal, desktop e devices.')
    for (const [name, open] of locks) if (!file) console.log(name + ': ' + said(open)); else if (name === file) console.log(said(open))
    return
  }
  if (mode === 'agents') {
    const failed = installAgents(process.argv.slice(3))
    if (failed.length) throw new Error('Não instalou: ' + failed.join(', ') + '.')
    return
  }
  if (!['host', 'relay', 'painel', 'pair', 'devices', 'allow-terminal', 'deny-terminal', 'revoke', 'revoke-all', 'claude-hook', 'hook-settings'].includes(mode)) {
    console.log('Uso: node src/main.ts host|relay|setup|guia|abrir|atualizar|versao|doctor|dev|manter-ligada|travas|agents|pair|devices|allow-terminal|deny-terminal|revoke|revoke-all|hook-settings CONFIG.json [APARELHO]. Gere credenciais com node src/main.ts host-token.')
    return
  }
  const own = mode === 'painel' ? await openPanel(string(file, 'Pasta do painel', 4096)) : undefined
  if (own) {
    mode = 'relay'; file = own.file
    // The service of the machine opened it, and it ends with it, however that one ends.
    let ending: Promise<void> | undefined
    const end = () => { ending ??= own.close().finally(() => process.exit(0)) }
    for (const signal of ['SIGTERM', 'SIGINT', 'disconnect'] as const) process.once(signal, end)
  }
  const data = config()
  // Something forgotten in the background is written down; it does not take every session and every machine with it.
  if (mode === 'host' || mode === 'relay') process.on('unhandledRejection', reason => console.error('Falha em segundo plano:', reason instanceof Error ? mask(reason.stack ?? reason.message).slice(0, 2000) : told(reason)))
  if (mode === 'relay') {
    const stateFile = (name: string) => process.env.OTG_STATE_DIR ? join(process.env.OTG_STATE_DIR, name) : undefined
    const machines = createMachines(object(data.hosts), { file: stateFile('hosts.json'), rewrite: writeHostHash })
    const push = stateFile('push.json') ? createPush(stateFile('push.json')!) : undefined
    const databaseUrl = process.env.OTG_KANBAN_DATABASE_URL ?? data.kanban?.databaseUrl
    // A channel that is on and has no token stops the service here, before anything opens.
    const wearphone = createWearPhoneRelay(data.wearphone === undefined ? undefined : object(data.wearphone))
    // The migrations run here, before the port opens. A failure in them stops the service instead of serving an old schema.
    // The names live in a module of the relay, which is made after the board: each one reaches the other through here.
    const names: NamesLink = { ...(data.hostingerToken ? { token: string(data.hostingerToken, 'Token Hostinger', 512) } : {}), ...(data.publishAddress ? { publishAddress: string(data.publishAddress, 'Endereço de publicação', 64) } : {}) }
    const board = databaseUrl ? await openLater(() => createKanban({
      databaseUrl: string(databaseUrl, 'Banco do Kanban', 2048),
      names: () => names.port?.(), askName: input => names.ask?.(input), domains: (machine, ask) => names.domains?.(machine, ask), addressByAi: async (project, mode, by) => { if (!names.settle) throw new HttpError(503, 'O caderno de nomes ainda não abriu. Tente de novo em um minuto.'); await names.settle(project, mode, by) },
      watchSites: data.watchSites !== false,
      onError: error => console.error('Kanban:', error instanceof Error ? (error as Data).code ?? error.name : 'erro desconhecido'),
    }), kanban => { if (push) void kanbanNotices(kanban, push).catch(error => console.error('Avisos do Kanban:', told(error))) }) : undefined
    names.kanban = () => board?.()
    const kanban = board && (() => {
      const ready = board()
      if (!ready) throw new HttpError(503, 'O banco do Kanban está fora do ar. As conversas continuam funcionando.')
      return ready
    })
    // Accounts live in the same database. While it is out, whoever was already registered enters by identity.json.
    const directory = databaseUrl ? createDirectory({ databaseUrl: string(databaseUrl, 'Banco de contas', 2048), file: stateFile('identity.json'), password: data.webPassword,
      onError: error => console.error('Contas:', error instanceof Error ? (error as Data).code ?? error.name : 'erro desconhecido') }) : undefined
    const pending = () => {
      if (directory?.pending()) console.error('A conta do administrador ainda não foi ativada, e até lá ninguém entra, nem os aparelhos já pareados. Para ativar a conta, rode "node src/main.ts setup admin" nesta máquina (no Docker, docker compose exec relay node src/main.ts setup admin), com a mesma OTG_KANBAN_DATABASE_URL deste serviço: ele pergunta organização, nome, usuário e senha, e quem já estava pareado volta a entrar. Para gerar um código e ativar pelo navegador, rode node src/access/activate.ts. Ou grave webPassword (salt e hash, explicado em docs/instalacao.md) no arquivo de configuração dele e reinicie.')
    }
    if (directory) await openLater(() => directory.open(), pending, 'de contas', 'Quem já entrava continua entrando')
    const finance = databaseUrl ? createFinanceStore({ databaseUrl: string(databaseUrl, 'Banco do Financeiro', 2048),
      onError: error => console.error('Financeiro:', error instanceof Error ? (error as Data).code ?? error.name : 'erro desconhecido') }) : undefined
    if (finance) await openLater(() => finance.open(), () => {}, 'do Financeiro')
    // What the modules keep: each one makes its own schema, in the same Postgres of the accounts.
    const database = databaseUrl ? await poolOf(string(databaseUrl, 'Banco do intermediador', 2048)) : undefined
    const devicesFile = stateFile('devices.json'), machinesFile = stateFile('machines.json'), accessFile = stateFile('access.json')
    const relay = createRelay(
      machines,
      undefined,
      data.webPassword,
      data.githubToken ? createGithub(string(data.githubToken, 'Token GitHub', 512)) : undefined,
      undefined,
      {
        push, kanban, directory, audit: directory && createAudit(directory), modules: [financeModule(finance), withNames(names), githubModule({ kanban: () => board?.(), ...(data.githubToken ? { token: string(data.githubToken, 'Token GitHub', 512) } : {}) }), updatesModule({ stateDir: process.env.OTG_STATE_DIR, here: own && Object.keys(object(data.hosts))[0], off: data.versions === false })], database, apart: data.frontsAcross === false,
        devices: readSaved(devicesFile), onDevices: list => keep(devicesFile, list, 'a lista de aparelhos'),
        records: readSaved(machinesFile), onRecords: list => keep(machinesFile, list, 'o estado das máquinas'),
        access: readSaved(accessFile), onAccess: list => keep(accessFile, list, 'os acessos'),
      },
    )
    for (const open of relay.opening) await openLater(open, () => {}, 'dos módulos')
    const options = bindOptions(data), server = serve(options, relay, relay.bodyLimit)
    routeUpgrades(server, { ...relay.upgrade, [WEARPHONE_PATH]: wearphone.upgrade })
    server.once('close', wearphone.close)
    await listening(server, options.port)
    console.log('Intermediador OTG disponível.')
    const watched = stateFile('watchdog.json'), endings = endingsIn(watched)
    if (endings.length >= watchdogRules.endings) push?.notify({ title: { text: 'O painel travou várias vezes' }, body: { text: 'O OTG religou o painel {{n}} vezes em meia hora. Veja o registro dele na máquina do painel.', params: { n: endings.length } }, tag: 'watchdog', hash: '#/', to: { admins: true } }, String(endings.at(-1)))
    startWatchdog({ file: watched, name: 'O intermediador OTG' })
    return
  }
  if (mode === 'hook-settings') {
    console.log(JSON.stringify(hookSettings(file), null, 2))
    return
  }
  const store = new Store(string(data.database, 'Banco local', 4096))
  if (mode === 'claude-hook') {
    try { console.log(JSON.stringify(await claudeHook(data, store, await readHookInput()))) }
    catch { console.log('{}') }
    finally { store.close() }
    return
  }
  if (['devices', 'allow-terminal', 'deny-terminal', 'revoke'].includes(mode)) {
    try {
      const devices = store.devices()
      if (mode === 'devices') {
        for (const row of devices) console.log(`${String(row.hash).slice(0, 12)}  ${row.terminal ? 'com terminal' : 'sem terminal'}  ${row.name}`)
        if (!devices.length) console.log('Nenhum aparelho pareado.')
        return
      }
      const wanted = string(process.argv[4], 'Aparelho', 64)
      const found = wanted.length >= 8 ? devices.filter(row => String(row.hash).startsWith(wanted)) : []
      if (found.length !== 1) throw new Error('Informe o código do aparelho mostrado por "devices".')
      const hash = String(found[0].hash)
      if (mode === 'revoke') store.revokeHash(hash)
      else store.allowTerminal(hash, mode === 'allow-terminal')
      console.log(`${found[0].name}: ${mode === 'revoke' ? 'acesso removido' : mode === 'allow-terminal' ? 'terminal liberado' : 'terminal bloqueado'}.`)
    } finally { store.close() }
    return
  }
  if (mode === 'pair' || mode === 'revoke-all') {
    try {
      if (mode === 'pair') pairing(data, store)
      else { store.revokeAll(); console.log('Pareamentos revogados.') }
    } finally { store.close() }
    return
  }
  const options = bindOptions(data)
  if (data.localUrl && !options.tls) throw new Error('O endereço LAN exige TLS.')
  // The port comes first: a second copy stops here, before it takes the running turns of the first one as interrupted.
  let bodyLimit: ReturnType<typeof createHost>['bodyLimit'] = () => undefined
  let handle: (request: Request) => Promise<Reply> = async () => reply({ error: 'O serviço OTG está iniciando.' }, 503)
  const server = serve(options, request => handle(request), (method, path, token) => bodyLimit(method, path, token))
  await listening(server, options.port)
  const host = createHost(data, store)
  handle = host.handle
  bodyLimit = host.bodyLimit
  host.newest.start()
  console.log('Serviço OTG disponível.')
  const cancel = new AbortController(), panel = isLocal(data) ? keepPanel(data.painel) : undefined
  let announce: ReturnType<typeof spawn> | undefined
  if (data.localUrl && data.advertiseLan === true) {
    announce = spawn('avahi-publish-service', [data.id, '_projectotg._tcp', String(options.port)], { stdio: 'ignore' })
    announce.on('error', () => console.error('Descoberta LAN opcional indisponível.'))
  }
  if (data.relay) {
    void connectRelay(publicUrl(data.relay.url), id(data.id), string(data.relay.token, 'Credencial da máquina', 256), request => host.handle(request, request.webLogin === true), () => store.deviceHashes(), cancel.signal,
      { hub: host.hub, watch: host.setRemoteWatch, terminals: () => store.terminalHashes(), name: typeof data.name === 'string' ? data.name : undefined, resync: host.resync,
        info: host.pollInfo, answered: host.relayAnswered })
      .catch(error => console.error('Intermediador:', told(error)))
    host.automation.onPanel(teamPanel(data.relay.url, id(data.id), data.relay.token))
  }
  // The conversations work without the automation of cards.
  const projects = (Array.isArray(data.projects) ? data.projects : []).filter(project => typeof project?.cwd === 'string' && isAbsolute(project.cwd))
  const automation = await startAutomation(host, store, { ...data, projects }, undefined, systemdScope()).catch(error => { console.error('Kanban:', told(error)); return undefined })
  const delivery = startDelivery({ automation: host.automation, store, folder: project => host.projects.get(project)?.cwd, onError: error => console.error('Entrega:', told(error)) })
  const watchdog = startWatchdog({ file: join(host.context.stateDir, 'watchdog.json'), name: 'O serviço OTG' })
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      watchdog.stop()
      cancel.abort()
      delivery.stop()
      void automation?.stop()
      host.close()
      announce?.kill()
      server.close()
      // Who stops the service may copy the database of the panel right after.
      if (panel) void panel.stop().finally(() => process.exit(0))
      else setTimeout(() => process.exit(0), 750).unref()
    })
  }
}

try {
  await boot()
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Falha ao iniciar o OTG.')
  process.exit(1)
}