import { clearAgentCache } from '../../agents.ts'
import { forgetTokens } from '../../forge/gitlab-api.ts'
import { accountOf, agentOf, forgetKey, loginOf, serverOf } from '../../tools/accounts.ts'
import { specOf } from '../../tools/catalog.ts'
import { toolsOf } from '../../tools/state.ts'
import { effectsOf } from '../effects.ts'
import { follow, OpError, which, written } from '../exec.ts'
import { fields, invalid, text, type Operation } from '../operation.ts'

export const agentDisconnect: Operation<'agent.disconnect'> = {
  validate(params) {
    const { agent: asked, host: wanted } = fields(params, ['agent', 'host']), agent = agentOf(asked)
    if (!agent) throw invalid('agente')
    const host = serverOf(agent, wanted)
    return { agent, ...(host ? { host } : {}) }
  },
  async plan({ agent, host }, context, who) {
    const { logout } = accountOf(agent, host), { name } = specOf(agent)!
    return {
      title: host ? text('Sair da conta de {{name}} em {{host}}', { name, host }) : text('Sair da conta de {{name}}', { name }), steps: [text('Sair da conta e apagar a chave guardada')], commands: [written(logout)],
      effects: effectsOf(context, who, { notes: [text(agent === 'gitlab' ? 'O que usa este GitLab nesta máquina deixa de funcionar até alguém entrar de novo.' : agent === 'github' ? 'O que usa o GitHub nesta máquina deixa de funcionar até alguém entrar de novo.' : 'As conversas deste agente param de responder até alguém entrar de novo.')] }),
      ...(which(logout.file) ? {} : { blocked: text('{{name}} não está instalado.', { name }) }),
    }
  },
  async run({ agent, host }, _secrets, task, context) {
    task.step(0, 'running')
    try {
      forgetKey(agent, context, host)
      // Without an account the program ends with an error, and there is nothing left to do.
      await follow(task, accountOf(agent, host).logout).catch(async error => { forgetTokens(); if ((await loginOf(agent, context, host)).state === 'ok') throw error instanceof OpError ? error : new OpError('O programa não saiu da conta.') })
    } finally { forgetTokens(); clearAgentCache(); toolsOf(context).changed() }
  },
}
