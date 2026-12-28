import { clearAgentCache } from '../../agents.ts'
import { ACCOUNTS, agentOf, keep, keyKept, loginOf } from '../../tools/accounts.ts'
import { specOf } from '../../tools/catalog.ts'
import { signIn } from '../../tools/login.ts'
import { toolsOf } from '../../tools/state.ts'
import { effectsOf } from '../effects.ts'
import { follow, OpError, which, written } from '../exec.ts'
import { fields, invalid, text, type Operation } from '../operation.ts'

export const agentConnect: Operation<'agent.connect'> = {
  secrets: ({ agent, method }) => method === 'key' ? { key: ACCOUNTS[agent].key!.pattern } : {},
  validate(params) {
    // "key" is not accepted here: it only travels when the operation runs.
    const { agent: asked, method } = fields(params, ['agent', 'method']), agent = agentOf(asked)
    if (!agent) throw invalid('agente')
    if (method !== 'account' && !(method === 'key' && ACCOUNTS[agent].key)) throw invalid('forma de entrar')
    return { agent, method }
  },
  async plan({ agent, method }, context, who) {
    const { key, login } = ACCOUNTS[agent], { name } = specOf(agent)!, byKey = method === 'key'
    const blocked = !which(login.file) ? text('Instale {{name}} antes de entrar na conta.', { name }) : !byKey && !which('tmux') ? text('Falta o tmux nesta máquina para entrar por link. Instale o tmux ou use uma chave.') : undefined
    return {
      title: text('Conectar {{name}}', { name }), steps: byKey ? [text('Guardar a chave e conferir')] : [text('Pedir o endereço e esperar você entrar'), text('Conferir a conta')],
      commands: byKey ? key!.command ? [written(key!.command)] : [] : [written(login)], ...(blocked ? { blocked } : {}),
      effects: effectsOf(context, who, { notes: [text(byKey ? 'A chave fica guardada só nesta máquina e não aparece de novo.' : 'A conta fica guardada só nesta máquina, pelo próprio programa.')] }),
    }
  },
  async run({ agent, method }, { key }, task, context) {
    const account = ACCOUNTS[agent], tools = toolsOf(context)
    task.step(0, 'running')
    try {
      if (method === 'key') {
        if (!key || !account.key) throw new OpError('Falta a chave.')
        await account.key.check?.(key)
        // Through the input, never as an argument; and what the program says about it stays here.
        if (account.key.command) await follow(task, { ...account.key.command, input: key + '\n' }, { quiet: true })
        if (account.key.setting) keep(context, account.key.setting, key)
        keyKept(agent, context)
      } else {
        await signIn(task, account)
        if (task.signal.aborted) return
        task.step(1, 'running')
      }
      if ((await loginOf(agent, context)).state !== 'ok') throw new OpError('O programa não ficou conectado. Tente de novo.')
    } finally { clearAgentCache(); tools.changed() }
  },
}
