import { id, publicUrl } from '../../common.ts'
import { OpError } from '../exec.ts'
import { CODE, fields, LOGIN, RESERVED, text, word, type Operation } from '../operation.ts'
import { peek } from '../places.ts'
import { byHelper, rootPlan } from '../root.ts'

export const machineUser: Operation<'machine.user'> = {
  alone: true,
  secrets: () => ({ code: CODE }),
  validate(params) {
    const { login, machine } = fields(params, ['login', 'machine'])
    return { login: word(login, LOGIN, 'nome de usuário'), machine: id(machine, 'Máquina') }
  },
  async plan({ login, machine }, context, who) {
    const relay = typeof context.config.relay?.url === 'string' ? publicUrl(context.config.relay.url) : undefined
    const has = (file: string) => (peek(file) ?? '').split('\n').some(line => line.startsWith(login + ':')), group = 'otg-' + login
    return rootPlan(context, who, ['user', login], {
      title: text('Criar o usuário {{login}} nesta máquina', { login }), confirm: login, steps: [text('Criar o usuário e instalar um OTG só dele, como {{machine}}', { machine })],
      copy: ['sudo groupadd ' + group, `sudo useradd --create-home --no-user-group --gid ${group} --shell /bin/bash ${login}`, 'sudo loginctl enable-linger ' + login, ...(relay ? [`sudo -iu ${login} sh -c 'curl -fsSL ${relay}/instalar.sh | sh -s -- --relay ${relay} --host ${machine}'`] : [])],
      refused: has('/etc/passwd') ? text('O usuário {{login}} já existe nesta máquina.', { login }) : has('/etc/group') || RESERVED.test(login) ? text('{{login}} é um nome reservado do sistema. Escolha outro.', { login }) : relay?.startsWith('https://') ? undefined : text('Esta máquina não está ligada a um relay com HTTPS, e o OTG do usuário novo precisa dele.'),
      effects: { notes: [text('Os arquivos de um usuário ficam fechados para o outro. O usuário novo não recebe permissão de root.')] },
    })
  },
  async run({ login, machine }, { code }, task, context) {
    if (!code) throw new OpError('Falta o código de ativação.')
    task.step(0, 'running')
    await byHelper(task, context, ['user', login], [publicUrl(context.config.relay.url), machine, code].join('\n') + '\n')
  },
}
