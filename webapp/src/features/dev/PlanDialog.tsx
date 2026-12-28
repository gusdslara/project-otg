import { useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Lock, Minus, Plus, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Origin } from '@/components/Origin'
import { Problem } from '@/components/Problem'
import { Field, Hint, Input, Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { kanbanDevice } from '@/features/auth/access'
import { useFirstFocus } from '@/features/ops/focus'
import { attempt, openDialog, toast } from '@/features/shell/feedback'
import { ApiError, errorText, rootRequest, said } from '@/lib/api'
import { msg, tr, useT } from '@/lib/i18n'
import { namesKey, type NamesPlan, type NamesPlanInput, type NamesReport } from './data'

interface Options { /** O verbo, no botão. */ verb: string; /** O aviso do fim. */ done: string; /** A máquina de destino. */ pc?: string; /** O que a pessoa precisa ler antes, como o motivo que a IA deu. */ children?: ReactNode }
const looks: Record<NamesPlan['changes'][number]['do'], { icon: LucideIcon; label: string }> = { create: { icon: Plus, label: msg('Cria') }, change: { icon: ArrowRight, label: msg('Muda') }, remove: { icon: Minus, label: msg('Apaga') } }

/**
 * Uma mudança no DNS, do pedido ao fim: a prévia que o painel calculou lendo o DNS de agora, a confirmação e a gravação.
 * Devolve o caderno como ficou, ou undefined se a pessoa desistiu.
 *
 *   const plan = usePlan()
 *   await plan({ action: 'remove', record: record.id }, { verb: t('Apagar'), done: t('Endereço apagado.') })
 */
export function usePlan() {
  const queries = useQueryClient()
  return (input: NamesPlanInput, options: Options) => attempt(async () => {
    const report = await openDialog<NamesReport | null>(null, (finish, cancel) => <PlanDialog input={input} {...options} finish={finish} cancel={cancel} />)
    if (!report) return
    queries.setQueryData(namesKey, report)
    toast(options.done)
    return report
  })
}

function PlanDialog({ input, verb, pc, children, finish, cancel }: Options & { input: NamesPlanInput; finish(report: NamesReport): void; cancel(): void }) {
  const t = useT()
  const [plan, setPlan] = useState<NamesPlan>()
  const [error, setError] = useState<unknown>()
  const [notice, setNotice] = useState('')
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState<'plan' | 'run' | undefined>('plan')
  const first = useFirstFocus<HTMLButtonElement>()
  const call = <T,>(path: string, body: object) => rootRequest<T>(kanbanDevice()!, path, body)

  const ask = async () => {
    setBusy('plan'); setError(undefined)
    try { setPlan(await call<NamesPlan>('names/plan', input)) }
    catch (failure) {
      if (failure instanceof ApiError && failure.body.cancelled) return cancel()
      setError(failure); setPlan(undefined)
    } finally { setBusy(undefined) }
  }
  const begun = useRef(false)
  useEffect(() => { if (!begun.current) { begun.current = true; void ask() } })

  const sure = !plan?.confirm || typed.trim() === plan.confirm
  const run = async () => {
    if (!plan || !sure || busy) return
    setBusy('run'); setNotice('')
    try { finish(await call<NamesReport>('names/run', { plan: plan.id, ...(plan.confirm ? { confirm: typed.trim() } : {}) })) }
    catch (failure) {
      setBusy(undefined)
      if (failure instanceof ApiError && failure.body.cancelled) return
      // A prévia vale 5 min. Vencida, ou com o DNS diferente do que ela mostrou, é refeita e a pessoa confere de novo.
      if (failure instanceof ApiError && failure.status === 409 && failure.body.expired) { setTyped(''); await ask(); setNotice(tr('O DNS mudou desde a prévia, ou ela venceu. Confira de novo.')) }
      else setNotice(errorText(failure))
    }
  }
  const stopped = Boolean(plan?.blocked || error)
  return (
    <Dialog wide title={plan ? said(plan.title) + '?' : verb + '?'} onClose={cancel} footer={<>
      <Button ref={first} autoFocus={!plan?.confirm} onClick={cancel}>{stopped ? t('Fechar') : t('Cancelar')}</Button>
      {stopped ? null : <Button variant={plan?.changes.some(change => change.do === 'remove') ? 'solidDanger' : 'primary'} busy={busy === 'run'} disabled={!plan || Boolean(busy) || !sure} onClick={() => void run()}>{verb}</Button>}
    </>}>
      <form className="grid gap-4 text-sm" aria-busy={busy === 'plan'} onSubmit={event => { event.preventDefault(); void run() }}>
        {pc ? <div className="grid gap-1"><span className="text-[0.8rem] text-muted">{t('Aponta para')}</span><Origin pc={pc} /></div> : null}
        {children}
        {notice ? <p role="alert" className="rounded-lg bg-warn-soft px-3 py-2">{notice}</p> : null}
        {error ? <Problem error={error} retry={ask} /> : !plan ? <Skeletons count={2} className="h-10" /> : <>
          {plan.blocked ? <p role="alert" className="flex items-start gap-2 rounded-lg bg-warn-soft px-3 py-2"><Lock className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />{said(plan.blocked)}</p> : null}
          {plan.changes.length ? <Changes changes={plan.changes} /> : null}
          {plan.notes.length ? <ul className="grid list-disc gap-1 pl-5">{plan.notes.map((note, index) => <li key={index}>{said(note)}</li>)}</ul> : null}
          {plan.blocked || plan.changes.length || plan.notes.length ? null : <Hint>{t('Nada muda no DNS.')}</Hint>}
          {plan.confirm && !plan.blocked ? <Field label={t('Digite {{name}} para confirmar', { name: plan.confirm })}><Input autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} value={typed} onChange={event => setTyped(event.target.value)} /></Field> : null}
        </>}
      </form>
    </Dialog>
  )
}

function Changes({ changes }: { changes: NamesPlan['changes'] }) {
  const t = useT()
  return (
    <ul aria-label={t('O que muda no DNS')} className="divide-y rounded-lg border">{changes.map((change, index) => {
      const { icon: Icon, label } = looks[change.do]
      return (
        <li key={index} data-change={change.do} className="grid gap-0.5 px-3 py-2">
          <span className="flex items-center gap-1.5 text-[0.8rem] text-muted"><Icon className="size-3.5 shrink-0" aria-hidden />{t(label)}<span className="font-mono">{change.type}</span></span>
          <strong className="font-mono text-[0.85rem] font-medium [overflow-wrap:anywhere]">{change.name}</strong>
          <span className="flex flex-wrap items-center gap-x-1.5 font-mono text-[0.8rem] text-muted">{change.before ? <><span className="line-through">{change.before}</span><ArrowRight className="size-3 shrink-0" role="img" aria-label={t('passa a ser')} /></> : null}<span className="text-ink [overflow-wrap:anywhere]">{change.value}</span></span>
        </li>
      )
    })}</ul>
  )
}
