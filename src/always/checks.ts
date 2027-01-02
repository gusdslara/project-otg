import { existsSync, readFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import type { AlwaysCheck, AlwaysFix, AlwaysId } from '../../shared/always.ts'
import type { Text } from '../../shared/contract.ts'
import type { HostContext } from '../modules.ts'
import { cronLine, termuxBootIn } from '../setup.ts'
import { peek, present } from '../system/places.ts'
import { run, which } from '../system/exec.ts'
import { toolsOf } from '../tools/state.ts'
import { endingsIn, watchdogRules } from '../watchdog.ts'
import { keeperOf, nodeOf, type Keeper } from './keeper.ts'

const text = (value: string, params?: Text['params']): Text => params ? { text: value, params } : { text: value }
const FIXABLE = new Set<AlwaysId>(['linger', 'unit', 'node', 'memory', 'docker', 'restarter', 'boot-script', 'wake-lock', 'suspend'])
function check(id: AlwaysId, state: AlwaysCheck['state'], what: Text, details: Text[] = [], fix = FIXABLE.has(id) && (state === 'warn' || state === 'danger')): AlwaysCheck {
  return { id, state, what, ...(details.length ? { details } : {}), ...(fix ? { fix: { op: 'always.fix', params: { items: [id as AlwaysFix] } } } : {}) }
}
const user = () => { try { return userInfo().username } catch { return '' } }

/** A file beside the unit stands over it, and the OTG does not touch what it did not write. */
const above = (dropIns: string[]): Text[] => dropIns.length ? [text('Este arquivo manda mais do que o serviço do OTG: {{path}}.', { path: dropIns.join(' · ') })] : []

async function service(keeper: Keeper & { kind: 'systemd' }): Promise<AlwaysCheck[]> {
  const { version, enabled, survives, lacking, restart = 'always', dropIns } = keeper
  const system = restart === 'no' ? check('systemd', 'danger', text('Se o OTG cair, o systemd não o liga de novo.'), [text('O serviço está com Restart={{value}}, e o certo é Restart=always.', { value: restart }), ...above(dropIns)])
    : restart !== 'always' ? check('systemd', 'warn', text('O systemd só liga o OTG de novo em alguns casos.'), [text('O serviço está com Restart={{value}}, e o certo é Restart=always.', { value: restart }), ...above(dropIns)])
    : version ? check('systemd', 'ok', text('Se o OTG cair, o systemd {{version}} o liga de novo.', { version: String(version) }), version < 254 ? [text('Esta versão tenta sempre a cada 3 s. Da 254 em diante, a espera cresce até 5 min.')] : []) : undefined
  return [
    present('/var/lib/systemd/linger/' + user()) ? check('linger', 'ok', text('O OTG começa com a máquina, sem ninguém entrar nela.'))
      : check('linger', 'danger', text('O OTG só liga quando alguém entra na máquina.'), [text('Depois de um reinício ele fica desligado até alguém entrar, e para quando a última pessoa sai.')]),
    !enabled ? check('unit', 'danger', text('O serviço do OTG não está na partida da máquina.')) : lacking.length ? check('unit', 'warn', text('O serviço do OTG é de uma versão antiga.'), [text('Falta ou sobra nele: {{lines}}.', { lines: lacking.join(' · ') })]) : check('unit', 'ok', text('O serviço do OTG está na partida da máquina.')),
    survives ? check('memory', 'ok', text('Um programa encerrado por falta de memória não derruba o OTG.')) : check('memory', 'warn', text('Se faltar memória e um programa de uma IA for encerrado, o OTG cai junto.'), above(dropIns)),
    ...(system ? [system] : []),
  ]
}

async function node(keeper: Exclude<Keeper, { kind: 'none' }>): Promise<AlwaysCheck> {
  if (keeper.kind === 'systemd' && !keeper.program) return check('node', 'unknown', text('O serviço abre o OTG por outro programa, e não deu para ver o Node.js dele.'), above(keeper.dropIns))
  const found = await nodeOf(keeper.program, keeper.kind === 'systemd' ? keeper.path : undefined)
  if (!found) return check('node', 'danger', text('O Node.js que abre o OTG não existe mais.'), [text('O serviço continua no ar até a próxima parada. Depois dela, não liga.')])
  return found.tied ? check('node', 'warn', text('O serviço depende de uma versão certa do Node.js.'), [text('Trocar ou apagar {{path}} impede o OTG de ligar.', { path: found.path })]) : check('node', 'ok', text('O caminho do Node.js continua valendo.'), [text(found.path)])
}

async function docker({ services }: HostContext): Promise<AlwaysCheck[]> {
  const units = await services.units?.list().catch(() => []) ?? []
  if (!units.some(({ kind }) => kind === 'container') || !which('systemctl')) return []
  const show = async (...scope: string[]) => /^UnitFileState=(\S+)$/m.exec((await run('systemctl', [...scope, 'show', 'docker.service', '-p', 'UnitFileState'])).out)?.[1], found = await show()
  // Podman has no service of its own, and a Docker without root is of the user.
  if (!found) return []
  if (found === 'enabled' || await show('--user') === 'enabled') return [check('docker', 'ok', text('O Docker começa com a máquina.'))]
  return [check('docker', 'danger', text('O Docker não começa com a máquina, e nenhum contêiner volta sem ele.'))]
}

type Script = Keeper & { kind: 'runner' | 'termux' }
/** Whether somebody is there now to start the OTG again. It is asked to otg-host itself: a file that is right says nothing of a service opened by an older one. */
async function kept({ file, text: script }: Script): Promise<AlwaysCheck | undefined> {
  if (!/^ {2}laco\)/m.test(script)) return check('restarter', 'danger', text('Se o OTG cair, nada o liga de novo.'), [text('Esta máquina não usa systemd, e o comando otg-host dela é de uma versão antiga.')])
  const { code } = await run('bash', [file, 'vigiado'])
  if (code === 0) return
  return code === 1 ? check('restarter', 'warn', text('Se o OTG cair agora, nada o liga de novo.'), [text('Ele foi aberto por uma versão antiga ou perdeu o programa que cuida dele. O conserto não o para.')])
    : check('restarter', 'unknown', text('Não deu para ver se há quem ligue o OTG de novo.'))
}
/** On a phone the start is of the Termux:Boot, and with termux-services somebody else keeps it running. */
const onPhone = async (keeper: Script) => await kept(keeper) ?? check('restarter', 'ok', text('Se o OTG cair, o comando otg-host o liga de novo.'))

async function runner(keeper: Script): Promise<AlwaysCheck> {
  const { file } = keeper, now = await kept(keeper)
  if (now?.state === 'danger') return now
  if (!which('crontab')) return check('restarter', 'danger', text('Se a máquina reiniciar, nada liga o OTG.'), [text('Esta máquina não tem systemd nem cron. Ponha no início do sistema: {{command}}', { command: 'bash ' + file + ' partida' })], false)
  if (!(await run('crontab', ['-l'])).out.includes(cronLine(file))) return check('restarter', 'danger', text('Se a máquina reiniciar, nada liga o OTG.'))
  const cron = await run('pgrep', ['-x', 'crond?'])
  // Without the program that lists the others, nobody can tell.
  if (cron.code !== 0 && cron.code !== 1) return now ?? check('restarter', 'unknown', text('Não deu para ver se o cron, que liga o OTG na partida, está rodando.'))
  return cron.code === 1 ? check('restarter', 'warn', text('O cron, que liga o OTG na partida, não está rodando.'), [text('Ligue o serviço cron desta máquina e deixe-o na partida do sistema.')], false) : now ?? check('restarter', 'ok', text('O comando otg-host liga o OTG na partida e de novo se ele cair.'))
}

async function phone(proven: boolean): Promise<AlwaysCheck[]> {
  const boot = (() => { try { return readFileSync(termuxBootIn(homedir()), 'utf8') } catch { return undefined } })(), wakes = /termux-wake-lock/
  const run_ = process.env.PREFIX ? join(process.env.PREFIX, 'var/service/otg-host/run') : '', service = run_ && existsSync(run_) ? readFileSync(run_, 'utf8') : undefined
  const sdk = Number((await run('getprop', ['ro.build.version.sdk'])).out) || 0
  return [
    boot === undefined ? check('boot-script', 'danger', text('Quando o celular reiniciar, nada liga o OTG.')) : proven ? check('boot-script', 'ok', text('O OTG começa com o celular.'))
      : check('boot-script', 'ask', text('O OTG começa com o celular se o Termux:Boot estiver instalado.'), [text('Confira no celular: o app Termux:Boot instalado, da mesma loja de onde veio o Termux, e aberto uma vez.')]),
    boot !== undefined && wakes.test(boot) && (service === undefined || wakes.test(service)) ? check('wake-lock', 'ok', text('O OTG mantém o celular acordado com a tela apagada.')) : check('wake-lock', 'warn', text('Com a tela apagada, o Android pode parar o OTG.')),
    check('battery', 'ask', text('A economia de bateria pode cortar a rede do Termux.'), [text('Confira no celular: Ajustes, Apps, Termux, Bateria, e escolha "Sem restrições". Faça o mesmo com o Termux:Boot.')]),
    ...(sdk >= 31 || !sdk ? [check('phantoms', 'ask', text('O Android encerra programas quando o Termux abre mais de 32.'), [sdk >= 34 ? text('Confira no celular: Opções do desenvolvedor, e ligue "Desativar restrições de processos filhos".')
      : text('Neste Android só dá para tirar o limite por um computador: adb shell settings put global settings_enable_monitor_phantom_procs false')])] : []),
  ]
}

const LAPTOP = new Set(['8', '9', '10', '11', '14', '30', '31', '32']), DESK = new Set(['3', '4', '5', '6', '7', '13', '15', '16', '24', '35', '36'])
/** A computer of somebody, which sleeps and is on the Wi-Fi. A server and a virtual machine do neither. */
async function computer(): Promise<AlwaysCheck[]> {
  const chassis = peek('/sys/class/dmi/id/chassis_type')?.trim() ?? '', lid = LAPTOP.has(chassis)
  if ((!lid && !DESK.has(chassis)) || /^flags\s*:.*\bhypervisor\b/m.test(peek('/proc/cpuinfo') ?? '')) return []
  const found: AlwaysCheck[] = []
  if (which('systemctl')) {
    const asleep = /^LoadState=masked$/m.test((await run('systemctl', ['show', 'suspend.target', '-p', 'LoadState'])).out)
    found.push(asleep ? check('suspend', 'ok', text('Esta máquina não suspende sozinha.'))
      : check('suspend', 'warn', lid ? text('Esta máquina suspende quando a tampa fecha ou quando fica parada.') : text('Esta máquina pode suspender quando fica parada.'), [text('Suspensa, ela sai do ar: as conversas param e ninguém entra por aqui.')]))
  }
  const line = (peek('/proc/net/route') ?? '').split('\n').map(row => row.split('\t')).find(row => row[1] === '00000000')?.[0]
  if (line && present('/sys/class/net/' + line + '/wireless')) found.push(await wifi(line))
  if (!lid) found.push(check('power-back', 'ask', text('Se a luz cair, a máquina precisa ligar sozinha quando ela voltar.'), [text('Confira na BIOS da máquina a opção de ligar quando a energia volta (Restore on AC Power Loss, ou After Power Failure).')]))
  return found
}
async function wifi(device: string): Promise<AlwaysCheck> {
  const dark = check('wifi', 'unknown', text('Não deu para ver como o Wi-Fi desta máquina conecta.'), [text('Reinicie a máquina uma vez sem entrar nela e veja se ela volta aqui.')])
  if (!which('nmcli')) return dark
  const name = (await run('nmcli', ['-g', 'GENERAL.CON-UUID', 'device', 'show', device])).out.trim()
  if (!/^[0-9a-f-]{36}$/i.test(name)) return dark
  const { code, out } = await run('nmcli', ['-t', '-f', 'connection.permissions,connection.autoconnect,802-11-wireless-security.key-mgmt,802-11-wireless-security.psk-flags,802-1x.password-flags', 'connection', 'show', name]), read = (field: string) => new RegExp('^' + field.replaceAll('.', '\\.') + ':(.*)$', 'm').exec(out)?.[1]?.trim() ?? ''
  if (code !== 0 || !read('connection.autoconnect')) return dark
  // "1" is a password that only the session of the person keeps, and "2" one that is asked every time.
  const asked = ['802-11-wireless-security.psk-flags', '802-1x.password-flags'].some(field => (parseInt(read(field)) & 3) !== 0), company = read('802-11-wireless-security.key-mgmt').includes('eap')
  if (!read('connection.permissions') && read('connection.autoconnect') !== 'no' && !asked) return company ? dark : check('wifi', 'ok', text('O Wi-Fi conecta sem ninguém entrar na máquina.'))
  return check('wifi', 'warn', text('O Wi-Fi só conecta depois que alguém entra na máquina.'), [text('Nas configurações de rede, abra esta conexão, marque que todos os usuários podem usá-la e guarde a senha para todos.')])
}

/** A login kept in the safe of the graphical session only opens after somebody enters. */
async function agents(context: HostContext): Promise<AlwaysCheck[]> {
  const home = homedir(), agy = join(home, '.gemini/antigravity-cli'), files: Record<string, { file: string; safe?: () => boolean }> = {
    claude: { file: join(process.env.CLAUDE_CONFIG_DIR ?? join(home, '.claude'), '.credentials.json'), safe: () => false },
    codex: { file: join(process.env.CODEX_HOME ?? join(home, '.codex'), 'auth.json'), safe: () => { try { return /^\s*cli_auth_credentials_store\s*=\s*"(keyring|auto)"/m.test(readFileSync(join(process.env.CODEX_HOME ?? join(home, '.codex'), 'config.toml'), 'utf8')) } catch { return false } } },
    // The newer versions write the second name.
    antigravity: { file: ['antigravity-oauth-token', 'antigravity-oauth-token-unified'].map(name => join(agy, name)).find(existsSync) ?? join(agy, 'antigravity-oauth-token') },
  }
  const known = await Promise.all(Object.keys(files).map(id => toolsOf(context).find(id).catch(() => undefined))), signed = known.filter(found => found?.path && found.login?.state === 'ok')
  if (!signed.length) return []
  const shut = signed.filter(found => { const { file, safe = () => true } = files[found!.spec.id]; return !existsSync(file) && safe() }).map(found => found!.spec.name)
  return [shut.length ? check('agents', 'warn', text('O login de {{names}} só abre depois que alguém entra na área de trabalho.', { names: shut.join(', ') }), [text('Ele está no cofre da sessão gráfica. Conecte de novo por aqui, em Ferramentas, com a área de trabalho fechada, ou use uma chave.')])
    : check('agents', 'ok', text('As IAs abrem sem ninguém entrar na máquina.'), [text(signed.map(found => found!.spec.name).join(', '))])]
}

function stuck(file: string): AlwaysCheck[] {
  const endings = endingsIn(file, 86_400_000), recent = endingsIn(file)
  if (!endings.length) return []
  return [recent.length >= watchdogRules.endings ? check('watchdog', 'danger', text('O OTG travou {{n}} vezes em meia hora e não será mais encerrado sozinho.', { n: recent.length }), [text('Veja o registro do serviço nesta máquina antes de reiniciá-lo.')])
    : check('watchdog', 'warn', text('O OTG parou de responder nas últimas 24 horas e foi religado sozinho.'))]
}

/** The part that the service of the OTG itself answers for. */
function keeping(keeper: Keeper, proven: boolean): Promise<AlwaysCheck[]>[] {
  if (keeper.kind === 'none') return []
  const program = node(keeper).then(one => [one])
  if (keeper.kind === 'systemd') return [service(keeper), program]
  if (keeper.kind === 'runner') return [runner(keeper).then(one => [one]), program]
  const served = process.env.PREFIX && existsSync(join(process.env.PREFIX, 'var/service/otg-host/run'))
  return [...(served ? [] : [onPhone(keeper).then(one => [one])]), program, phone(proven)]
}
/** The same part, for who has just repaired it. */
export const keepingNow = async (): Promise<AlwaysCheck[]> => (await Promise.all(keeping(await keeperOf(), false))).flat()

/** What makes the OTG come back by itself, looked at now. A part that cannot be read never takes the others with it. */
export async function checksOf(context: HostContext, proven: boolean): Promise<AlwaysCheck[]> {
  const keeper = await keeperOf(), parts = [Promise.resolve(stuck(join(context.stateDir, 'watchdog.json'))), ...keeping(keeper, proven)]
  if (keeper.kind === 'none') parts.push(Promise.resolve([check('restarter', 'danger', text('Este OTG foi aberto à mão: nada o liga de novo.'), [text('Rode otg setup no terminal desta máquina para instalá-lo como serviço.')], false)]))
  if (keeper.kind === 'none' && keeper.system === 'termux') parts.push(phone(proven))
  if (keeper.kind !== 'termux' && !(keeper.kind === 'none' && keeper.system === 'termux')) parts.push(docker(context), computer())
  parts.push(agents(context))
  return (await Promise.all(parts.map(part => part.catch(() => [])))).flat()
}
