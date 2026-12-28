import type { Port, PublicPort } from '../../../shared/contract.ts'
import type { HostContext } from '../../modules.ts'
import { distro } from '../distro.ts'
import { fields, invalid, text, type Operation } from '../operation.ts'
import { portsFor, readNetwork, sshPorts, UNREAD } from '../network.ts'
import { byNumber, portOf, publicPorts } from '../ports.ts'
import { byHelper, rootPlan, untilKept } from '../root.ts'

/** Every public port in use, with what will happen to it, and the ones that stay open: the ones asked for and always the one of ssh. */
async function look(asked: Port[], context: HostContext) {
  const [network, units] = await Promise.all([readNetwork(context), context.services.units?.list().catch(() => []) ?? []])
  const open = [...new Set([...asked, ...sshPorts(network)])].map(port => ({ port })).sort(byNumber).map(item => item.port)
  return { network, units, open, ports: publicPorts({ ...network, units, allowed: port => open.includes(port) }) }
}
const closing = (item: PublicPort) => !item.allowed && !item.docker

export const firewallEnable: Operation<'firewall.enable'> = {
  alone: true,
  validate(params) {
    const { ports } = fields(params, ['ports'])
    if (!Array.isArray(ports) || ports.length > 60 || ports.some(port => typeof port !== 'string' || !portOf(port))) throw invalid('portas, como 443/tcp')
    return { ports: [...new Set(ports as Port[])] }
  },
  async plan({ ports: asked }, context, who) {
    const { network, units, open, ports } = await look(asked, context), { family, name } = distro(), { tool } = network.firewall
    const around = ports.filter(item => item.docker && !item.allowed), unnamed = ports.some(item => !item.process)
    const refused = family === 'termux' || family === 'brew' || (tool === 'none' && !['debian', 'fedora', 'suse'].includes(family)) ? text('Não há firewall que o OTG conheça no {{system}}.', { system: name }) : undefined
    const firewalld = tool === 'firewalld' || (tool === 'none' && family !== 'debian')
    return rootPlan(context, who, ['firewall', 'on', ...open], {
      title: text('Ligar o firewall'), confirm: context.machine().name, refused,
      steps: [text('Guardar as regras de agora e agendar a volta em 60 s'), text('Confirmar que você ainda alcança a máquina')],
      copy: firewalld ? ['sudo systemctl enable --now firewalld', ...open.map(port => 'sudo firewall-cmd --permanent --add-port=' + port), 'sudo firewall-cmd --reload'] : [...open.map(port => 'sudo ufw allow ' + port), 'sudo ufw default deny incoming', 'sudo ufw enable'],
      effects: {
        projects: units.flatMap(unit => unit.project && unit.ports.some(item => ports.some(port => port.port === item.port && closing(port))) ? [unit.project] : []),
        ports: portsFor(who, ports, units, context),
        notes: [
          text('Volta sozinho em 60 s se ninguém confirmar.'),
          ...(ports.some(closing) ? [text('Estas portas vão fechar: {{ports}}.', { ports: ports.filter(closing).map(item => item.port).join(', ') })] : []),
          ...(around.length ? [text('O Docker abre {{ports}} por fora do firewall. Elas continuam abertas; para fechar, mude o compose do projeto.', { ports: around.map(item => item.port).join(', ') })] : []),
          ...(network.unread ? [text(UNREAD), text('Toda porta em uso que não estiver nesta lista vai fechar.')] : []),
          ...(network.dockerHidden ? [text('Não deu para conferir quais portas o Docker publica.')] : []),
          ...(unnamed ? [text('Algumas portas aparecem sem o nome do programa: ele é de outro usuário.')] : []),
          ...(network.docker.length ? [text('Contêiner que fala com um serviço da própria máquina também passa pelo firewall. Confira os sites depois de ligar.')] : []),
        ],
      },
    })
  },
  async run({ ports: asked }, _secrets, task, context) {
    const { open } = await look(asked, context)
    task.step(0, 'running')
    await untilKept(task, context, 1, () => byHelper(task, context, ['firewall', 'on', ...open]))
  },
}
