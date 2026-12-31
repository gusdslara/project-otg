import { CircleSlash, Eye, Lightbulb, MoonStar, ReceiptText } from 'lucide-react'
import { useState } from 'react'
import { Hint, Section, Toggle } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { machineRoute, useCloudSend, usePower } from '@/features/cloud/data'
import { providerName } from '@/features/cloud/providers'
import { cash } from '@/features/finance/money'
import { confirmName } from '@/features/machines/tabs/confirm-name'
import { attempt, toast } from '@/features/shell/feedback'
import { openSheet } from '@/features/shell/sheets'
import { ApiError, said } from '@/lib/api'
import { number } from '@/lib/format'
import { tr, useT } from '@/lib/i18n'
import { duration, when } from '@/lib/time'
import type { MachineView } from '@/live/machines'
import type { Currency } from '../../../../shared/finance'
import type { PowerBlock, PowerReport, PowerRuleInput, PowerView } from '../../../../shared/power'
import { RuleForm } from './RuleForm'
import { acting, hereZone, idleText, NIGHT, restTexts, ruleInput, ruleTexts, sleepText } from './rule'
import { SleepForm } from './SleepForm'

/**
 * As duas chaves de poupar: desligar quando ficar ociosa e desligar em um horário, uma sem depender da outra. Em toda máquina de um provedor, e também nas VPS
 * ainda sem ele: a chave fica guardada e a tela diz o que falta para ela valer. A de quem o painel depende não tem como ligar nenhuma.
 */
export function EnergySection({ machine }: { machine: MachineView }) {
  const t = useT(), send = useCloudSend(), linked = Boolean(machine.power?.provider), manages = machine.can.includes('machines.manage'), hosted = linked || (Boolean(machine.power) && (machine.role === 'dev' || machine.role === 'deploy')), { data } = usePower(machine.id, { enabled: hosted })
  const [editing, setEditing] = useState(false), [busy, setBusy] = useState(false)
  if (!hosted || !data || machine.role === 'phone' || (!manages && !acting(data.rule))) return null
  const { rule, production, power, savings, advice } = data, on = acting(rule) ? rule : undefined, sleep = rule?.sleep, here = Boolean(data.panel?.here || data.panel?.needed)
  /** Em produção o intermediador responde com o que sai do ar e o nome a digitar; só com ele a mudança vale. */
  const change = (input: PowerRuleInput, done: string) => attempt(async () => {
    const path = machineRoute(machine.id) + '/power'
    setBusy(true)
    try {
      await send<PowerReport>(path, input, 'PATCH').catch(async (error: unknown) => {
        if (!(error instanceof ApiError) || error.status !== 409 || typeof error.body.confirm !== 'string') throw error
        const name = error.body.confirm, down = Array.isArray(error.body.down) ? error.body.down as string[] : []
        if (!await confirmName({ title: tr('Deixar {{name}} desligar sozinha?', { name }), verb: tr('Aceitar'), name, pc: machine.id, children: <>
          <p>{tr('Esta máquina é de produção. Quando ela parar, sai do ar para todo mundo:')}</p>
          {down.length ? <ul className="grid list-disc gap-0.5 pl-5">{down.map(item => <li key={item} className="[overflow-wrap:anywhere]">{item}</li>)}</ul> : <p className="text-muted">{tr('Nenhum site ou nome conhecido. Confira antes o que ela serve.')}</p>}
        </> })) throw new ApiError(tr('Nada mudou.'), 0, { cancelled: true })
        await send<PowerReport>(path, { ...input, confirm: name }, 'PATCH')
      })
      setEditing(false); toast(done)
    } finally { setBusy(false) }
  })
  // Sem regra ainda, o fuso é o de quem liga a chave: o servidor não sabe qual é.
  const zone = rule ? {} : { zone: hereZone() }
  const idle = (value: boolean) => void change(value ? { mode: 'idle', observe: false, ...zone } : { mode: 'never' }, value ? tr('Ela desliga quando ficar ociosa.') : tr('Ela não desliga mais por ficar ociosa.'))
  const night = (value: boolean) => void change(value ? { sleep: { ...sleep ?? NIGHT, on: true }, observe: false, ...zone } : { sleep: { ...sleep ?? NIGHT, on: false } }, value ? tr('Ela desliga no horário escolhido.') : tr('Ela não tem mais horário para desligar.'))
  return (
    <Section title={t('Energia')} icon={MoonStar}>
      {manages ? <div className="grid gap-3">
        <Toggle label={t('Desligar quando ficar ociosa')} hint={rule?.mode === 'idle' ? idleText(t, rule) : t('Depois de um tempo sem conversa, card, tarefa ou pessoa.')} checked={rule?.mode === 'idle'} disabled={busy || (here && rule?.mode !== 'idle')} onChange={idle} />
        <Toggle label={t('Desligar em um horário')} hint={sleep?.on ? sleepText(t, sleep) : t('Todo dia, ou nos dias que você escolher, como na madrugada.')} checked={sleep?.on === true} disabled={busy || (here && !sleep?.on)} onChange={night} />
        {sleep?.on ? <SleepForm key={JSON.stringify([sleep, rule!.zone])} sleep={sleep} zone={rule!.zone} busy={busy} onSave={(next, zone) => void change({ sleep: next, zone }, tr('Horário salvo.'))} /> : null}
      </div> : null}
      {here && !on ? <Hint>{t('O painel depende desta máquina: desligada, nada ligaria as outras de volta. Por isso ela fica sempre ligada.')}</Hint> : null}
      {production && !on && !here ? <Hint>{t('Máquina de produção: para ligar uma das chaves, é preciso digitar o nome dela.')}</Hint> : null}
      {(on || manages) && !here ? <Bill power={power} /> : null}
      {on && power.idle?.phase === 'blocked' ? <Blocked machine={machine} idle={power.idle} manages={manages} /> : null}
      {editing && on ? <RuleForm rule={on} production={production} busy={busy} onCancel={() => setEditing(false)} onSave={next => void change(ruleInput(next), tr('Regra salva.'))} /> : on ? <div className="flex flex-wrap items-start gap-x-4 gap-y-2 text-sm">
        <div className="grid min-w-0 flex-1 basis-60 gap-1 text-muted">{(manages ? restTexts : ruleTexts)(t, on).map(text => <p key={text}>{text}</p>)}</div>
        {manages ? <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setEditing(true)}>{t('Ajustar')}</Button>{on.observing ? null : <Button variant="ghost" busy={busy} disabled={busy} onClick={() => void change({ observe: true }, tr('Nada para por enquanto: ela só anota quando teria parado.'))}>{t('Só observar')}</Button>}</div> : null}</div> : null}
      {on?.observing ? <Watching report={data} until={on.observing.until} busy={busy} onBegin={manages ? () => void change({ observe: false }, tr('A regra vale a partir de agora.')) : undefined} /> : null}
      {on && savings && savings.hours > 0 ? <Hint>{on.observing ? t('Em 30 dias ela teria ficado parada {{hours}} h.', { hours: number(savings.hours, 1) }) : t('Nos últimos 30 dias ela ficou parada {{hours}} h.', { hours: number(savings.hours, 1) })}{savings.cents && savings.currency ? ' ' + t('São até {{value}} a menos na conta.', { value: cash(savings.cents, savings.currency as Currency) }) : ''}</Hint> : null}
      {on && advice ? <p role="note" className="flex items-start gap-2.5 rounded-lg bg-surface-2 px-3 py-2 text-sm"><Lightbulb className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />{said(advice)}</p> : null}
    </Section>
  )
}

/** Antes de aceitar a regra: o que muda na conta. Onde o provedor cobra o plano inteiro, parar não economiza nada. */
function Bill({ power: { provider, billing } }: { power: PowerView }) {
  const t = useT(), name = provider ? providerName(provider) : t('O provedor')
  if (billing === 'continues') return <p role="note" data-bill="continues" className="flex items-start gap-2.5 rounded-lg bg-warn-soft px-3 py-2 text-sm"><ReceiptText className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden /><span className="min-w-0"><span className="font-medium">{t('Parar não reduz a conta.')}</span> {t('{{provider}} cobra o plano inteiro com a máquina parada. Só faz sentido por segurança ou por barulho.', { provider: name })}</span></p>
  return billing === 'partly' ? <Hint data-bill="partly" className="text-[0.8rem]">{provider === 'magalu' ? t('Parada, a máquina deixa de ser cobrada. Volumes extras continuam.') : t('Parada, a máquina deixa de ser cobrada. Discos e IP fixo continuam.')}</Hint> : null
}

const REMEDY: Partial<Record<PowerBlock, { sheet: string; key?: true }>> = { provider: { sheet: '' }, panel: { sheet: '/painel' }, key: { sheet: '/conta', key: true }, expiring: { sheet: '/conta', key: true } }
/** Com a regra aceita, por que ela ainda não para, e o que fazer. */
function Blocked({ machine, idle: { why, fix, block }, manages }: { machine: MachineView; idle: NonNullable<PowerView['idle']>; manages: boolean }) {
  const t = useT(), remedy = block && REMEDY[block]
  return (
    <div role="note" data-block={block} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-warn-soft px-3 py-2 text-sm"><CircleSlash className="size-4 shrink-0 self-start text-warn" aria-hidden />
      <div className="grid min-w-0 flex-1 basis-52 gap-0.5"><p className="font-medium">{t('Por enquanto ela não para sozinha.')}</p>{why ? <p>{said(why)}</p> : null}{fix ? <p className="text-muted">{said(fix)}</p> : null}</div>
      {remedy && manages ? <Button size="sm" onClick={() => openSheet('nuvem', machine.id + remedy.sheet)}>{remedy.key ? t('Trocar a chave') : t('Abrir Provedor')}</Button> : null}</div>
  )
}

const SHOWN = 6
/** Só observar: quando ela teria parado e por quanto tempo. Começar a parar é um segundo ato, de quem leu a lista. */
function Watching({ report: { wouldStop = [] }, until, busy, onBegin }: { report: PowerReport; until: number; busy: boolean; onBegin?(): void }) {
  const t = useT(), [all, setAll] = useState(false), [now] = useState(() => Date.now()), ripe = until <= now, list = [...wouldStop].sort((a, b) => b.at - a.at)
  return (
    <div data-watching className="grid gap-3 rounded-xl border bg-surface p-4 text-sm">
      <div className="flex items-start gap-2.5"><Eye className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden /><div className="grid min-w-0 gap-0.5"><p className="font-medium">{t('Só observando: nada para ainda.')}</p><p className="text-muted">{ripe ? t('Já há dias suficientes. Leia a lista e decida.') : t('Leia a lista por alguns dias antes de decidir. Até {{when}} ela ainda é curta.', { when: when(until) })}</p></div></div>
      {list.length ? <div className="grid gap-1.5"><h3 className="text-sm">{t('Teria parado')}</h3><ul className="divide-y border-y">{(all ? list : list.slice(0, SHOWN)).map(item => <li key={item.at} className="grid gap-0.5 py-2"><p className="flex flex-wrap gap-x-2"><span className="font-medium">{when(item.at)}</span><span className="text-muted">{item.until ? t('por {{time}}', { time: duration(item.until - item.at) }) : t('e ainda estaria parada')}</span></p><p className="text-[0.8rem] text-muted">{said(item.why)}</p></li>)}</ul>
        {list.length > SHOWN && !all ? <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => setAll(true)}>{t('Ver as {{count}} vezes', { count: list.length })}</Button> : null}</div> : <p className="text-muted">{t('Nenhuma vez até agora: ela ainda não ficou sem trabalho pelo tempo da regra.')}</p>}
      {onBegin ? <Button className="justify-self-start" variant={ripe && list.length ? 'primary' : 'outline'} busy={busy} disabled={busy} onClick={onBegin}>{t('Começar a parar')}</Button> : null}
    </div>
  )
}
