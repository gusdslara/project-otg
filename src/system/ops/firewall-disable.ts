import { fields, text, type Operation } from '../operation.ts'
import { portsFor, readNetwork, UNREAD } from '../network.ts'
import { publicPorts } from '../ports.ts'
import { byHelper, rootPlan, untilKept } from '../root.ts'

export const firewallDisable: Operation<'firewall.disable'> = {
  alone: true,
  validate(params) { fields(params ?? {}, []); return {} },
  async plan(_params, context, who) {
    const [network, units] = await Promise.all([readNetwork(context), context.services.units?.list().catch(() => []) ?? []]), { tool, active } = network.firewall
    return rootPlan(context, who, ['firewall', 'off'], {
      title: text('Desligar o firewall'), steps: [text('Guardar as regras de agora e agendar a volta em 60 s'), text('Confirmar que você ainda alcança a máquina')], confirm: context.machine().name,
      copy: [tool === 'firewalld' ? 'sudo systemctl disable --now firewalld' : 'sudo ufw disable'],
      refused: tool === 'none' ? text('Esta máquina não tem firewall instalado.') : tool === 'ufw' && !active ? text('O firewall já está desligado.') : undefined,
      effects: {
        ports: portsFor(who, publicPorts({ ...network, units, allowed: () => true }), units, context),
        notes: [...(network.unread ? [text(UNREAD)] : []), text('Todas as portas em uso passam a responder de fora.'), text('Volta sozinho em 60 s se ninguém confirmar.')],
      },
    })
  },
  async run(_params, _secrets, task, context) {
    task.step(0, 'running')
    await untilKept(task, context, 1, () => byHelper(task, context, ['firewall', 'off']))
  },
}
