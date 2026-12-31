import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Helper, SshTarget } from '../../../shared/contract.ts'
import { id, publicUrl } from '../../common.ts'
import type { HostContext } from '../../modules.ts'
import { effectsOf } from '../effects.ts'
import { follow, OpError } from '../exec.ts'
import { CODE, fields, invalid, LOGIN, RESERVED, text, word, type Operation } from '../operation.ts'
import { agentSocket, createSsh } from '../ssh.ts'

const AGENTS = ['claude', 'codex', 'antigravity'], HELPERS: Helper[] = ['none', 'read', 'full']
/** Only what never needs quotes: it becomes part of a command that the shell of the other side reads. */
const RELAY = /^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?(\/[A-Za-z0-9._\/-]*)?$/
/**
 * The first line of the input is the code and the rest is the installer, the same that came with this OTG. The code goes from one input to
 * the other: it is never an argument, a variable of the environment or a file over there.
 */
const receive = (args: string[]) => `sh -c 'umask 077; IFS= read -r code && file=$(mktemp) && cat >"$file" && printf "%s\\n" "$code" | sh "$file" --code-stdin ${args.join(' ')}; result=$?; rm -f "$file"; exit "$result"'`

const targetOf = (context: HostContext, target: string) => createSsh(context).get(target)
const look = (context: HostContext, target: SshTarget) => createSsh(context).probe({ name: target.name, user: target.user, address: target.address, port: target.port, fingerprint: target.fingerprint })

/** Installs the OTG on another machine over ssh, from this one. */
export const remoteInstall: Operation<'remote.install'> = {
  secrets: () => ({ code: CODE }),
  limitMs: 20 * 60_000,
  validate(params) {
    const { target, machine, agents, login, helper } = fields(params, ['target', 'machine', 'agents', 'login', 'helper'])
    if (!Array.isArray(agents) || agents.some(agent => !AGENTS.includes(agent)) || new Set(agents).size !== agents.length) throw invalid('agentes')
    if (!HELPERS.includes(helper as Helper)) throw invalid('permissão com root')
    return { target: word(target, /^ssh-[0-9a-f]{10}$/, 'destino'), machine: id(machine, 'Máquina'), agents, helper: helper as Helper, ...(login === undefined || login === '' ? {} : { login: word(login, LOGIN, 'nome de usuário') }) }
  },
  async plan({ target: wanted, machine, agents, login, helper }, context, who) {
    const target = targetOf(context, wanted), relay = typeof context.config.relay?.url === 'string' ? publicUrl(context.config.relay.url) : ''
    const title = text('Instalar o OTG em {{name}}', { name: target?.name ?? '?' })
    if (!target) return { title, steps: [], commands: [], effects: effectsOf(context, who), blocked: text('Este destino não está cadastrado nesta máquina.') }
    // It stops here when the other side is not the one whose fingerprint was checked.
    const { root, supported, reason, hasOtg, os } = await look(context, target), asRoot = target.user === 'root'
    const blocked = !RELAY.test(relay) ? text('Esta máquina não está ligada a um relay com HTTPS, e a máquina nova precisa dele.')
      : !supported ? reason
      : login && RESERVED.test(login) ? text('{{login}} é um nome reservado do sistema. Escolha outro.', { login })
      : asRoot && !login ? text('O OTG não roda como root. Escolha um usuário Linux só para ele.')
      : hasOtg && !login ? text('Já existe um OTG neste usuário de lá. Atualize por ele, ou escolha um usuário Linux novo.')
      : (login || helper !== 'none') && !root ? text('A conta {{user}} de lá não vira root sem senha. Sem isso não dá para criar usuário nem dar permissão com root por aqui: rode o comando no terminal dela.', { user: target.user }) : undefined
    return {
      title, blocked, steps: [text('Conferir a impressão digital de {{name}}', { name: target.name }), text('Instalar o OTG como {{machine}}', { machine })],
      commands: [`ssh -p ${target.port} ${target.user}@${target.address}`, ['sh instalar.sh', ...argsOf(relay, { machine, agents, login, helper })].join(' ')],
      effects: effectsOf(context, who, { notes: [
        text('{{system}}. Nada muda nesta máquina.', { system: os.name }),
        login ? text('Cria o usuário Linux {{login}}, sem sudo e fora do grupo docker, e instala tudo na pasta dele.', { login }) : text('Instala tudo na pasta do usuário {{user}}, sem mexer no resto.', { user: target.user }),
        ...(helper === 'read' ? [text('Permissão com root: só ver contêineres, sites e logs.')] : helper === 'full' ? [text('Permissão com root: ver e também mudar a máquina, como atualizações, serviços, swap e firewall.')] : []),
      ] }),
    }
  },
  async run({ target: wanted, machine, agents, login, helper }, { code }, task, context) {
    const target = targetOf(context, wanted)
    if (!target) throw new OpError('Este destino não está cadastrado nesta máquina.')
    if (!code) throw new OpError('Falta o código de ativação.')
    task.step(0, 'running')
    // Again, right before the code leaves: the connection only accepts the key that was checked.
    await look(context, target)
    task.step(1, 'running')
    const args = argsOf(publicUrl(context.config.relay.url), { machine, agents, login, helper }), script = readFileSync(fileURLToPath(new URL('../../../scripts/instalar.sh', import.meta.url)), 'utf8')
    await follow(task, { file: 'ssh', args: [...createSsh(context).argsOf(target), receive(args)], input: code + '\n' + script, env: agentSocket() })
    context.db.prepare('UPDATE ssh_targets SET machine = ? WHERE id = ?').run(machine, target.id)
  },
}
function argsOf(relay: string, { machine, agents, login, helper }: { machine: string; agents: string[]; login?: string; helper: Helper }) {
  return ['--relay', relay, '--host', machine, '--helper', helper, ...(login ? ['--login', login] : []), ...(agents.length ? ['--agents', agents.join(',')] : [])]
}
