import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { ALERT_LIMITS, PROTOCOL, type MachineInfo, type Principal } from '../../shared/contract.ts'
import type { DevInput, DevReport, DevServer } from '../../shared/dev.ts'
import { HttpError, type Data } from '../../src/common.ts'
import { devModule, devOf } from '../../src/dev/index.ts'
import { devTiming, machineMemory } from '../../src/dev/servers.ts'
import { unitPlaces } from '../../src/dev/units.ts'
import { createDispatch, type HostContext, type ProjectPlace } from '../../src/modules.ts'
import { Store } from '../../src/store.ts'
import { person } from '../people.ts'

export async function until<T>(check: () => T | undefined | false | Promise<T | undefined | false>, ms = 20_000): Promise<T> {
  for (const end = performance.now() + ms; performance.now() < end; await wait(15)) { const value = await check(); if (value) return value }
  throw new Error('Tempo de espera do teste excedido.')
}
export const alive = (pid: number) => { try { return !/^\d+ \(.*\) Z/s.test(readFileSync('/proc/' + pid + '/stat', 'utf8')) } catch { return false } }

/** A site that tells who it is, with a child that would stay behind. It obeys the files that the test leaves in its folder. */
export const SITE = `import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
appendFileSync('partidas', process.pid + '\\n')
writeFileSync('ambiente.json', JSON.stringify(process.env))
if (existsSync('quebra')) { console.error('Falta a tabela pedidos'); process.exit(3) }
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: existsSync('solto') })
writeFileSync('filho', String(child.pid))
console.log('abrindo \\x1b[32mverde\\x1b[0m')
if (existsSync('mudo')) setInterval(() => {}, 1000)
else createServer((request, reply) => { reply.end(readFileSync('nome', 'utf8') + ' ' + request.method + ' ' + request.headers.host) }).listen(Number(existsSync('teimoso') ? readFileSync('teimoso', 'utf8') : process.env.PORT), '127.0.0.1')
`

const RUN = (root: string) => `#!/bin/sh
{ printf '%s\\n' "$@"; echo ==; } >>"${root}/unidades"
unit=''; dir=/; log=/dev/null
while [ "$1" != -- ]; do
  case "$1" in --unit=*) unit="\${1#--unit=}.service" ;; --working-directory=*) dir="\${1#--working-directory=}" ;; --property=StandardOutput=append:*) log="\${1#--property=StandardOutput=append:}" ;; esac
  shift
done
shift
mkdir -p "${root}/un" "${root}/cgroup/$unit"
cd "$dir" || exit 1
export CHAVE_DO_GERENTE=segredo-do-gerente
setsid "$@" >>"$log" 2>&1 </dev/null &
echo $! >"${root}/un/$unit"
`
const CTL = (root: string) => `#!/bin/sh
[ -e "${root}/sem-systemd" ] && exit 1
[ "$1" = --user ] || exit 1
shift; verb=$1; shift
case "$verb $*" in "show --property=Version --value") echo 255.4; exit 0 ;; esac
members() { ps -o pid=,stat= -s "$1" 2>/dev/null | awk '$2 !~ /^Z/ { print $1 }'; }
# As the real one: a unit ends with its main process, and what it left behind ends with it.
running() {
  [ -e "${root}/un/$1" ] || return 1
  main=$(cat "${root}/un/$1"); all=$(members "$main")
  for one in $all; do [ "$one" != "$main" ] || return 0; done
  [ -z "$all" ] || kill -9 $all 2>/dev/null
  return 1
}
case $verb in
  show)
    for unit in "$@"; do case $unit in --*) continue ;; esac
      if running "$unit"; then members "$(cat "${root}/un/$unit")" >"${root}/cgroup/$unit/cgroup.procs"; printf 'Id=%s\\nActiveState=active\\nControlGroup=/%s\\n\\n' "$unit" "$unit"
      else printf 'Id=%s\\nActiveState=inactive\\nControlGroup=\\n\\n' "$unit"; fi
    done ;;
  stop)
    echo "$1" >>"${root}/paradas"
    running "$1" || exit 0
    turn=0
    while running "$1" && [ $turn -lt 100 ]; do kill $all 2>/dev/null; sleep 0.05; turn=$((turn + 1)); done
    rm -f "${root}/un/$1" ;;
  list-units) for file in "${root}"/un/*; do unit=$(basename "$file"); running "$unit" && echo "$unit loaded active running OTG"; done; exit 0 ;;
  *) exit 1 ;;
esac
`

/** A machine with its own folder, its own start and a systemd that only this test sees. */
export function devWorld(t: TestContext, { systemd = true, names = ['Loja'], config = {} }: { systemd?: boolean; names?: string[]; config?: Data } = {}) {
  const root = mkdtempSync('/tmp/xd-'), bin = join(root, 'bin'), kept = { ...process.env }, timing = { ...devTiming }, places = { ...unitPlaces }, memory = machineMemory.read
  const program = (name: string, text: string) => writeFileSync(join(bin, name), text, { mode: 0o755 })
  mkdirSync(bin); mkdirSync(join(root, 'tmp')); mkdirSync(join(root, 'run/systemd'), { recursive: true })
  for (const name of ['systemctl', 'systemd-run', 'loginctl', 'docker', 'podman', 'sudo', 'crontab']) program(name, '#!/bin/sh\nexit 1\n')
  if (systemd) { program('systemd-run', RUN(root)); program('systemctl', CTL(root)) }
  writeFileSync(join(root, 'boot'), 'a1a1a1a1-0000-4000-8000-000000000001\n')
  Object.assign(process.env, { HOME: root, TMPDIR: join(root, 'tmp'), PATH: bin + ':/usr/bin:/bin', OTG_BOOT_ID_FILE: join(root, 'boot'), XDG_RUNTIME_DIR: join(root, 'run'), OTG_CHAVE: 'chave-plantada', STRIPE_SECRET: 'sk_plantada' })
  delete process.env.OTG_STATE_DIR
  Object.assign(devTiming, { tickMs: 60, probeMs: 30, againMs: 30, waitMs: 60, goneMs: 300 })
  Object.assign(unitPlaces, { cgroup: join(root, 'cgroup'), system: join(root, systemd ? 'run/systemd' : 'nao-ha'), stopMs: 4000 })
  machineMemory.read = () => ({ total: 16 * 1024 ** 3, available: 8 * 1024 ** 3 })

  const projects: ProjectPlace[] = names.map(name => { const id = name.toLowerCase(), path = join(root, 'p', id); mkdirSync(path, { recursive: true }); writeFileSync(join(path, 'nome'), name); writeFileSync(join(path, 'server.mjs'), SITE); return { id, name, path } })
  const file = join(root, 'db.sqlite'), told: Data[] = [], state = { sessions: [] as { id: string; title: string; project: string; running: boolean; owner: null }[], quiet: false }
  const settings = { id: 'casa', database: file, relay: { url: 'https://painel.exemplo.com', token: 'x' }, ...config }
  let store = new Store(file), made = open()

  function open() {
    const context = {
      config: { ...settings }, stateDir: root, db: store.db, machine: () => ({ id: 'casa', name: 'Casa', otg: { version: '0', protocol: PROTOCOL }, limits: ALERT_LIMITS }) as unknown as MachineInfo,
      projects: () => projects, addProject: () => { throw new Error('Fora deste teste.') }, removeProject() {}, locks: () => ({ ops: true, terminal: true, desktop: true }), folder: () => root,
      publish: (type: string, data: Data) => { told.push({ type, ...data }) }, live() {}, watched: () => true, sessions: () => state.sessions, activity: () => ({ talks: [], servers: [], tunnels: [] }), save() {},
      services: { work: { quiet: () => state.quiet } },
    } as unknown as HostContext
    const module = devModule(context)
    return { context, module, dispatch: createDispatch([module], { locks: context.locks, released: () => false }) }
  }
  async function ask(method: 'GET' | 'POST', body?: DevInput, who: Principal = person('admin')): Promise<{ status: number; body: Data }> {
    try { const { status = 200, body: said } = await made.dispatch({ method, path: '/v1/dev', token: 't', principal: who, at: Date.now(), ...(body ? { body } : {}) } as unknown as Parameters<typeof made.dispatch>[0], who); return { status, body: said as Data } }
    catch (error) { if (error instanceof HttpError) return { status: error.status, body: { error: error.message, ...error.data } }; throw error }
  }
  const world = {
    root, bin, projects, told, state, program,
    get servers() { return devOf(made.context.services)!.servers }, get control() { return devOf(made.context.services)! }, get context() { return made.context }, get store() { return store },
    folder: (id = projects[0]!.id) => projects.find(project => project.id === id)!.path,
    /** Leaves in the folder of a project what its server obeys. */
    leave(name: string, text = '', id?: string) { writeFileSync(join(world.folder(id), name), text) },
    read(name: string, id?: string) { const path = join(world.folder(id), name); return existsSync(path) ? readFileSync(path, 'utf8').trim() : '' },
    log: (name: string) => existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '',
    ask, list: async (who?: Principal) => (await ask('GET', undefined, who)).body as unknown as DevReport,
    act: async (body: DevInput, who?: Principal) => { const { status, body: said } = await ask('POST', body, who); if (status !== 200) throw new Error(status + ' ' + said.error); return said },
    up: (id: string) => world.act({ action: 'up', project: world.servers.get(id)?.project ?? '', id }),
    /** Registers one with the site of the test. */
    async make(more: Partial<Extract<DevInput, { action: 'configure' }>> = {}): Promise<DevServer> { return (await world.act({ action: 'configure', project: projects[0]!.id, name: 'web', command: [process.execPath, 'server.mjs'], ...more })).server },
    one: async (id: string) => (await world.list()).items.find(item => item.id === id)!,
    reach: (id: string, wanted: DevServer['state']) => until(async () => { const one = await world.one(id); return one.state === wanted && one }).catch(async error => { throw new Error(error.message + ' ' + JSON.stringify(await world.one(id)) + '\n' + world.servers.lines(id).join('\n')) }),
    start() { made.module.start!() },
    /** The OTG leaves and comes back. With another boot, it was the machine. */
    async restart({ machine = false } = {}) {
      await made.module.close!()
      if (machine) { for (const pid of world.pids()) try { process.kill(pid, 'SIGKILL') } catch { /* It had ended. */ } await until(() => !world.pids().some(alive)); writeFileSync(join(root, 'boot'), 'b2b2b2b2-0000-4000-8000-' + String(performance.now() * 1000 | 0).padStart(12, '0') + '\n') }
      store.close(); store = new Store(file); made = open(); made.module.start!()
    },
    /** Every process that the sites of this test opened. */
    pids: () => projects.flatMap(({ id }) => [...world.read('partidas', id).split('\n'), world.read('filho', id)]).filter(Boolean).map(Number),
  }
  t.after(async () => {
    await made.module.close!()
    for (const { id } of world.servers.rows()) await world.servers.down(id).catch(() => {})
    for (const pid of world.pids()) if (alive(pid)) try { process.kill(pid, 'SIGKILL') } catch { /* It had ended. */ }
    store.close()
    for (const name of Object.keys(process.env)) if (!(name in kept)) delete process.env[name]
    Object.assign(process.env, kept); Object.assign(devTiming, timing); Object.assign(unitPlaces, places); machineMemory.read = memory
    rmSync(root, { recursive: true, force: true })
  })
  return world
}
