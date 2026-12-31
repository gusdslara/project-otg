import { useQueries } from '@tanstack/react-query'
import { ExternalLink, RotateCw, Sparkles } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Copy } from '@/components/Copy'
import { Problem } from '@/components/Problem'
import { Badge, Elapsed, Field, Hint, Input, Skeletons } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { liveFor } from '@/features/auth/access'
import { isAsleep } from '@/features/cloud/moment'
import { confirmLight } from '@/features/ops/confirm'
import { KeepAsk } from '@/features/ops/KeepAsk'
import { runOp } from '@/features/ops/run'
import { startedHere } from '@/features/ops/started'
import { attempt } from '@/features/shell/feedback'
import { Sheet } from '@/features/shell/Sheet'
import type { SheetProps } from '@/features/shell/sheets'
import { request, said } from '@/lib/api'
import type { Task, TaskDetail, TaskInput } from '@/lib/contract'
import { useT } from '@/lib/i18n'
import { can, onReturned } from '@/lib/native'
import { duration, when } from '@/lib/time'
import { cn, safeUrl } from '@/lib/utils'
import { useDevices } from '@/live/hooks'
import { keys } from '@/live/live'
import { useMachines } from '@/live/machines'
import { askAi, mayAsk } from './ask'
import { Output, plain } from './Output'
import { ongoing, stepLook, taskLook } from './look'
import { returnOf } from '../../../../shared/signin'

/**
 * lado=tarefa:<máquina>/<id>: os passos, o que a tarefa pede à pessoa e a saída ao vivo. Fechar não para nada: ela segue na máquina.
 * Um endereço guardado antes, só com o id, pergunta a todas; a que responde fica, mesmo que caia no meio.
 */
export default function TaskSheet({ item: address, onClose }: SheetProps) {
  const cut = address.indexOf('/'), own = address.slice(0, Math.max(0, cut)), item = address.slice(cut + 1)
  const t = useT()
  const devices = useDevices()
  const { machines, loading } = useMachines()
  const able = machines.filter(machine => (!own || machine.id === own) && machine.state !== 'waiting' && !machine.outdated && devices.some(device => device.id === machine.id))
  const found = useQueries({ queries: able.map(machine => ({
    // O evento da tarefa põe no cache os passos sem a saída (live.ts): ao abrir, a tarefa inteira é sempre lida.
    queryKey: keys.task(machine.id, item), retry: false, staleTime: 5000, refetchOnMount: 'always' as const, enabled: machine.state === 'online',
    // O evento do fim se perde quando o OTG da máquina reinicia no meio, como ao atualizar ele mesmo.
    refetchInterval: (query: { state: { data?: TaskDetail } }) => query.state.data && ongoing(query.state.data) ? 10_000 : false as const,
    queryFn: ({ signal }: { signal: AbortSignal }) => request<TaskDetail>(devices.find(device => device.id === machine.id)!, 'tasks/' + encodeURIComponent(item), undefined, { signal }),
  })) })
  const index = found.findIndex(result => result.data)
  const known = found[index]?.data, machine = able[index], read = found[index]?.refetch
  // O evento da tarefa que seguiu vem sem a pergunta, e o cache guarda a de antes: só vale a de quem ainda espera.
  const task = known && (known.state === 'waiting' ? known : { ...known, asks: undefined })
  // Terminou com o painel aberto: a última leitura traz o fim da saída inteiro.
  const going = Boolean(task && ongoing(task)), before = useRef(going)
  useEffect(() => { if (before.current && !going) void read?.(); before.current = going }, [going, read])
  if (!task || !machine) return <Sheet title={t('Tarefa')}>{loading || found.some(result => result.isLoading) ? <Skeletons /> : <Problem error={found.find(result => result.error)?.error ?? new Error(t('Nenhuma máquina conectada conhece esta tarefa.'))} retry={() => Promise.all(found.map(result => result.refetch()))} />}</Sheet>

  const device = devices.find(entry => entry.id === machine.id)!
  const act = (body: TaskInput) => attempt(async () => { await request(device, 'tasks/' + encodeURIComponent(item), body); await found[index]?.refetch() })
  const active = going, lost = machine.state !== 'online'
  const look = taskLook[task.state]
  const output = plain(task.output)
  const again = startedHere(task.id)
  const failed = task.state === 'failed'
  const reason = failed ? task.error ? said(task.error) : output.trimEnd().split('\n').at(-1) ?? '' : ''
  const ask = () => askAi(machine.id, t('A tarefa "{{title}}" falhou nesta máquina: {{reason}} Descubra o motivo e diga como resolver antes de mudar qualquer coisa.', { title: said(task.title), reason }), output)
  const done = task.steps.filter(step => step.state === 'done').map(step => said(step.what)), doing = task.steps.filter(step => step.state === 'running').map(step => said(step.what))
  const stop = async () => {
    const sure = await confirmLight({ title: t('Parar "{{title}}"?', { title: said(task.title) }), verb: t('Parar a tarefa'), pc: machine.id, children: <div className="grid gap-1">
      {doing.length ? <p>{t('Para no meio: {{steps}}', { steps: doing.join(', ') })}</p> : null}{done.length ? <p>{t('Já feito, e continua na máquina: {{steps}}', { steps: done.join(', ') })}</p> : null}
      {doing.length || done.length ? null : <p>{t('O que ela já tiver feito continua na máquina.')}</p>}</div> })
    if (sure) await act({ action: 'cancel' })
  }
  // Na contagem, quem desfaz é o botão da pergunta.
  const actions = active ? lost || task.asks?.kind === 'keep' ? null : <Button variant="danger" onClick={() => void stop()}>{t('Parar a tarefa')}</Button>
    : failed || task.state === 'cancelled' ? <>
      {failed && mayAsk(machine) ? <Button icon={Sparkles} onClick={ask}>{t('Pedir a uma IA')}</Button> : null}
      {again && !lost ? <Button variant="primary" icon={RotateCw} onClick={() => void runOp({ id: again.pc }, again.op, again.params)}>{t('Tentar de novo')}</Button> : <Button onClick={onClose}>{t('Fechar')}</Button>}
    </> : <Button onClick={onClose}>{t('Fechar')}</Button>
  return (
    <Sheet title={said(task.title)} pc={machine.id} footer={actions}>
      <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"><Badge tone={look.tone}>{t(look.label)}</Badge>
        {active ? <Elapsed since={task.startedAt} skew={liveFor(machine.id)?.skew} /> : <span className="text-muted">{t('{{when}}, em {{time}}', { when: when(task.endedAt ?? task.startedAt), time: duration((task.endedAt ?? task.startedAt) - task.startedAt) })}</span>}</p>
      {reason ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger [overflow-wrap:anywhere]">{reason}</p> : null}
      {task.asks?.kind === 'keep' ? <KeepAsk until={task.asks.until} skew={liveFor(machine.id)?.skew} act={act} lost={lost} /> : lost && active ? <Hint role="status">{isAsleep(machine) ? t('A máquina não está ligada agora. O que aconteceu com a tarefa aparece quando ela ligar.') : t('A máquina está sem conexão. A tarefa continua nela, e o andamento volta quando ela conectar.')}</Hint> : null}
      <Asks key={task.asks?.kind} task={task} act={act} />
      {task.steps.length ? <ol className="grid gap-2">{task.steps.map((step, i) => { const { icon: Icon, look: tone, label } = stepLook[step.state]; return <li key={i} className="flex items-start gap-2 text-sm"><Icon className={cn('mt-0.5 size-4 shrink-0', tone)} role="img" aria-label={t(label)} /><span className={step.state === 'pending' ? 'text-muted' : ''}>{said(step.what)}</span></li> })}</ol> : null}
      {output ? <Output stamp={output} className="max-h-[45dvh]">{output}</Output> : active ? <Hint>{t('Sem saída até agora.')}</Hint> : null}
      {active && task.asks?.kind !== 'keep' ? <Hint>{t('Pode fechar: ela continua na máquina e avisa quando terminar.')}</Hint> : null}
    </Sheet>
  )
}

/** Abre a página de entrada num toque. Quem prefere entrar em outro aparelho copia o link. */
function OpenLink({ address }: { address: string }) {
  const t = useT(), url = safeUrl(address)
  if (!url) return <p role="alert" className="text-danger">{t('A máquina mandou um endereço que não dá para abrir com segurança.')}</p>
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><LinkButton variant="primary" icon={ExternalLink} href={url} target="_blank" rel="noopener noreferrer">{t('Abrir link')}</LinkButton><Copy value={url} label={t('Copiar link')} className="min-h-11 text-muted"><span>{t('Copiar link')}</span></Copy></div>
}
/** O que a tarefa espera da pessoa: entrar num endereço com um código, trazer de lá um código, ou responder uma pergunta do programa. */
function Asks({ task, act }: { task: Task; act(body: TaskInput): Promise<unknown> }) {
  const t = useT()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const { asks } = task
  // A pergunta que cita um endereço é a de entrar numa conta: ele vira botão, em vez de ficar escrito no meio da frase.
  const url = asks?.kind === 'input' && asks.label.params?.url ? String(asks.label.params.url) : undefined
  // Quando a página volta para um endereço do próprio aparelho, o app a recebe e responde no lugar da pessoa.
  const returns = Boolean(url && returnOf(url)), alone = returns && can('signIn')
  const send = useEffectEvent((address: string) => { void answer(address) })
  useEffect(() => returns ? onReturned(url!, send) : undefined, [url, returns])
  async function answer(value: string) { setSending(true); try { await act({ action: 'answer', text: value }); setText('') } finally { setSending(false) } }
  if (!asks || asks.kind === 'keep') return null
  if (asks.kind === 'link') return (
    <section aria-label={t('Falta você entrar')} className="grid justify-items-start gap-3 rounded-xl border border-warn/60 bg-surface p-4 text-sm">
      <h3>{t('Falta você entrar')}</h3>
      {asks.code ? <div className="grid justify-items-start gap-1.5"><p>{t('1. Copie o código')}</p><Copy value={asks.code} className="min-h-11 rounded-lg border px-3 font-mono text-lg font-semibold tracking-wider"><span>{asks.code}</span></Copy></div> : null}
      <div className="grid min-w-0 max-w-full gap-1.5"><p>{asks.code ? t('2. Abra o link, entre na sua conta e cole o código lá') : t('Abra o link e entre na sua conta')}</p><OpenLink address={asks.url} /></div>
      <Hint>{t('Pode ser em qualquer aparelho. Esta tela segue sozinha depois que você entrar.')}</Hint>
    </section>
  )
  const form = (
    <form className="grid gap-3" onSubmit={event => { event.preventDefault(); if (text.trim()) void answer(text.trim()) }}>
      <Field label={returns ? t('Endereço da página que não abriu') : url ? t('2. No fim o site mostra um código. Copie e cole aqui') : said(asks.label)}><Input value={text} onChange={event => setText(event.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} /></Field>
      <Button type="submit" variant="primary" className="justify-self-start" busy={sending} disabled={!text.trim()}>{t('Enviar')}</Button>
    </form>
  )
  if (!url) return <div className="rounded-xl border border-warn/60 bg-surface p-4">{form}</div>
  return (
    <section aria-label={t('Falta você entrar')} className="grid gap-4 rounded-xl border border-warn/60 bg-surface p-4 text-sm">
      <h3>{t('Falta você entrar')}</h3>
      <div className="grid gap-1.5"><p>{alone ? t('Abra o link e entre na sua conta') : t('1. Abra o link e entre na sua conta')}</p><OpenLink address={url} /></div>
      {alone ? <>
        <Hint role="status">{sending ? t('Conferindo a sua conta…') : t('No fim você volta para cá e a conta entra sozinha.')}</Hint>
        <details><summary className="min-h-11 content-center text-muted underline underline-offset-4">{t('Entrou em outro aparelho?')}</summary><div className="grid gap-3"><p>{t('No fim o navegador mostra uma página que não abre, em 127.0.0.1. É assim mesmo: copie o endereço inteiro dela.')}</p>{form}</div></details>
      </> : <>{returns ? <p>{t('2. No fim o navegador mostra uma página que não abre. É assim mesmo: copie o endereço inteiro dela e cole aqui.')}</p> : null}{form}</>}
    </section>
  )
}
