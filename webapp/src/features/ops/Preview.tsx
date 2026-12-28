import { Lock, TriangleAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Brand } from '@/components/Brand'
import { Origin } from '@/components/Origin'
import { Problem } from '@/components/Problem'
import { Field, Hint, Input, Skeletons, Toggle } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { CodeBlock } from '@/features/chat/CodeBlock'
import { ApiError, errorText, request, said } from '@/lib/api'
import { OPERATIONS, OTHERS, type OpId, type Plan, type Port, type PublicPort, type SecretParam, type Task } from '@/lib/contract'
import { bytes } from '@/lib/format'
import { useT } from '@/lib/i18n'
import type { Device } from '@/lib/types'
import { useFirstFocus } from './focus'
import { opVerb } from './verbs'

interface Props {
  device: Device; op: OpId; params: Record<string, unknown>; secrets: Partial<Record<SecretParam, string>>
  finish(done: { task: Task; params: Record<string, unknown> }): void; cancel(): void
}
const isSsh = (port: PublicPort) => /^sshd?$/.test(port.process)

/** A prévia e a confirmação (níveis 2 e 3). Mudar uma escolha pede outra prévia: o que está escrito é sempre o que vai rodar. */
export function Preview({ device, op, params: initial, secrets, finish, cancel }: Props) {
  const t = useT()
  const [params, setParams] = useState(initial)
  const [plan, setPlan] = useState<Plan>()
  const [error, setError] = useState<unknown>()
  const [notice, setNotice] = useState('')
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState<'plan' | 'run' | undefined>('plan')
  const round = useRef(0), field = useRef<HTMLInputElement>(null)
  const rule = OPERATIONS[op], verb = t(opVerb[op])
  const first = useFirstFocus<HTMLButtonElement>(rule.level === 2)

  const ask = async (wanted: Record<string, unknown>) => {
    const mine = ++round.current
    setBusy('plan'); setError(undefined); setParams(wanted)
    try {
      const next = await request<Plan>(device, 'ops', { action: 'plan', op, params: wanted })
      if (mine === round.current) setPlan(next)
    } catch (failure) {
      if (mine !== round.current) return
      if (failure instanceof ApiError && failure.body.cancelled) return cancel()
      setError(failure); setPlan(undefined)
    } finally { if (mine === round.current) setBusy(undefined) }
  }
  // Uma vez, ao abrir. A senha, quando a máquina a pede, aparece por cima.
  const begun = useRef(false)
  useEffect(() => { if (!begun.current) { begun.current = true; void ask(initial) } })

  const sure = !plan?.confirm || typed.trim() === plan.confirm
  const run = async () => {
    if (!plan || !sure) return
    setBusy('run'); setNotice('')
    try { finish({ task: await request<Task>(device, 'ops', { action: 'run', plan: plan.id, ...(plan.confirm ? { confirm: typed.trim() } : {}), ...secrets }), params }) }
    catch (failure) {
      setBusy(undefined)
      if (failure instanceof ApiError && failure.body.cancelled) return
      // A prévia vale 5 min e um uso. Vencida, é refeita e a pessoa confere de novo: o nome digitado valia para os efeitos de antes.
      if (failure instanceof ApiError && failure.status === 409) {
        await ask(params)
        setTyped(''); field.current?.focus()
        setNotice(t('A situação da máquina mudou ou a prévia venceu. Confira de novo.'))
      } else setNotice(errorText(failure))
    }
  }
  const idle = op === 'machine.reboot' && params.when !== 'idle' && Boolean(plan?.effects.sessions.length)
  return (
    <Dialog wide title={plan ? said(plan.title) + '?' : verb + '?'} onClose={cancel} footer={<>
      <Button ref={first} autoFocus={rule.level === 2} onClick={cancel}>{plan?.blocked || error ? t('Fechar') : t('Cancelar')}</Button>
      {idle && !plan?.blocked ? <Button disabled={Boolean(busy)} onClick={() => void ask({ ...params, when: 'idle' })}>{t('Esperar terminarem')}</Button> : null}
      {plan?.blocked || error ? null : <Button variant={rule.level === 3 || op === 'unit.stop' ? 'solidDanger' : 'primary'} busy={busy === 'run'} disabled={!plan || Boolean(busy) || !sure} onClick={() => void run()}>{verb}</Button>}
    </>}>
      <form className="grid gap-4 text-sm" aria-busy={busy === 'plan'} onSubmit={event => { event.preventDefault(); if (!busy) void run() }}>
        <Origin pc={device.id} />
        {notice ? <p role="alert" className="rounded-lg bg-warn-soft px-3 py-2">{notice}</p> : null}
        {error ? <Problem error={error} pc={device.id} retry={() => ask(params)} /> : plan ? <Body plan={plan} chosen={Array.isArray(params.ports) ? params.ports as Port[] : undefined} busy={busy === 'run'} keep={ports => void ask({ ...params, ports })} /> : <Skeletons count={3} className="h-8" />}
        {plan?.confirm && !plan.blocked ? <Field label={t('Digite {{name}} para confirmar', { name: plan.confirm })}><Input ref={field} autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} value={typed} onChange={event => setTyped(event.target.value)} /></Field> : null}
      </form>
    </Dialog>
  )
}

function Body({ plan, chosen, busy, keep }: { plan: Plan; chosen?: Port[]; busy: boolean; keep(ports: Port[]): void }) {
  const t = useT()
  const { effects } = plan
  const { projects, sessions } = effects.total
  const names = effects.down.map(name => name === OTHERS.name || name === OTHERS.id ? t('Outros') : name)
  const downtime = effects.downtimeSec === undefined ? '' : effects.downtimeSec < 90 ? t('{{count}} segundos', { count: effects.downtimeSec }) : t('{{count}} minutos', { count: Math.round(effects.downtimeSec / 60) })
  const costs = [effects.downloadBytes ? t('Baixa {{size}}.', { size: bytes(effects.downloadBytes) }) : '', effects.diskBytes ? t('Usa {{size}} de disco.', { size: bytes(effects.diskBytes) }) : ''].filter(Boolean)
  return (
    <>
      {plan.blocked ? <p role="alert" className="flex items-start gap-2 rounded-lg bg-warn-soft px-3 py-2"><Lock className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />{said(plan.blocked)}</p> : null}
      {projects ? <div className="grid gap-1"><p className="font-medium">{downtime ? t('{{count}} projetos saem do ar por cerca de {{time}}.', { count: projects, time: downtime }) : plan.op === 'machine.reboot' ? t('{{count}} projetos ficam fora do ar até ela voltar.', { count: projects }) : t('{{count}} projetos saem do ar.', { count: projects })}</p><p className="text-muted">{names.join(', ')}</p></div> : null}
      {sessions ? <div className="grid gap-1"><p className="font-medium">{t('{{count}} sessões estão rodando e vão parar:', { count: sessions })}</p><ul className="grid list-disc gap-0.5 pl-5">{effects.sessions.map(session => <li key={session.id}>{session.id === OTHERS.id ? t('Outros') : session.title}</li>)}</ul></div> : null}
      {projects || sessions || effects.ports ? null : <Hint>{t('Nada sai do ar e nenhuma sessão para.')}</Hint>}
      {costs.length || effects.notes.length ? <ul className="grid list-disc gap-1 pl-5">{costs.map(cost => <li key={cost}>{cost}</li>)}{effects.notes.map((note, index) => <li key={index}>{said(note)}</li>)}</ul> : null}
      {plan.steps.length ? <section className="grid gap-1" aria-label={t('O que vai acontecer')}><h3 className="text-sm">{t('O que vai acontecer')}</h3><ol className="grid list-decimal gap-1 pl-5">{plan.steps.map((step, index) => <li key={index}>{said(step)}</li>)}</ol></section> : null}
      {effects.ports ? <Ports ports={effects.ports} chosen={chosen} editable={plan.op === 'firewall.enable' && !plan.blocked} busy={busy} keep={keep} /> : null}
      {OPERATIONS[plan.op].reverts && !plan.blocked ? <p className="flex items-start gap-2 rounded-lg bg-warn-soft px-3 py-2"><TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />{t('Depois de aplicar você tem 60 s para confirmar que ainda alcança a máquina. Sem resposta, ou se você fechar a tela, a mudança é desfeita.')}</p> : null}
      {plan.commands.length ? plan.blocked ? <Commands plan={plan} /> : <details><summary className="hit w-fit font-medium text-accent hover:underline">{t('Ver os comandos')}</summary><div className="mt-2"><Commands plan={plan} /></div></details> : null}
    </>
  )
}
const Commands = ({ plan }: { plan: Plan }) => <CodeBlock language="bash" code={plan.commands.join('\n')} wrap />

/** Toda porta que hoje responde de fora. A do ssh não se fecha; as do Docker não dependem do firewall. */
function Ports({ ports, chosen, editable, busy, keep }: { ports: PublicPort[]; /** O que a pessoa marcou: vale na hora, enquanto a prévia nova não chega. */ chosen?: Port[]; editable: boolean; busy: boolean; keep(ports: Port[]): void }) {
  const t = useT()
  const docker = ports.filter(port => port.docker), own = ports.filter(port => !port.docker)
  const open = own.filter(port => isSsh(port) || (editable && chosen ? chosen.includes(port.port) : port.allowed)).map(port => port.port)
  const flip = (port: Port, on: boolean) => keep(on ? [...open, port] : open.filter(item => item !== port))
  return (
    <>
      {own.length ? <section aria-label={t('Portas que respondem de fora')} className="grid"><h3 className="text-sm">{t('Portas que respondem de fora')}</h3>
        {own.map(port => <Toggle key={port.port} label={port.port + ' · ' + port.process} hint={isSsh(port) ? t('Sempre aberta: é por ela que se entra na máquina.') : open.includes(port.port) ? t('Continua aberta.') : t('Fecha para quem vem de fora.')} checked={open.includes(port.port)} disabled={!editable || busy || isSsh(port)} onChange={on => flip(port.port, on)} />)}</section> : null}
      {docker.length ? <section aria-label={t('Portas do Docker')} className="grid gap-1.5 rounded-lg border p-3"><h3 className="flex items-center gap-2 text-sm"><Brand id="docker" title="" />{t('Portas do Docker')}</h3><p>{t('O Docker abre estas por fora do firewall. Elas continuam abertas.')}</p>
        <ul className="grid gap-0.5 font-mono text-[0.8rem]">{docker.map(port => <li key={port.port}>{port.port} · {port.process}</li>)}</ul></section> : null}
    </>
  )
}
