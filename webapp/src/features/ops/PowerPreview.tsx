import { Cloud, Globe, Lock, Users } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Origin } from '@/components/Origin'
import { Problem } from '@/components/Problem'
import { Field, Hint, Input, Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { machineRoute, useCloudSend, type CloudSend } from '@/features/cloud/data'
import { isBilled } from '@/features/cloud/moment'
import { openDialog, toast } from '@/features/shell/feedback'
import { ApiError, errorText, said } from '@/lib/api'
import { msg, tr, useT } from '@/lib/i18n'
import { useMachine, type MachineView } from '@/live/machines'
import type { CloudPlan } from '../../../../shared/cloud'
import { useFirstFocus } from './focus'

type Action = CloudPlan['action']
/** Parar e reiniciar a máquina inteira pelo provedor. Como nas operações: a prévia diz tudo o que para, e só o que ela mostrou vale. */
export function usePowerDialog() {
  const send = useCloudSend()
  return useCallback((machine: Pick<MachineView, 'id'>, action: Action) => openDialog(false, (finish, cancel) => <PowerPreview pc={machine.id} action={action} send={send} finish={() => finish(true)} cancel={cancel} />), [send])
}

export function PowerPreview({ pc, action, send, finish, cancel }: { pc: string; action: Action; send: CloudSend; finish(): void; cancel(): void }) {
  const t = useT(), { name, power } = useMachine(pc)
  const [plan, setPlan] = useState<CloudPlan>(), [error, setError] = useState<unknown>(), [notice, setNotice] = useState(''), [typed, setTyped] = useState('')
  const [busy, setBusy] = useState<'plan' | 'now' | 'idle' | undefined>('plan')
  const first = useFirstFocus<HTMLButtonElement>(), field = useRef<HTMLInputElement>(null)
  // Desligada e ainda cobrada, parar é liberar. E o reinício que o Google faz é à força: o botão diz o que vai acontecer.
  const [free] = useState(action === 'stop' && isBilled(power)), forced = action === 'restart' && plan?.via === 'provider' && power?.provider === 'google'
  const verb = free ? t('Liberar a máquina') : action === 'stop' ? t('Parar') : forced ? t('Forçar reinício') : t('Reiniciar')

  const ask = async () => {
    setBusy('plan'); setError(undefined)
    try { setPlan(await send<CloudPlan>(machineRoute(pc) + '/power/plan', { action })) }
    catch (failure) { if (failure instanceof ApiError && failure.body.cancelled) return cancel(); setError(failure); setPlan(undefined) }
    finally { setBusy(undefined) }
  }
  const begun = useRef(false)
  useEffect(() => { if (!begun.current) { begun.current = true; void ask() } })

  const sure = !plan?.confirm || typed.trim() === plan.confirm
  const run = async (when: 'now' | 'idle') => {
    if (!plan || !sure || busy) return
    setBusy(when); setNotice('')
    try {
      await send(machineRoute(pc) + '/power/run', { plan: plan.id, when, ...(plan.confirm ? { confirm: typed.trim() } : {}) })
      if (when === 'idle') toast(action === 'stop' ? tr('Ela para quando o que está rodando terminar.') : tr('Ela reinicia quando o que está rodando terminar.'))
      finish()
    } catch (failure) {
      setBusy(undefined)
      if (failure instanceof ApiError && failure.body.cancelled) return
      // O que o intermediador viu de novo entra no lugar da prévia antiga, e o nome é digitado outra vez: valia para os efeitos de antes.
      const next = failure instanceof ApiError && failure.status === 409 ? failure.body.plan as CloudPlan | undefined : undefined
      if (next) setPlan(next); else if (failure instanceof ApiError && failure.body.expired) await ask(); else return setNotice(errorText(failure))
      setTyped(''); field.current?.focus()
      // Com a prévia nova vem o que mudou: outro vínculo, outra pessoa ou outro trabalho.
      setNotice(next ? errorText(failure) : t('A situação da máquina mudou ou a prévia venceu. Confira de novo.'))
    }
  }
  const working = plan ? plan.busy.filter(item => item.holds !== false).length + plan.others : 0, closed = Boolean(plan?.blocked || error)
  return (
    <Dialog wide title={free ? t('Liberar {{machine}}?', { machine: name }) : action === 'stop' ? t('Parar {{machine}}?', { machine: name }) : t('Reiniciar {{machine}}?', { machine: name })} onClose={cancel} footer={<>
      <Button ref={first} autoFocus onClick={cancel}>{closed ? t('Fechar') : t('Cancelar')}</Button>
      {!closed && working && plan?.waits !== false ? <Button busy={busy === 'idle'} disabled={Boolean(busy) || !sure} onClick={() => void run('idle')}>{t('Esperar terminarem')}</Button> : null}
      {closed ? null : <Button variant="solidDanger" busy={busy === 'now'} disabled={!plan || Boolean(busy) || !sure} onClick={() => void run('now')}>{verb}</Button>}
    </>}>
      <form className="grid gap-4 text-sm" aria-busy={busy === 'plan'} onSubmit={event => { event.preventDefault(); void run('now') }}>
        <Origin pc={pc} />
        {notice ? <p role="alert" className="rounded-lg bg-warn-soft px-3 py-2">{notice}</p> : null}
        {error ? <Problem error={error} pc={pc} retry={ask} /> : plan ? <Effects plan={plan} /> : <Skeletons count={3} className="h-8" />}
        {plan?.confirm && !plan.blocked ? <Field label={t('Digite {{name}} para confirmar', { name: plan.confirm })}><Input ref={field} autoComplete="off" autoCapitalize="none" spellCheck={false} value={typed} onChange={event => setTyped(event.target.value)} /></Field> : null}
      </form>
    </Dialog>
  )
}

const Part = ({ title, icon: Icon, children }: { title: string; icon?: typeof Lock; children: ReactNode }) => <section aria-label={title} className="grid gap-1"><h3 className="flex items-center gap-1.5 text-sm">{Icon ? <Icon className="size-4 shrink-0 text-muted" aria-hidden /> : null}{title}</h3>{children}</section>
/** Linhas iguais viram uma, com quantas são: três conexões SSH da mesma pessoa. */
const grouped = (lines: string[]) => [...lines.reduce((all, line) => all.set(line, (all.get(line) ?? 0) + 1), new Map<string, number>())]
/** Qual máquina é no provedor e tudo o que para com ela: o que roda, quem está usando, os sites e o que continua cobrado. */
function Effects({ plan }: { plan: CloudPlan }) {
  const t = useT(), { target, busy, others, people, sites, names, otherNames = 0, notes, blocked, action } = plan, stops = action === 'stop'
  // Sem resposta da máquina não se sabe o que roda, e dizer "nada" seria um palpite.
  const stopping = grouped(busy.map(item => said(item.what)))
  const mute = notes.some(note => note.text === msg('Não deu para saber o que está rodando nesta máquina.'))
  return (
    <>
      {blocked ? <p role="alert" className="flex items-start gap-2 rounded-lg bg-warn-soft px-3 py-2"><Lock className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />{said(blocked)}</p> : null}
      {target ? <p className="flex items-start gap-2 rounded-lg bg-side px-3 py-2"><Cloud className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden /><span className="min-w-0 [overflow-wrap:anywhere]"><span className="font-medium">{target.name}</span> <span className="text-muted">{[target.ip, target.region, target.account].filter(Boolean).join(' · ')}</span></span></p> : null}
      {busy.length || others ? <Part title={stops ? t('Isto para junto') : t('Isto é interrompido')}><ul className="grid list-disc gap-0.5 pl-5">{stopping.map(([what, count]) => <li key={what} className="[overflow-wrap:anywhere]">{what}{count > 1 ? ' (' + count + ')' : ''}</li>)}{others ? <li>{t('{{count}} de outras pessoas', { count: others })}</li> : null}</ul></Part>
        : blocked || mute ? null : <Hint>{t('Nenhuma conversa, card ou tarefa rodando nela agora.')}</Hint>}
      {people.length ? <Part title={t('Quem está com ela aberta')} icon={Users}><p>{people.map(person => person.name).join(', ')}</p></Part> : null}
      {sites.length ? <Part title={t('Sai do ar')} icon={Globe}><p className="[overflow-wrap:anywhere]">{sites.join(', ')}</p></Part> : null}
      {names.length || otherNames ? <Part title={t('Nomes que apontam para ela')}>{names.length ? <p className="[overflow-wrap:anywhere]">{names.join(', ')}</p> : null}{otherNames ? <p className="text-muted">{t('Outros {{count}} são de projetos que você não alcança.', { count: otherNames })}</p> : null}</Part> : null}
      {notes.length ? <Part title={t('Bom saber')}><ul className="grid list-disc gap-1 pl-5">{notes.map((note, index) => <li key={index}>{said(note)}</li>)}</ul></Part> : null}
    </>
  )
}