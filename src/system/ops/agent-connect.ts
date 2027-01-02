import { clearAgentCache } from '../../agents.ts'
import { forgetTokens } from '../../forge/gitlab-api.ts'
import { accountOf, agentOf, GLAB_MIN, keep, keyKept, loginOf, serverOf } from '../../tools/accounts.ts'
import { specOf } from '../../tools/catalog.ts'
import { signIn } from '../../tools/login.ts'
import { newer } from '../../tools/managers.ts'
import { toolsOf } from '../../tools/state.ts'
import { effectsOf } from '../effects.ts'
import { follow, OpError, which, written, type Command } from '../exec.ts'
import { fields, invalid, text, type Operation } from '../operation.ts'

/** What gh does not ask by itself: to read and change the boards of GitHub Projects. Nothing else is added. */
const withProjects = (login: Command): Command => ({ ...login, args: [...login.args, '--scopes', 'project'] })

export const agentConnect: Operation<'agent.connect'> = {
  secrets: ({ agent, method, host }) => method === 'key' ? { key: accountOf(agent, host).key!.pattern } : {},
  validate(params) {
    // "key" is not accepted here: it only travels when the operation runs.
    const { agent: asked, method, host: wanted, projects } = fields(params, ['agent', 'method', 'host', 'projects']), agent = agentOf(asked)
    if (!agent) throw invalid('agente')
    const host = serverOf(agent, wanted)
    if (method !== 'account' && !(method === 'key' && accountOf(agent, host).key)) throw invalid('forma de entrar')
    if (projects !== undefined && (projects !== true || agent !== 'github' || method !== 'account')) throw invalid('permissão pedida')
    return { agent, method, ...(host ? { host } : {}), ...(projects ? { projects: true } : {}) }
  },
  async plan({ agent, method, host, projects }, context, who) {
    const { key, login: plain } = accountOf(agent, host), login = projects ? withProjects(plain) : plain, { name } = specOf(agent)!, byKey = method === 'key', version = host && which(login.file) ? (await toolsOf(context).find(agent)).version : undefined
    const blocked = !which(login.file) ? text('Instale {{name}} antes de entrar na conta.', { name }) : version && newer(version, GLAB_MIN) > 0 ? text('O {{name}} desta máquina é o {{version}}, e entrar na conta pede o {{needed}} ou mais novo. Atualize antes.', { name, version, needed: GLAB_MIN })
      : !byKey && !which('tmux') ? text('Falta o tmux nesta máquina para entrar por link. Instale o tmux ou use uma chave.') : undefined
    return {
      title: host ? text('Conectar {{name}} em {{host}}', { name, host }) : text('Conectar {{name}}', { name }), steps: byKey ? [text('Guardar a chave e conferir')] : [text('Pedir o endereço e esperar você entrar'), text('Conferir a conta')],
      commands: byKey ? key!.command ? [written(key!.command)] : [] : [written(login)], ...(blocked ? { blocked } : {}),
      effects: effectsOf(context, who, { notes: [...(projects ? [text('O GitHub vai mostrar a permissão Projects junto das outras. Com ela o OTG lê e move os quadros desta conta.')] : []), text(byKey ? 'A chave fica guardada só nesta máquina e não aparece de novo.' : 'A conta fica guardada só nesta máquina, pelo próprio programa.')] }),
    }
  },
  async run({ agent, method, host, projects }, { key }, task, context) {
    const account = accountOf(agent, host), tools = toolsOf(context)
    task.step(0, 'running')
    try {
      if (method === 'key') {
        if (!key || !account.key) throw new OpError('Falta a chave.')
        await account.key.check?.(key)
        // Through the input, never as an argument; and what the program says about it stays here.
        if (account.key.command) await follow(task, { ...account.key.command, input: key + '\n' }, { quiet: true })
        if (account.key.setting) keep(context, account.key.setting, key)
        keyKept(agent, context, host)
      } else {
        await signIn(task, projects ? { ...account, login: withProjects(account.login) } : account)
        if (task.signal.aborted) return
        task.step(1, 'running')
      }
      forgetTokens()
      if ((await loginOf(agent, context, host)).state !== 'ok') throw new OpError('O programa não ficou conectado. Tente de novo.')
    } finally { clearAgentCache(); tools.changed() }
  },
}
