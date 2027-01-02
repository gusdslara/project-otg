import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { chmodSync, chownSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { createAccounts } from './cloud/accounts.ts'
import { createCloudStore } from './cloud/store.ts'
import { createSecretBox } from './secret-box.ts'
import { activate, issueActivation } from './access/accounts.ts'
import { createDirectory } from './access/directory.ts'
import { HttpError, object, type Data } from './common.ts'
import { appFolder } from './setup.ts'

/** Asks on the screen. What is secret is not written back. */
export function screen() {
  let quiet = false
  const output = new Writable({ write(chunk, _encoding, done) { if (!quiet) process.stdout.write(chunk); done() } })
  const lines = createInterface({ input: process.stdin, output, terminal: true })
  // Ctrl+C or the end of the input: nothing was sent yet.
  const closed = new Promise<never>((_, fail) => { lines.once('close', () => fail(new Error('Interrompido. A conta do administrador não foi ativada.'))) })
  closed.catch(() => {})
  return {
    ask: async (text: string) => (await Promise.race([lines.question(text + ' '), closed])).trim(),
    async secret(text: string) {
      process.stdout.write(text + ' ')
      quiet = true
      try { return await Promise.race([lines.question(''), closed]) } finally { quiet = false; process.stdout.write('\n') }
    },
    close: () => lines.close(),
  }
}

/** Organization, name, user or e-mail, and password: what the first account needs. */
export async function firstAccount(send: (account: Data) => Promise<string | undefined>) {
  const { ask, secret, close } = screen()
  const must = async (text: string) => { for (;;) { const said = await ask(text); if (said) return said } }
  try {
    console.log('\nA conta do administrador do painel:')
    const account: Data = { organization: await must('  Nome da organização:'), name: await must('  Seu nome:'), email: await must('  Usuário ou e-mail para entrar:') }
    for (;;) {
      account.password = await secret('  Senha (12 caracteres ou mais; não aparece aqui):')
      if (account.password !== await secret('  Repita a senha:')) { console.log('  As duas não são iguais.'); continue }
      const wrong = await send(account)
      if (!wrong) return account
      console.log('  ' + wrong)
      // Only the password can be corrected without asking everything again.
      if (!/senha/i.test(wrong)) { account.name = await must('  Seu nome:'); account.email = await must('  Usuário ou e-mail para entrar:') }
    }
  } finally { close() }
}

const ADMIN_HELP = `Uso, no servidor do painel e com OTG_KANBAN_DATABASE_URL definida:
  otg setup admin              pergunta organização, nome, usuário ou e-mail e senha, e ativa a conta
  otg setup admin --stdin      lê o mesmo da entrada, em JSON: organization, name, email, password e language
  otg setup admin --code       mostra um código de uso único para ativar a conta pelo navegador
  otg setup admin --state      diz se a conta falta ser ativada (pending) ou não (active)
Para quem já tem conta e perdeu a senha: node src/access/activate.ts recuperar`

/** Activates the account of the administrator. Whoever runs this has the database, so nothing else is asked for. */
export async function runSetupAdmin(args: string[]) {
  if (args.includes('--help')) return console.log(ADMIN_HELP)
  const unknown = args.find(arg => !['--stdin', '--code', '--state'].includes(arg))
  if (unknown) throw new Error('Opção desconhecida: ' + unknown)
  const databaseUrl = process.env.OTG_KANBAN_DATABASE_URL
  if (!databaseUrl) throw new Error('Defina OTG_KANBAN_DATABASE_URL com o banco do painel. No Docker, rode dentro do contêiner: docker compose exec relay node src/main.ts setup admin')
  // Without the file: identity.json belongs to the service that is running, which reads the change by itself.
  const directory = createDirectory({ databaseUrl, migrationUrl: process.env.OTG_KANBAN_MIGRATION_URL })
  try {
    try { await directory.open() } catch (error) { throw new Error('Não foi possível falar com o banco: ' + ((error as { code?: string })?.code ?? 'erro desconhecido')) }
    await directory.refresh()
    if (args.includes('--state')) return console.log(directory.pending() ? 'pending' : 'active')
    if (args.includes('--code')) return console.log((await issueActivation(directory)).code)
    if (!directory.pending()) return console.log('A conta do administrador já está ativa. Se a senha foi perdida, rode: node src/access/activate.ts recuperar')
    if (args.includes('--stdin')) {
      let account: Data
      try { account = object(JSON.parse(readFileSync(0, 'utf8'))) } catch { throw new Error('A entrada precisa ser um JSON com organization, name, email e password.') }
      await activate(directory, account)
    } else if (process.stdin.isTTY) {
      await firstAccount(async account => { try { await activate(directory, account) } catch (error) { if (error instanceof HttpError && error.status !== 409) return error.message; throw error } })
    } else {
      // Nobody is there to type a password, and there is never a default one.
      console.log('Código para ativar a conta do administrador no navegador. Vale 24 horas e uma vez só:\n\n  ' + (await issueActivation(directory)).code + '\n')
      return
    }
    console.log('Conta do administrador ativada.')
  } finally { await directory.close() }
}

const HOSTINGER_HELP = `Uso, no servidor do painel, com OTG_KANBAN_DATABASE_URL e OTG_STATE_DIR definidas:
  otg setup hostinger --stdin [--name <nome>]   lê o token da entrada, confere na Hostinger e o guarda cifrado no painel
Se já houver uma conta da Hostinger, o token dela é trocado. Depois, reinicie o painel.
O token não aparece na tela nem fica no histórico: otg setup hostinger --stdin < arquivo-do-token`

/** The same as Ajustes, Provedor, for who has the token in a file of the server. */
export async function runSetupHostinger(args: string[], input = () => readFileSync(0, 'utf8')) {
  if (!args.includes('--stdin') || args.includes('--help')) return console.log(HOSTINGER_HELP)
  const rest = args.filter(arg => arg !== '--stdin'), [flag, name] = rest
  if (rest.length && (rest.length !== 2 || flag !== '--name')) throw new Error('Opção desconhecida: ' + rest.join(' '))
  const { OTG_KANBAN_DATABASE_URL: connectionString, OTG_STATE_DIR: state } = process.env
  if (!connectionString || !state) throw new Error('Defina OTG_KANBAN_DATABASE_URL e OTG_STATE_DIR como no serviço do painel. No Docker, rode dentro do contêiner: docker compose exec -T relay node src/main.ts setup hostinger --stdin')
  const { default: pg } = await import('pg'), pool = new pg.Pool({ connectionString, max: 2, connectionTimeoutMillis: 10_000 })
  pool.on('error', () => {})
  try {
    const store = createCloudStore(pool)
    try { await store.open() } catch (error) { throw new Error('Não foi possível falar com o banco: ' + ((error as { code?: string })?.code ?? 'erro desconhecido')) }
    const accounts = createAccounts({ store, secrets: createSecretBox(join(state, 'secret.key')), tell() {} }), old = store.accounts().filter(({ provider }) => provider === 'hostinger')
    if (old.length > 1) throw new Error('Há mais de uma conta da Hostinger conectada. Troque a chave pelo painel, em Ajustes, Provedor.')
    const data = { provider: 'hostinger', secret: { token: input().trim() }, ...(name ? { name } : {}) }, account = old[0] ? await accounts.change(old[0].id, data) : await accounts.add(data)
    console.log((old[0] ? 'Token trocado na conta ' : 'Conta conectada: ') + account.name + ' (final ' + account.tail + '). Reinicie o painel para ele usar.')
  } finally { await pool.end() }
}

const RELAY_HELP = `Uso: otg setup relay --domain otg.exemplo.com [opções]

Instala ou atualiza o painel neste servidor, com Docker: o painel, o banco e uma cópia do banco por dia.

  --domain <domínio>   endereço do painel; o DNS dele já precisa apontar para este servidor
  --dir <pasta>        onde ficam configuração e cópias (padrão: ~/otg-painel)
  --proxy <modo>       caddy: um Caddy só para o painel, com certificado automático (padrão com as portas 80 e 443 livres)
                       network: um proxy seu, em Docker; diga em --network a rede em que ele está
                       local: só responde nesta máquina, para um proxy seu fora do Docker (padrão com as portas ocupadas)
  --network <rede>     a rede do Docker em que o proxy alcança o painel (também OTG_PROXY_NETWORK; padrão no modo network: caddy-net)
  --port <porta>       a porta do modo local (padrão: 8787)`
type Proxy = 'caddy' | 'network' | 'local'

const busy = (port: number) => new Promise<boolean>(done => {
  const probe = createConnection({ port, host: '127.0.0.1', timeout: 1500 })
  const end = (value: boolean) => { probe.destroy(); done(value) }
  probe.once('connect', () => end(true)).once('error', () => end(false)).once('timeout', () => end(false))
})
/** The folder of the panel without the key of the vault, which would open everything that is closed in the copy of the database. */
const STATE = 'cd /var/lib/otg && find . -mindepth 1 -maxdepth 1 ! -name secret.key -exec tar -cf - {} +'
const values = (text: string) => Object.fromEntries(text.split('\n').flatMap(line => { const part = /^([A-Z_]+)=(.*)$/.exec(line.trim()); return part ? [[part[1], part[2]]] : [] }))
function save(path: string, content: string) {
  writeFileSync(path + '.tmp', content, { mode: 0o600 }); chmodSync(path + '.tmp', 0o600); renameSync(path + '.tmp', path)
}

type Docker = (command: string[], options?: { input?: string | Buffer; quiet?: boolean; into?: number }) => { ok: boolean; out: string; wrong?: string }
/**
 * Puts back the version that was in use: its image, its folder and the database as it was. The new one may already have changed the tables, and the
 * old one would not open them. The copy is restored beside the database in use and only then takes its place. Returns what stopped it.
 */
function goBack(docker: Docker, image: string, { dump, state }: { dump: string; state: string }): string | undefined {
  const sql = (text: string) => `psql -v ON_ERROR_STOP=1 -qd postgres -c "${text}"`
  const steps: [string, () => boolean][] = [
    ['parar a versão nova', () => docker(['compose', 'stop', 'relay']).ok],
    ['ligar o banco', () => docker(['compose', 'up', '-d', '--no-build', '--wait', 'db', 'backup']).ok],
    ['restaurar o banco', () => docker(['compose', 'exec', '-T', 'backup', 'sh', '-ec', `dropdb --if-exists --force otg_volta; createdb otg_volta; pg_restore --exit-on-error -d otg_volta ${dump}; dropdb --if-exists --force otg_nova; ${sql("select pg_terminate_backend(pid) from pg_stat_activity where datname = 'otg'")}; ${sql('alter database otg rename to otg_nova')}; ${sql('alter database otg_volta rename to otg')}`], { quiet: true }).ok],
    ['restaurar a pasta do painel', () => docker(['compose', 'run', '--rm', '-T', '--no-deps', '--entrypoint', 'tar', 'relay', '-C', '/var/lib/otg', '-xf', '-'], { input: readFileSync(state), quiet: true }).ok],
    ['recuperar a imagem de antes', () => docker(['tag', image + ':antes', image], { quiet: true }).ok],
    ['ligar a versão de antes', () => docker(['compose', 'up', '-d', '--no-build', '--wait']).ok],
  ]
  for (const [what, step] of steps) if (!step()) return what
  // The database of the version that did not start: nobody used it.
  docker(['compose', 'exec', '-T', 'backup', 'dropdb', '--if-exists', '--force', 'otg_nova'], { quiet: true })
}

export async function runSetupRelay(args: string[]) {
  if (args.includes('--help')) return console.log(RELAY_HELP)
  const given: Record<string, string> = {}
  for (let i = 0; i < args.length; i += 2) {
    if (!['--domain', '--dir', '--proxy', '--network', '--port'].includes(args[i])) throw new Error('Opção desconhecida: ' + args[i])
    if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`Faltou o valor para ${args[i]}.`)
    given[args[i].slice(2)] = args[i + 1]
  }
  const folder = resolve(given.dir ?? join(homedir(), 'otg-painel')), envFile = join(folder, '.env'), relayFile = join(folder, 'relay.json'), source = appFolder('painel')
  const before = existsSync(envFile) ? readFileSync(envFile, 'utf8') : undefined, old = before === undefined ? undefined : values(before)
  const domain = given.domain ?? old?.OTG_DOMAIN, port = Number(given.port ?? old?.OTG_LOCAL_PORT ?? 8787)
  if (!domain || !/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(domain)) throw new Error('Diga o domínio do painel, como --domain otg.exemplo.com.')
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) throw new Error('Porta inválida.')

  const docker = (command: string[], { input, quiet = false, into }: { input?: string | Buffer; quiet?: boolean; into?: number } = {}) => {
    const { status, stdout, stderr } = spawnSync('docker', command, { cwd: existsSync(folder) ? folder : undefined, input, encoding: 'utf8', stdio: [input === undefined ? 'ignore' : 'pipe', into ?? (quiet ? 'pipe' : 'inherit'), quiet ? 'pipe' : 'inherit'], maxBuffer: 1 << 26 })
    return { ok: status === 0, out: String(stdout ?? '').trim(), wrong: String(stderr ?? '').trim().split('\n').at(-1) }
  }
  if (!docker(['compose', 'version'], { quiet: true }).ok) throw new Error('Falta o Docker com o Compose neste servidor. Instale como a página docs.docker.com/engine/install explica e rode de novo.')
  if (!docker(['info', '--format', '{{.ID}}'], { quiet: true }).ok) throw new Error('Este usuário não fala com o Docker. Rode como root, ou com um usuário que possa usar o Docker.')

  const proxy = (given.proxy ?? old?.OTG_PROXY ?? (await busy(80) || await busy(443) ? 'local' : 'caddy')) as Proxy
  if (!['caddy', 'network', 'local'].includes(proxy)) throw new Error('--proxy aceita caddy, network ou local.')
  if (proxy === 'local' && !old && await busy(port)) throw new Error(`A porta ${port} já está em uso. Escolha outra com --port.`)
  // What was asked now comes first. The saved network belongs to the mode it was saved with: another proxy does not reach it.
  const network = given.network || process.env.OTG_PROXY_NETWORK || ((old?.OTG_PROXY ?? proxy) === proxy && old?.OTG_PROXY_NETWORK) || (proxy === 'network' ? 'caddy-net' : 'otg-painel')
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(network)) throw new Error('Nome de rede inválido em --network.')
  // To the Compose, a variable of the terminal is worth more than the .env.
  process.env.OTG_PROXY_NETWORK = network

  mkdirSync(join(folder, 'backups'), { recursive: true, mode: 0o700 })
  chmodSync(folder, 0o700)
  const compose = ['compose.yaml', ...(proxy === 'caddy' ? ['compose.caddy.yaml'] : proxy === 'local' ? ['compose.local.yaml'] : [])].map(name => join(source, 'deploy', name))
  // The password of the database is written once: the database keeps the first one it got.
  const next = { ...old, OTG_DB_PASSWORD: old?.OTG_DB_PASSWORD || randomBytes(32).toString('hex'), OTG_DOMAIN: domain, OTG_PROXY: proxy, OTG_PROXY_NETWORK: network, OTG_LOCAL_PORT: String(port), OTG_SOURCE: source, OTG_PANEL_DIR: folder,
    COMPOSE_PROJECT_NAME: old?.COMPOSE_PROJECT_NAME || 'otg-painel', COMPOSE_FILE: compose.join(':') }
  save(envFile, '# Escrito por "otg setup relay". Guarde a senha do banco também fora deste servidor.\n' + Object.entries(next).map(([name, value]) => name + '=' + value).join('\n') + '\n')
  if (!existsSync(relayFile)) save(relayFile, readFileSync(join(source, 'deploy/relay.example.json'), 'utf8'))
  // The service inside runs as user 1000 and refuses a file that others could read.
  if (statSync(relayFile).uid !== 1000) try { chownSync(relayFile, 1000, 1000) } catch { throw new Error(`O painel roda como o usuário 1000, que precisa ser o dono da configuração. Rode: sudo chown 1000:1000 ${relayFile}  e depois este comando de novo.`) }

  let copy: { dump: string; state: string } | undefined
  // Nothing is replaced yet: the configuration that was in use has to stay in use.
  const stop = (reason: string) => { if (before !== undefined) save(envFile, before); return new Error(reason) }
  const running = docker(['compose', 'ps', '-q', 'db'], { quiet: true })
  if (!running.ok) throw stop('O Compose não aceitou a configuração: ' + (running.wrong || 'sem motivo'))
  if (old && running.out) {
    // Taken before the new version touches anything: it is what the previous one can open.
    const stamp = new Date().toISOString().slice(0, 23).replace(/[:T.]/g, '-'), base = '/backups/antes-' + stamp, state = join(folder, 'backups', 'antes-' + stamp + '-estado.tar')
    const dumped = docker(['compose', 'exec', '-T', 'backup', 'sh', '-c', `umask 077; pg_dump -Fc -f ${base}.dump`]).ok
    // The key never leaves the volume, not even for a moment: an interruption here would leave it beside the copy of the database.
    let file: number | undefined
    try { if (dumped) file = openSync(state, 'wx', 0o600) } catch (error) { throw stop('A cópia do banco falhou. Nada foi trocado. ' + (error as Error).message) }
    try { if (file === undefined || !docker(['compose', 'exec', '-T', 'relay', 'sh', '-c', STATE], { into: file }).ok) { rmSync(state, { force: true }); throw stop('A cópia do banco falhou. Nada foi trocado.') } }
    finally { if (file !== undefined) closeSync(file) }
    copyFileSync(relayFile, join(folder, 'backups', 'antes-' + stamp + '-relay.json'))
    copy = { dump: base + '.dump', state }
    console.log('Cópia de antes em ' + join(folder, 'backups', 'antes-' + stamp + '.dump') + '. A chave do cofre não vai nela: guarde-a em outro lugar, como docs/instalacao.md explica.')
  }
  if (!docker(['network', 'inspect', network], { quiet: true }).ok && !docker(['network', 'create', network], { quiet: true }).ok) throw stop('Não consegui criar a rede ' + network + ' no Docker.')
  console.log('Construindo e ligando o painel. Na primeira vez leva alguns minutos.')
  // The image of the version in use gets a name of its own: building gives the one it has to the new version, and Docker may drop an image without a name.
  const serving = copy ? docker(['compose', 'ps', '-q', 'relay'], { quiet: true }).out.split('\n')[0] : '', image = serving ? docker(['inspect', '--format', '{{.Image}}', serving], { quiet: true }).out : ''
  const name = next.COMPOSE_PROJECT_NAME + '-relay', kept = Boolean(image) && docker(['tag', image, name + ':antes'], { quiet: true }).ok
  if (!docker(['compose', 'build']).ok) {
    if (copy) throw stop('A versão nova não foi construída. Nada foi trocado: o painel continua no ar como estava. O motivo está acima.')
    throw new Error('O painel não foi construído. O motivo está acima; corrija e rode este comando de novo.')
  }
  // From here on what is in the containers is the new version, even if it does not start: the installer no longer goes back alone.
  const switched = process.env.OTG_SWITCHED_FILE
  if (switched) writeFileSync(switched, '')
  if (!docker(['compose', 'up', '-d', '--wait']).ok) {
    const failed = 'O painel não ligou na versão nova.'
    docker(['compose', 'logs', '--tail', '30', 'relay'])
    if (!copy || !before || !kept) throw new Error(failed + ' O motivo está acima; corrija e rode este comando de novo.')
    console.log(failed + ' Voltando para a de antes, com o banco de antes.')
    save(envFile, before)
    const wrong = goBack(docker, name, copy)
    if (wrong) throw new Error(`${failed} A volta também parou: ${wrong}. A cópia de antes está em ${join(folder, 'backups')}, e docs/instalacao.md explica como restaurar.`)
    if (switched) rmSync(switched, { force: true })
    throw new Error(failed + ' A versão de antes voltou ao ar, com o banco de antes. O motivo está acima.')
  }
  if (kept) docker(['rmi', name + ':antes'], { quiet: true })
  const inside = (command: string[], input?: string) => docker(['compose', 'exec', '-T', 'relay', 'node', 'src/main.ts', 'setup', 'admin', ...command], { quiet: true, input })
  if (inside(['--state']).out === 'pending') {
    if (process.stdin.isTTY) {
      // By the input: neither the password nor the name is in an argument.
      await firstAccount(async account => { const sent = inside(['--stdin'], JSON.stringify(account)); return sent.ok ? undefined : sent.wrong || 'O painel não aceitou estes dados.' })
      console.log('Conta do administrador ativada.')
    } else {
      const { ok, out } = inside(['--code'])
      if (!ok) throw new Error('O painel ligou, mas não deu o código da primeira conta. Rode de novo.')
      console.log(`Código para ativar a conta do administrador. Vale 24 horas e uma vez só:\n\n  ${out}\n\nAbra https://${domain}/#/ativar e digite o código.`)
    }
  }
  if (proxy !== 'caddy') {
    const upstream = proxy === 'network' ? 'project-otg-relay:8787' : '127.0.0.1:' + port
    console.log(`\nNo seu servidor web, mande https://${domain} para ${upstream}. No Caddy, a partir de ${join(source, 'deploy/Caddyfile')}:\n\n  ${domain} {\n    header Strict-Transport-Security "max-age=31536000"\n    reverse_proxy ${upstream}\n  }\n`)
  }
  const answers = await fetch(`https://${domain}/health`, { signal: AbortSignal.timeout(20_000) }).then(answer => answer.ok, () => false)
  console.log(answers ? `Pronto: https://${domain}. Entre e escolha Máquinas, Adicionar máquina.` : `O painel está ligado neste servidor, mas https://${domain} ainda não responde. Confira se o DNS aponta para cá e se as portas 80 e 443 estão abertas.`)
  console.log(`Configuração e cópias do banco: ${folder}`)
}
