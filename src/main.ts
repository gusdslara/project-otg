import { chmodSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { X509Certificate } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { digest, HttpError, id, object, publicUrl, reply, secret, serve, string, type Data, type Reply, type Request } from './common.ts'
import { createGithub } from './github-api.ts'
import { createHost } from './host.ts'
import { createPush } from './push.ts'
import { startAutomation } from './automation.ts'
import { createDns } from './dns.ts'
import { createKanban } from './kanban/index.ts'
import { namesFromDns } from './kanban/names.ts'
import { mask } from './kanban/text.ts'
import { kanbanNotices } from './kanban-routes.ts'
import { connectRelay, createRelay } from './relay.ts'
import { attachWearPhoneRelay } from './wearphone-relay.ts'
import { Store } from './store.ts'
import { claudeHook, hookSettings, readHookInput } from './claude-hook.ts'
import { runSetup } from './setup.ts'

process.umask(0o077)
const [mode, file] = process.argv.slice(2)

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
async function openLater<T>(open: () => Promise<T>, ready: (value: T) => void): Promise<() => T | undefined> {
  let value: T | undefined
  const attempt = async () => { value = await open(); ready(value) }
  const away = (error: unknown) => UNREACHABLE.test([(error as Data)?.code, error instanceof Error ? error.message : '', ...((error as Data)?.errors ?? []).map((item: Data) => item?.code)].join(' '))
  const later = (wait: number) => setTimeout(() => {
    attempt().then(() => console.log('Banco do Kanban disponível.'), error => {
      // A migration that fails must be seen: the supervisor starts the service again and the log keeps the reason.
      if (!away(error)) { console.error(told(error)); process.exit(1) }
      later(Math.min(60_000, wait * 2))
    })
  }, wait)
  try { await attempt() } catch (error) {
    if (!away(error)) throw error
    console.error('O banco do Kanban não respondeu. O resto do serviço funciona e a conexão será tentada de novo.')
    later(2000)
  }
  return () => value
}

function listening(server: ReturnType<typeof serve>, port: number) {
  return new Promise<void>((resolve, reject) => {
    server.once('listening', resolve)
    server.once('error', error => reject((error as NodeJS.ErrnoException).code === 'EADDRINUSE'
      ? new Error(`A porta ${port} já está em uso. Outro serviço OTG pode estar rodando neste computador.`) : error))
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

async function boot() {
  if (mode === 'host-token') return registerHostToken()
  if (mode === 'setup') return runSetup(process.argv.slice(3))
  if (!['host', 'relay', 'pair', 'devices', 'allow-terminal', 'deny-terminal', 'revoke', 'revoke-all', 'claude-hook', 'hook-settings'].includes(mode)) {
    console.log('Uso: node src/main.ts host|relay|setup|pair|devices|allow-terminal|deny-terminal|revoke|revoke-all|hook-settings CONFIG.json [APARELHO]. Gere credenciais com node src/main.ts host-token.')
    return
  }
  const data = config()
  // Something forgotten in the background is written down; it does not take every session and every PC with it.
  if (mode === 'host' || mode === 'relay') process.on('unhandledRejection', reason => console.error('Falha em segundo plano:', reason instanceof Error ? mask(reason.stack ?? reason.message).slice(0, 2000) : told(reason)))
  if (mode === 'relay') {
    // Activated credentials live in a writable folder. Each entry replaces only the configured hash it was issued over,
    // so editing relay.json by hand still wins.
    const statePath = process.env.OTG_STATE_DIR ? join(process.env.OTG_STATE_DIR, 'hosts.json') : undefined
    const configured = object(data.hosts)
    const readState = (): Data => readSaved(statePath) ?? {}
    const hosts: Record<string, string> = { ...configured }
    if (statePath) for (const [hostId, entry] of Object.entries<Data>(readState())) {
      if (configured[hostId] && entry?.replaces === configured[hostId] && /^[a-f0-9]{64}$/.test(String(entry.hash))) hosts[hostId] = entry.hash
    }
    const persistHostHash = (hostId: string, hash: string): boolean => {
      try {
        if (statePath) {
          const tmp = `${statePath}.tmp.${process.pid}`
          writeFileSync(tmp, JSON.stringify({ ...readState(), [hostId]: { replaces: configured[hostId], hash } }, null, 2) + '\n', { mode: 0o600 })
          renameSync(tmp, statePath)
          return true
        }
        const raw = object(JSON.parse(readFileSync(file, 'utf8')))
        const hosts = object(raw.hosts)
        hosts[hostId] = hash
        const nextJson = JSON.stringify({ ...raw, hosts }, null, 2) + '\n'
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
    const stateFile = (name: string) => process.env.OTG_STATE_DIR ? join(process.env.OTG_STATE_DIR, name) : undefined
    const push = stateFile('push.json') ? createPush(stateFile('push.json')!) : undefined
    const databaseUrl = process.env.OTG_KANBAN_DATABASE_URL ?? data.kanban?.databaseUrl
    // The migrations run here, before the port opens. A failure in them stops the service instead of serving an old schema.
    const board = databaseUrl ? await openLater(() => createKanban({
      databaseUrl: string(databaseUrl, 'Banco do Kanban', 2048),
      names: data.hostingerToken && data.publishAddress ? namesFromDns(
        createDns({ setting: (name: string) => name === 'dns:hostingerToken' ? string(data.hostingerToken, 'Token Hostinger', 512) : undefined } as unknown as Store).action,
        string(data.publishAddress, 'Endereço de publicação', 64)) : undefined,
      onError: error => console.error('Kanban:', error instanceof Error ? (error as Data).code ?? error.name : 'erro desconhecido'),
    }), kanban => { if (push) void kanbanNotices(kanban, push).catch(error => console.error('Avisos do Kanban:', told(error))) }) : undefined
    const kanban = board && (() => {
      const ready = board()
      if (!ready) throw new HttpError(503, 'O banco do Kanban está fora do ar. As conversas continuam funcionando.')
      return ready
    })
    const devicesFile = stateFile('devices.json'), machinesFile = stateFile('machines.json'), accessFile = stateFile('access.json')
    const relay = createRelay(
      hosts,
      undefined,
      data.webPassword,
      data.githubToken ? createGithub(string(data.githubToken, 'Token GitHub', 512)) : undefined,
      persistHostHash,
      {
        push, kanban,
        devices: readSaved(devicesFile), onDevices: list => keep(devicesFile, list, 'a lista de aparelhos'),
        records: readSaved(machinesFile), onRecords: list => keep(machinesFile, list, 'o estado dos PCs'),
        access: readSaved(accessFile), onAccess: list => keep(accessFile, list, 'os acessos'),
      },
    )
    const options = bindOptions(data), server = serve(options, relay, relay.bodyLimit)
    attachWearPhoneRelay(server, data.wearphone === undefined ? undefined : object(data.wearphone))
    await listening(server, options.port)
    console.log('Intermediador OTG disponível.')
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
  console.log('Serviço OTG disponível.')
  const cancel = new AbortController()
  let announce: ReturnType<typeof spawn> | undefined
  if (data.localUrl && data.advertiseLan === true) {
    announce = spawn('avahi-publish-service', [data.id, '_projectotg._tcp', String(options.port)], { stdio: 'ignore' })
    announce.on('error', () => console.error('Descoberta LAN opcional indisponível.'))
  }
  if (data.relay) {
    void connectRelay(publicUrl(data.relay.url), id(data.id), string(data.relay.token, 'Credencial da máquina', 256), request => host.handle(request, request.webLogin === true), () => store.deviceHashes(), cancel.signal,
      { hub: host.hub, watch: host.setRemoteWatch, terminals: () => store.terminalHashes(), name: typeof data.name === 'string' ? data.name : undefined, resync: host.resync })
      .catch(error => console.error('Intermediador:', told(error)))
  }
  // The conversations work without the automation of cards.
  const projects = (Array.isArray(data.projects) ? data.projects : []).filter(project => typeof project?.cwd === 'string' && isAbsolute(project.cwd))
  const automation = await startAutomation(host, store, { ...data, projects }).catch(error => { console.error('Kanban:', told(error)); return undefined })
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      cancel.abort()
      void automation?.stop()
      host.close()
      announce?.kill()
      server.close()
      setTimeout(() => process.exit(0), 750).unref()
    })
  }
}

try {
  await boot()
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Falha ao iniciar o OTG.')
  process.exit(1)
}
