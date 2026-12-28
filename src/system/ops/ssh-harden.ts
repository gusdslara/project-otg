import { userInfo } from 'node:os'
import { fields, invalid, text, type Operation } from '../operation.ts'
import { authorizedKeys } from '../security.ts'
import { byHelper, rootPlan, untilKept } from '../root.ts'

export const sshHarden: Operation<'ssh.harden'> = {
  alone: true,
  validate(params) {
    const { passwords, root } = fields(params, ['passwords', 'root'])
    // It only closes: opening the ssh again is done in the terminal of the machine.
    if (passwords !== false || root !== false) throw invalid('o que fechar no ssh')
    return { passwords, root }
  },
  async plan(_params, context, who) {
    const keys = authorizedKeys()?.length ?? 0
    return rootPlan(context, who, ['ssh-harden'], {
      title: text('Aceitar só chave no ssh'), confirm: context.machine().name,
      steps: [text('Guardar a configuração de agora, agendar a volta em 60 s e recarregar o ssh'), text('Confirmar que você ainda alcança a máquina')],
      copy: ["printf 'PasswordAuthentication no\\nKbdInteractiveAuthentication no\\nPermitRootLogin no\\n' | sudo tee /etc/ssh/sshd_config.d/00-otg.conf", 'sudo sshd -t', 'sudo systemctl reload ssh'],
      refused: userInfo().uid === 0 ? text('O OTG roda como root aqui, e o root deixaria de entrar por ssh.') : keys ? undefined : text('Esta conta não tem chave autorizada. Sem senha, ninguém entraria.'),
      effects: { notes: [text('Quem entra com senha ou como root deixa de entrar.'), text('Esta conta tem {{count}} chaves autorizadas.', { count: keys }), text('Volta sozinho em 60 s se ninguém confirmar.')] },
    })
  },
  async run(_params, _secrets, task, context) {
    task.step(0, 'running')
    await untilKept(task, context, 1, () => byHelper(task, context, ['ssh-harden']))
  },
}
