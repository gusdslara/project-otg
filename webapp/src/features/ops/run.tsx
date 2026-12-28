import { liveFor } from '@/features/auth/access'
import { attempt, openDialog, toast } from '@/features/shell/feedback'
import { openSheet } from '@/features/shell/sheets'
import { said } from '@/lib/api'
import type { OpId, SecretParam, Task } from '@/lib/contract'
import { tr } from '@/lib/i18n'
import type { MachineView } from '@/live/machines'
import { Preview } from './Preview'
import { remember } from './started'

const SECRETS: readonly SecretParam[] = ['key', 'code']
/**
 * Uma operação do catálogo, do pedido ao andamento: a prévia que a máquina calculou (o que vai rodar e o que sai do ar), a confirmação
 * do nível dela e a tarefa aberta no painel lateral. A senha recente é pedida por lib/api quando o servidor exigir.
 *
 *   runOp(machine, 'swap.create', { sizeMb: 4096 })
 *   runOp(machine, 'agent.connect', { agent: 'codex', method: 'key', key })
 *
 * Os segredos (key, code) não entram na prévia: vão só no pedido que executa. Devolve a tarefa, ou undefined se a pessoa desistiu.
 */
export const runOp = (machine: Pick<MachineView, 'id'>, op: OpId, all: Record<string, unknown> = {}) => attempt(async (): Promise<Task | undefined> => {
  const live = liveFor(machine.id)
  if (!live) throw new Error(tr('Máquina sem conexão.'))
  const params = Object.fromEntries(Object.entries(all).filter(([key]) => !SECRETS.includes(key as SecretParam)))
  const secrets = Object.fromEntries(Object.entries(all).filter(([key]) => SECRETS.includes(key as SecretParam))) as Partial<Record<SecretParam, string>>
  const done = await openDialog<{ task: Task; params: Record<string, unknown> } | null>(null, (finish, cancel) => <Preview device={live.device} op={op} params={params} secrets={secrets} finish={finish} cancel={cancel} />)
  if (!done) return
  const { task } = done
  // Sem segredo não dá para repetir: quem começou com chave recomeça pela tela dela.
  if (!Object.keys(secrets).length) remember(task.id, { pc: machine.id, op, params: done.params })
  follow(machine.id, task)
  openSheet('tarefa', machine.id + '/' + task.id)
  return task
})

/** Avisa o fim de uma tarefa começada aqui a quem já fechou o painel dela. */
function follow(pc: string, { id }: Task) {
  const stop = liveFor(pc)?.on(event => {
    if (event.type !== 'task' || event.task.id !== id || event.task.state === 'running' || event.task.state === 'waiting') return
    stop?.()
    if (decodeURIComponent(location.hash).includes('tarefa:' + pc + '/' + id) || event.task.state === 'cancelled') return
    const failed = event.task.state === 'failed', title = said(event.task.title)
    toast(failed ? tr('Falhou: {{title}}', { title }) : tr('Pronto: {{title}}', { title }), failed ? 'error' : 'info', { label: tr('Ver'), run: () => openSheet('tarefa', pc + '/' + id) })
  })
}
