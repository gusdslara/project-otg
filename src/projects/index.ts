import { existsSync, mkdirSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { availableParallelism, homedir, loadavg } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { reaches, type Known, type Principal, type ProjectDetail, type ProjectInfo, type ProjectUsage, type Ready, type Tech, type Text, type Unit } from '../../shared/contract.ts'
import { HttpError, id, object, reply, string, type Data } from '../common.ts'
import { placeOf, providerOf, webOf } from '../../shared/forge.ts'
import { createProject, gitlabProjects, NO_ACCOUNT } from '../forge/gitlab-projects.ts'
import { gitlabRepo, signedHosts } from '../forge/gitlab-hosts.ts'
import { wholeMachine } from '../scope.ts'
import { detectTest } from '../engine/discover.ts'
import { repositories } from '../integrations.ts'
import { parseCommand } from '../kanban/command.ts'
import type { MachineMeasures } from '../machine/index.ts'
import { reachOf, unitFor } from '../machine/view.ts'
import type { Call, HostContext, HostModule, ModuleFactory, ProjectPlace } from '../modules.ts'
import { isFolder } from '../repos.ts'
import { follow, OpError, run, which } from '../system/exec.ts'
import type { OpHandle } from '../system/operation.ts'
import { canScan, checkDependencies, createNewest, worstOf, type Report } from './dependencies.ts'
import { readProject } from './files.ts'
import { installsOf } from './install.ts'
import { createPublished } from './published.ts'
import { createReader, TOO_HEAVY } from './reader.ts'
import { languagesOf } from './stack.ts'
import { createTraffic } from './traffic.ts'

/** What was read from the folder of a project, kept until one of its files changes. */
interface Read { at: number; mark: string; stack: Tech[]; repo?: string; canTest: boolean; packages: number; manifest?: string; /** Why its files could not be read. */ trouble?: Text }
type Link = { machine: string; project: string }

const AGAIN_MS = 20_000, HEAVY_MS = 10 * 60_000, LANGUAGES_MS = 10 * 60_000, BEAT_MS = 15 * 60_000, DAY = 86_400_000, HOUR = 3_600_000, TEST_MS = 60 * 60_000, START_MS = 60 * 60_000
const NOT_HERE = 'Projeto não encontrado nesta máquina.', OFF = 'A consulta de dependências está desligada no host.json desta máquina.'
const lacking = (unknown: 'unsupported' | 'denied' | 'error' | 'pending', text?: string): { unknown: typeof unknown; why?: Text } => ({ unknown, ...(text ? { why: { text } } : {}) })

/** The address to clone from and the name of its folder. A password in the address would stay written in the repository. */
export function source(value: unknown): { url: string; name: string; shown: string } {
  const text = string(value, 'Repositório', 500).trim()
  let url: string | undefined
  if (/^[\w][\w.-]*\/[\w.-]+$/.test(text)) url = 'https://github.com/' + text.replace(/\.git$/, '') + '.git'
  else if (providerOf(text) === 'gitlab') url = webOf(text.replace(/\.git$/, '')) + '.git'
  else if (/^git@[a-z0-9][\w.-]*:[\w~][\w./~-]*$/i.test(text)) url = text
  else try {
    const { protocol, username, password, search, hash, pathname } = new URL(text)
    if (username || password) throw new HttpError(400, 'O endereço não pode ter senha nem token. Entre na conta do GitHub ou do GitLab em Ferramentas.')
    // A page inside of a project of GitLab, such as /-/tree/main, is still that project.
    const inside = pathname.indexOf('/-/')
    if (protocol === 'https:' && inside > 0 && placeOf(new URL(text).host + pathname.slice(0, inside))) url = 'https://' + new URL(text).host + pathname.slice(0, inside) + '.git'
    else if (protocol === 'https:' && !search && !hash && /^(\/[\w.~-]+){2,}\/?$/.test(pathname)) url = text.replace(/\/$/, '')
  } catch (error) { if (error instanceof HttpError) throw error }
  const name = url?.split(/[/:]/).at(-1)!.replace(/\.git$/, '') ?? ''
  if (!url || !/^\w[\w.-]*$/.test(name)) throw new HttpError(400, 'Escreva dono/repositório ou o endereço https do repositório.')
  return { url, name, shown: gitlabRepo(url) ?? url.replace(/^https:\/\/(github\.com\/)?|^git@/, '').replace(/\.git$/, '') }
}

/** The account of this machine in a server, for one command of git. The token does not pass through here. */
const gitlabCredential = (host: string) => ['-c', 'credential.https://' + host + '.helper=', '-c', 'credential.https://' + host + '.helper=!glab auth git-credential']

export function createProjects(context: HostContext): HostModule {
  const { db } = context, reads = new Map<string, Read>(), reading = new Map<string, Promise<Read>>(), spoken = new Map<string, { at: number; list: ProjectDetail['languages'] }>()
  const busy = new Map<string, Set<'disk' | 'dependencies'>>(), failed = new Map<string, Text>(), ending = new AbortController(), newest = createNewest(db, ending.signal), testing = new Set<string>(), cloning = new Set<string>()
  const reader = createReader(), traffic = createTraffic(typeof context.config.caddyAdmin === 'string' ? context.config.caddyAdmin : undefined)
  const measures = () => context.services.metrics as MachineMeasures | undefined
  const changed = () => { if (!ending.signal.aborted) context.publish('projects', {}) }
  const published = createPublished({
    db, config: context.config, projects: context.projects, clues: reader.clues, watched: context.watched, changed,
    addresses: () => { const { address, addresses } = context.machine(); return [...new Set([...addresses ?? [], ...address ? [address] : []])] },
  })
  const save = (project: string, what: string, data: unknown) => { if (!ending.signal.aborted) db.prepare('INSERT OR REPLACE INTO project_facts VALUES (?, ?, ?, ?)').run(project, what, JSON.stringify(data), Date.now()) }
  const load = <T>(project: string, what: string): { data: T; at: number } | undefined => {
    const row = db.prepare('SELECT data, at FROM project_facts WHERE project = ? AND what = ?').get(project, what)
    try { return row && { data: JSON.parse(String(row.data)) as T, at: Number(row.at) } } catch { return undefined }
  }

  // ---------- what the folder says ----------

  function look({ id: project, path }: ProjectPlace): Promise<Read> {
    return reading.get(project) ?? (() => {
      const work = (async () => {
        const before = reads.get(project)
        let next: Read
        try {
          const { mark, stack, packages, manifest, repo, canTest } = await reader.look(path, before?.mark)
          next = { at: Date.now(), mark, stack: stack ?? before!.stack, packages: packages ?? before!.packages, canTest, ...(repo ? { repo } : {}), ...((stack ? manifest : before!.manifest) ? { manifest: stack ? manifest : before!.manifest } : {}) }
        } catch (error) {
          // What was known stands, and it is only tried again later: it would take as long as this time.
          next = { stack: [], canTest: false, packages: 0, ...before, at: Date.now() + HEAVY_MS, mark: '', trouble: error instanceof OpError ? error.text : { text: TOO_HEAVY } }
        }
        reads.set(project, next)
        if (before && (before.mark !== next.mark || before.repo !== next.repo || before.canTest !== next.canTest)) changed()
        return next
      })().finally(() => { reading.delete(project) })
      reading.set(project, work)
      return work
    })()
  }
  /** What is known now; what is old is read again without anybody waiting. */
  function known(place: ProjectPlace): Read | Promise<Read> {
    const now = reads.get(place.id)
    if (!now) return look(place)
    if (Date.now() - now.at > AGAIN_MS) void look(place).catch(() => {})
    return now
  }

  // ---------- what a person sees ----------

  const usageOf = (project: string, units: Unit[], urls: string[]): ProjectUsage => {
    const now = measures()?.usage(project), disk = measures()?.disk?.(project), volumes = units.reduce((sum, unit) => sum + (unit.volumeBytes ?? 0), 0)
    // A site made of files has no process: the only thing it uses besides the disk is the network of the web server.
    const idle = lacking('unsupported', units.some(unit => unit.state === 'running') ? 'Só arquivos: quem responde é o servidor web.' : 'Nada deste projeto está rodando agora.')
    const site = traffic.of(urls)
    return {
      cpu: now?.cpu ?? idle, ram: now?.ram ?? idle, net: now?.net && 'value' in now.net ? now.net : site ?? now?.net ?? idle,
      disk: disk ? { value: { total: disk.data.total + volumes, redo: disk.data.redo }, at: disk.at } : lacking('pending', 'O disco ainda não foi medido.'),
    }
  }
  const on = () => context.config.dependencies !== false
  function reportOf(project: string, { packages, manifest, trouble }: Read): Known<Report> {
    const error = failed.get(project), last = load<Report>(project, 'dependencies')
    if (!packages) return trouble ? { unknown: 'error', why: trouble } : manifest ? { unknown: 'unsupported', why: { text: 'Há {{file}}, mas falta um arquivo de trava (lockfile) que o OTG leia. Sem ele não dá para saber a versão exata de cada pacote.', params: { file: manifest } } } : lacking('unsupported', 'Nenhum arquivo de dependências que o OTG conheça.')
    // A check that failed does not take away what the one before it found, which says its time.
    if (last) return { value: last.data, at: last.at }
    if (error) return { unknown: 'error', why: error }
    return busy.get(project)?.has('dependencies') ? lacking('pending', 'Conferindo agora.') : on() ? lacking('pending', 'Ainda não conferidas.') : lacking('unsupported', OFF)
  }
  const map = <T, R>(item: Known<T>, change: (value: T) => R): Known<R> => 'value' in item ? { value: change(item.value), at: item.at } : item
  const denied = lacking('denied', 'Seu perfil não vê as medidas desta máquina.')

  function infoOf(place: ProjectPlace, read: Read, all: Unit[], who: Principal): ProjectInfo {
    const units = all.filter(unit => unit.project === place.id), whole = who.can.includes('machines.view'), up = units.filter(unit => unit.state === 'running' || unit.state === 'starting')
    const urls = [...new Set(up.flatMap(unit => unit.urls))], deploy = context.machine().role === 'deploy'
    // A server started by hand has an address too, by the proxy of the developer, and that is not being published.
    const live = up.some(unit => unit.kind !== 'process' && (deploy || unit.urls.length > 0)), working = up.length > 0 || context.sessions().some(session => session.project === place.id && session.running)
    const out = published.of(place.id, live ? urls : [], whole)
    return {
      id: place.id, name: place.name, ...(whole ? { path: place.path } : {}), ...(read.repo ? { repo: read.repo } : {}), machine: context.machine().id,
      state: units.some(unit => unit.state === 'failed') ? 'failed' : live ? 'live' : working ? 'running' : 'stopped', urls, stack: read.stack,
      usage: whole ? usageOf(place.id, units, urls) : { cpu: denied, ram: denied, disk: denied, net: denied },
      deps: whole ? map(reportOf(place.id, read), ({ items }) => { const bad = items.filter(item => item.issues), worst = worstOf(bad.flatMap(item => item.issues!)); return { vulnerable: bad.length, ...(worst ? { worst } : {}), outdated: items.filter(item => item.jump).length } }) : denied,
      units: units.map(unit => unitFor(unit, whole)), canTest: read.canTest,
      ...(out ? { published: out } : {}),
      // The name of a project of another machine, which this person may not reach there: only who makes the links sees them.
      links: who.can.includes('projects.manage') ? (load<Link[]>(place.id, 'links')?.data ?? []).map(link => ({ ...link, manual: true })) : [],
    }
  }
  const mine = (call: Call) => { const reach = reachOf(call.principal, project => context.projects().find(item => item.id === project)?.path); return context.projects().filter(({ id: project }) => reach(project)) }
  function find(call: Call, value: unknown): ProjectPlace {
    const wanted = id(value, 'Projeto'), place = mine(call).find(item => item.id === wanted)
    // The same answer for what does not exist and for what is of somebody else.
    if (!place) throw new HttpError(404, NOT_HERE)
    return place
  }
  const unitsNow = async () => { void traffic.read(); return await context.services.units?.list().catch(() => []) ?? [] }
  const one = async (place: ProjectPlace, who: Principal) => infoOf(place, await known(place), await unitsNow(), who)

  async function detail(place: ProjectPlace, who: Principal): Promise<ProjectDetail> {
    let languages = spoken.get(place.id)
    if (!languages || Date.now() - languages.at > LANGUAGES_MS) spoken.set(place.id, languages = { at: Date.now(), list: await languagesOf(readProject(place.path)) })
    // All of it is of the same moment: nothing waits from here on, or a check could end between the answer and who is busy.
    const read = await known(place), project = infoOf(place, read, await unitsNow(), who), whole = who.can.includes('machines.view'), report = reportOf(place.id, read), error = failed.get(place.id), last = 'value' in report ? report.value : undefined
    return {
      ...project, languages: languages.list, dependencies: whole ? map(report, ({ items }) => items) : denied,
      ...(whole ? { checks: { from: last?.from ?? [], locked: last?.locked ?? false, total: last?.total ?? read.packages, withheld: last?.withheld ?? 0, ...(last?.partial ? { partial: true as const } : {}), ...(last && error ? { error } : {}), busy: [...busy.get(place.id) ?? []] } } : {}),
    }
  }

  // ---------- what takes long ----------

  const lines = { disk: Promise.resolve() as Promise<unknown>, dependencies: Promise.resolve() as Promise<unknown> }
  /** One of each at a time in the whole machine, since the disk of a big folder takes minutes, and the same thing is never asked twice. */
  function later(project: string, what: 'disk' | 'dependencies', work: () => Promise<unknown>) {
    const now = busy.get(project) ?? new Set()
    if (now.has(what)) return
    busy.set(project, now.add(what))
    lines[what] = lines[what].then(() => ending.signal.aborted ? undefined : work()).catch(error => { console.error('Projetos:', error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida') }).finally(() => { now.delete(what); changed() })
  }
  const weigh = ({ id: project }: ProjectPlace) => later(project, 'disk', async () => { await measures()?.measureDisk?.(project) })
  /** asked: somebody is waiting, so a failure is told. A check that nobody asked for keeps the last answer, which says its time. */
  const check = (place: ProjectPlace, asked: boolean) => later(place.id, 'dependencies', async () => {
    try {
      const { mark, ...found } = await reader.packages(place.path), report = await checkDependencies(found, newest)
      save(place.id, 'dependencies', { ...report, mark })
      failed.delete(place.id)
    } catch (error) {
      if (!(error instanceof OpError)) console.error('Dependências:', error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida')
      if (asked) failed.set(place.id, error instanceof OpError ? error.text : { text: 'Não consegui conferir as dependências deste projeto.' })
    }
  })
  /** Once a day, with the machine at rest, for the projects somebody already asked about. The first check, which downloads the program, is always asked for. */
  function beat() {
    if (!on() || !canScan() || context.watched() || loadavg()[0] > availableParallelism() / 2) return
    const old = context.projects().map(place => ({ place, last: load<Report & { mark?: string }>(place.id, 'dependencies') })).filter(({ place, last }) => last && (Date.now() - last.at > DAY || (Date.now() - last.at > HOUR && last.data.mark !== undefined && reads.get(place.id) && reads.get(place.id)!.mark !== last.data.mark))).sort((a, b) => a.last!.at - b.last!.at)[0]
    if (old) check(old.place, false)
  }

  // ---------- what a person asks for ----------

  /** The real path of a folder this person may use. A link does not take anybody out of their folders. */
  function folderFor(who: Principal, value: unknown, label: string, last = ''): string {
    const path = string(value, label, 4096)
    if (!isAbsolute(path)) throw new HttpError(400, 'Falta o caminho completo da pasta.')
    let real: string | undefined
    try { real = realpathSync(path) } catch { /* Told below, only to who may know about it. */ }
    if (!reaches(who, { project: null, path: join(real ?? path, last) })) throw new HttpError(403, 'Esta pasta está fora do que você alcança. Peça a um administrador.')
    if (!real || !isFolder(real)) throw new HttpError(409, 'Esta pasta não existe nesta máquina.')
    return real
  }
  /** Where the projects already are. */
  function usual(call: Call): string {
    const count = new Map<string, number>()
    for (const { path } of mine(call)) count.set(dirname(path), (count.get(dirname(path)) ?? 0) + 1)
    return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? homedir()
  }

  /** Beside the other projects of the same owner, so a machine keeps the folders of the others. */
  async function beside(call: Call, owner: string): Promise<string | undefined> {
    const count = new Map<string, number>(), all = await Promise.all(mine(call).map(async place => ({ folder: dirname(place.path), repo: (await known(place)).repo })))
    for (const { folder, repo } of all) if (repo?.toLowerCase().startsWith(owner.toLowerCase() + '/')) count.set(folder, (count.get(folder) ?? 0) + 1)
    return [...count].sort((a, b) => b[1] - a[1])[0]?.[0]
  }
  /** Brings the dependencies. What cannot be installed is said and does not stop the rest: the AI that begins now can solve it. */
  async function install(task: OpHandle, path: string): Promise<string[]> {
    const missed: string[] = []
    for (const { folder, ...command } of installsOf(path, which)) {
      const shown = [command.file, ...command.args].join(' ') + (folder ? ' (' + folder + ')' : '')
      task.output('$ ' + shown + '\n')
      try { await follow(task, command) } catch (error) {
        if (task.signal.aborted) throw error
        const why = error instanceof Error ? error.message : 'falhou'
        task.output(why + '\n')
        missed.push(shown + ': ' + why)
      }
    }
    return missed
  }
  /** The project is not on this machine yet, and a conversation is to begin in it: clones, installs and begins, also with nobody watching. */
  async function cloneAndStart(call: Call, body: Data) {
    const start = object(body.start), { talks, tasks } = context.services
    if (!call.principal.can.includes('sessions.write')) throw new HttpError(403, 'Você não tem permissão para isto nesta máquina.')
    if (!talks) throw new HttpError(503, 'Esta máquina ainda não terminou de ligar. Tente de novo.')
    talks.check(start, call.principal)
    const { shown, name } = source(body.repo), parent = body.parent ?? await beside(call, shown.slice(0, Math.max(0, shown.lastIndexOf('/'))))
    const at = download(call, { repo: body.repo, ...(parent === undefined ? {} : { parent }) }, true)
    try {
      return tasks!.start({ op: 'project.clone', title: { text: 'Preparar {{name}} e começar', params: { name } }, steps: [{ text: 'Baixar o repositório' }, { text: 'Colocar no painel' }, { text: 'Instalar as dependências' }, { text: 'Começar a conversa' }],
        who: call.principal, ip: call.ip, params: { repo: shown, path: at.path }, commands: ['git clone ' + at.url + ' ' + at.path], limitMs: START_MS }, async handle => {
        const task = handle as OpHandle, project = await at.run(task)
        task.step(2, 'running')
        const missed = await install(task, project.path)
        if (task.signal.aborted) throw new OpError('Cancelada.')
        task.step(3, 'running')
        const session = await task.firm(() => talks.start(call, { ...start, project: project.id }, missed.length
          ? 'O projeto foi baixado agora nesta máquina. Nem toda dependência foi instalada: ' + missed.join(' · ').slice(0, 1500)
          : 'O projeto foi baixado agora nesta máquina, com as dependências instaladas.'))
        task.began(session)
      })
    } catch (error) { at.release(); throw error }
  }

  function clone(call: Call, body: Data) {
    const at = download(call, body)
    try {
      return context.services.tasks!.start({ op: 'project.clone', title: { text: 'Clonar {{name}}', params: { name: at.shown } }, steps: [{ text: 'Baixar o repositório' }, { text: 'Colocar no painel' }], who: call.principal, ip: call.ip, params: { repo: at.shown, path: at.path }, commands: ['git clone ' + at.url + ' ' + at.path] },
        async handle => { await at.run(handle as OpHandle) })
    } catch (error) { at.release(); throw error }
  }
  /** Checks and keeps the place of a clone. `run` does it, in the first two steps of a task. reuse: the same repository already in that folder is used as it is. */
  function download(call: Call, body: Data, reuse = false) {
    const { url, name, shown } = source(body.repo), parent = folderFor(call.principal, body.parent ?? usual(call), 'Pasta', name), path = join(parent, name)
    if ((existsSync(path) && !reuse) || cloning.has(path)) throw new HttpError(409, 'Já existe uma pasta com este nome ali. Use a opção de pasta que já existe.')
    if (!which('git')) throw new HttpError(409, 'O git não está instalado nesta máquina.')
    const github = /^https:\/\/github\.com\//.test(url) && which('gh')
    const token = github ? (db.prepare("SELECT value FROM settings WHERE name = 'githubToken'").get() as { value: string } | undefined)?.value : undefined
    // The account of a server is only offered to that server.
    const gitlab = url.startsWith('https://') && which('glab') ? signedHosts().find(({ host }) => url.startsWith('https://' + host + '/'))?.host : undefined
    cloning.add(path)
    return {
      url, shown, path, release: () => { cloning.delete(path) },
      async run(task: OpHandle): Promise<ProjectPlace> {
        const part = join(parent, '.' + name + '.otg-' + task.id)
        try {
          task.step(0, 'running')
          if (existsSync(path)) {
            const [repo] = isFolder(path) ? await repositories(path) : []
            if (!reuse || repo?.toLowerCase() !== shown.toLowerCase()) throw new OpError('Já existe uma pasta com este nome ali. Use a opção de pasta que já existe.')
            task.step(1, 'running')
            return context.addProject({ path })
          }
          mkdirSync(part, { mode: 0o755 })
          await follow(task, {
            file: 'git', args: ['-c', 'core.hooksPath=/dev/null', ...(github ? ['-c', 'credential.https://github.com.helper=!gh auth git-credential'] : []), ...(gitlab ? gitlabCredential(gitlab) : []), 'clone', '--no-recurse-submodules', '--', url, part],
            env: { GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'https:ssh', GIT_SSH_COMMAND: 'ssh -oBatchMode=yes', ...(process.env.SSH_AUTH_SOCK ? { SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK } : {}), ...(token ? { GH_TOKEN: token } : {}) },
          }).catch(error => {
            if (error instanceof OpError && /could not read Username|Authentication failed|not found|Permission denied|access rights/i.test(error.message)) throw new OpError(gitlabRepo(url) ? 'Não achei este repositório, ou esta máquina não tem acesso a ele. Confira o nome e a conta do GitLab em Ferramentas.' : 'Não achei este repositório, ou esta máquina não tem acesso a ele. Confira o nome e a conta do GitHub em Ferramentas.')
            throw error
          })
          if (task.signal.aborted) throw new OpError('Cancelada.')
          task.step(1, 'running')
          if (existsSync(path)) throw new OpError('Já existe uma pasta com este nome ali. Use a opção de pasta que já existe.')
          renameSync(part, path)
          const project = context.addProject({ path })
          weigh(project)
          return project
        } finally { cloning.delete(path); rmSync(part, { recursive: true, force: true }) }
      },
    }
  }

  /** Puts on a GitLab a repository that only exists here. Nothing of a folder that already has an origin is touched. */
  async function publish(call: Call, place: ProjectPlace, body: Data) {
    const name = string(body.name, 'Nome', 100).trim(), visibility = body.visibility === undefined ? 'private' : body.visibility
    const host = signedHosts().find(item => item.host === body.host)?.host, group = body.group === undefined ? undefined : string(body.group, 'Grupo', 400).trim()
    if (visibility !== 'private' && visibility !== 'public') throw new HttpError(400, 'Escolha se o projeto é privado ou público.')
    if (!host) throw new HttpError(409, NO_ACCOUNT)
    if (!/^\w[\w.-]*$/.test(name) || /\.(git|atom)$/i.test(name)) throw new HttpError(400, 'O nome do projeto só pode ter letras, números, ponto, hífen e sublinhado.')
    if (group !== undefined && !placeOf(host + '/' + group + '/' + name)) throw new HttpError(400, 'Este grupo não é válido.')
    if (testing.has('publish:' + place.id)) throw new HttpError(409, 'Este projeto já está sendo publicado.')
    const said = async (...args: string[]) => { const { code, out } = await run('git', args, { cwd: place.path }); return code === 0 ? out.trim() : undefined }
    const [inside, branch, commit, origin] = [await said('rev-parse', '--show-prefix'), await said('symbolic-ref', '--short', 'HEAD'), await said('rev-parse', '--verify', 'HEAD'), await said('remote', 'get-url', 'origin')]
    if (inside !== '') throw new HttpError(409, 'Esta pasta não é um repositório git.')
    if (origin !== undefined) throw new HttpError(409, 'Este projeto já tem um repositório de origem.')
    if (!branch || !commit) throw new HttpError(409, 'Faça o primeiro commit em uma branch antes de publicar.')
    const where = host + '/' + (group ? group + '/' : '') + name
    testing.add('publish:' + place.id)
    try {
      return context.services.tasks!.start({ op: 'project.publish', title: { text: 'Publicar {{name}} no GitLab', params: { name: place.name } }, steps: [{ text: 'Criar o projeto no GitLab' }, { text: 'Enviar a branch {{branch}}', params: { branch } }], who: call.principal, ip: call.ip, params: { project: place.id, repo: where, visibility }, commands: ['git remote add origin https://' + where + '.git', 'git push --set-upstream origin ' + branch] }, async handle => {
        const task = handle as OpHandle
        try {
          task.step(0, 'running')
          const repo = await createProject({ host, name, visibility, ...(group ? { group } : {}) }), url = webOf(repo) + '.git'
          if (task.signal.aborted) throw new OpError('Cancelada.')
          task.step(1, 'running')
          await follow(task, { file: 'git', args: ['remote', 'add', 'origin', url], cwd: place.path })
          // Without the code there, the folder goes back to having no origin, and publishing again uses the same empty project.
          try { await follow(task, { file: 'git', args: [...gitlabCredential(host), 'push', '--set-upstream', 'origin', branch], cwd: place.path, env: { GIT_TERMINAL_PROMPT: '0' } }) }
          catch (error) { await run('git', ['remote', 'remove', 'origin'], { cwd: place.path }); throw error }
          context.addProject({ path: place.path })
          reads.delete(place.id); changed()
        } catch (error) { throw error instanceof HttpError ? new OpError(error.message) : error } finally { testing.delete('publish:' + place.id) }
      })
    } catch (error) { testing.delete('publish:' + place.id); throw error }
  }

  function test(call: Call, place: ProjectPlace) {
    const command = detectTest(place.path)
    if (!command) throw new HttpError(409, 'Não achei como rodar os testes deste projeto.')
    if (testing.has(place.id)) throw new HttpError(409, 'Os testes deste projeto já estão rodando.')
    const steps = parseCommand(command)
    testing.add(place.id)
    try {
      return context.services.tasks!.start({ op: 'project.test', title: { text: 'Rodar os testes de {{name}}', params: { name: place.name } }, steps: [{ text: 'Rodar os testes' }], who: call.principal, ip: call.ip, params: { project: place.id }, commands: [command], limitMs: TEST_MS }, async handle => {
        try {
          handle.step(0, 'running')
          for (const { file, args, env } of steps) await follow(handle as OpHandle, { file, args, env: { CI: '1', ...env }, cwd: place.path })
        } finally { testing.delete(place.id) }
      })
    } catch (error) { testing.delete(place.id); throw error }
  }

  function link(place: ProjectPlace, body: Data) {
    const machine = id(body.machine, 'Máquina'), other = body.other === null ? null : id(body.other, 'Projeto')
    if (machine === context.machine().id) throw new HttpError(400, 'Escolha um projeto de outra máquina.')
    const rest = (load<Link[]>(place.id, 'links')?.data ?? []).filter(item => item.machine !== machine)
    if (rest.length >= 50) throw new HttpError(409, 'Este projeto já está ligado a máquinas demais.')
    save(place.id, 'links', other === null ? rest : [...rest, { machine, project: other }])
    changed()
  }

  let timer: NodeJS.Timeout | undefined
  return {
    routes: {
      'GET projects': async call => {
        const places = mine(call), units = await unitsNow(), items: ProjectInfo[] = []
        for (const place of places) items.push(infoOf(place, await known(place), units, call.principal))
        return reply({ items })
      },
      'GET projects/:id': async call => reply({ project: await detail(find(call, call.params.id), call.principal) }),
      'POST projects': async call => {
        const body = object(call.body), who = call.principal
        if (body.action === 'add') {
          const path = folderFor(who, body.path, 'Pasta do projeto'), place = context.addProject({ path, ...(body.name === undefined ? {} : { name: body.name }) })
          if (!measures()?.disk?.(place.id)) weigh(place)
          return reply({ project: await one(place, who) })
        }
        if (body.action === 'clone') return reply({ task: body.start === undefined ? clone(call, body) : await cloneAndStart(call, body) }, 202)
        if (body.action === 'gitlab' || body.action === 'publish') {
          // The account is of the machine: what it reaches is not of who reaches only some projects.
          if (!wholeMachine(who)) throw new HttpError(403, 'Os projetos do GitLab são da conta desta máquina e pedem acesso à máquina inteira.')
          if (body.action === 'gitlab') return reply({ gitlab: await gitlabProjects({ host: body.host === undefined ? undefined : string(body.host, 'Servidor', 260), search: body.search ? string(body.search, 'Busca', 200).trim() : undefined, groups: body.groups === true }) })
        }
        const place = find(call, body.project)
        if (body.action === 'publish') return reply({ task: await publish(call, place, body) }, 202)
        if (body.action === 'test') return reply({ task: test(call, place) }, 202)
        if (body.action === 'remove') { context.removeProject(place.id); reads.delete(place.id); spoken.delete(place.id); failed.delete(place.id); return reply({}) }
        if (body.action === 'link') link(place, body)
        else if (body.action === 'refresh') {
          if (body.what === 'disk') weigh(place)
          else if (body.what === 'stack') { reads.delete(place.id); spoken.delete(place.id); await look(place); changed() }
          else if (body.what === 'dependencies') {
            const { dependencies } = ready()
            if (!dependencies.ready) throw new HttpError(409, dependencies.reason ?? OFF)
            check(place, true)
          } else if (body.what === 'published') await published.refresh(place)
          else throw new HttpError(400, 'Escolha disco, dependências, versões ou publicações.')
        } else throw new HttpError(400, 'Ação desconhecida.')
        return reply({ project: await one(place, who) })
      },
    },
    features: ready,
    start() { timer = setInterval(beat, BEAT_MS).unref(); published.start() },
    close() { clearInterval(timer); ending.abort(); published.close(); reader.close() },
  }
  function ready(): { dependencies: Ready; gitlab: Ready } { return { gitlab: which('glab') && signedHosts().length ? { ready: true } : { ready: false, reason: NO_ACCOUNT }, dependencies: !on() ? { ready: false, reason: OFF } : canScan() ? { ready: true } : { ready: false, reason: 'Não há verificador de dependências para este sistema.' } } }
}

export const projectsModule: ModuleFactory = context => createProjects(context)
