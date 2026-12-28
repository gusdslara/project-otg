import { clearAgentCache } from '../../agents.ts'
import { ACCOUNTS, agentOf, forgetKey, loginOf } from '../../tools/accounts.ts'
import { specOf } from '../../tools/catalog.ts'
import { toolsOf } from '../../tools/state.ts'
import { effectsOf } from '../effects.ts'
import { follow, OpError, which, written } from '../exec.ts'
import { fields, invalid, text, type Operation } from '../operation.ts'

export const agentDisconnect: Operation<'agent.disconnect'> = {
  validate(params) {
    const agent = agentOf(fields(params, ['agent']).agent)
    if (!agent) throw invalid('agente')
    return { agent }
  },
  async plan({ agent }, context, who) {
    const { logout } = ACCOUNTS[agent], { name } = specOf(agent)!
    return {
      title: text('Sair da conta de {{name}}', { name }), steps: [text('Sair da conta e apagar a chave guardada')], commands: [written(logout)],
      effects: effectsOf(context, who, { notes: [text(agent === 'github' ? 'O que usa o GitHub nesta máquina deixa de funcionar até alguém entrar de novo.' : 'As conversas deste agente param de responder até alguém entrar de novo.')] }),
      ...(which(logout.file) ? {} : { blocked: text('{{name}} não está instalado.', { name }) }),
    }
  },
  async run({ agent }, _secrets, task, context) {
    task.step(0, 'running')
    try {
      forgetKey(agent, context)
      // Without an account the program ends with an error, and there is nothing left to do.
      await follow(task, ACCOUNTS[agent].logout).catch(async error => { if ((await loginOf(agent, context)).state === 'ok') throw error instanceof OpError ? error : new OpError('O programa não saiu da conta.') })
    } finally { clearAgentCache(); toolsOf(context).changed() }
  },
}
