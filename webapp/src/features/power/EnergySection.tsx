import { CircleSlash, Eye, Lightbulb, MoonStar, ReceiptText } from 'lucide-react'
import { useState } from 'react'
import { Hint, Section } from '@/components/ui/basics'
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
import { ruleInput, ruleTexts } from './rule'

/** Quando a máquina para sozinha e quando ela liga, em Ajustes. Só com o provedor conectado: a parte Provedor, logo acima, é quem oferece conectar e quem conta uma leitura que falhou. */
export function EnergySection({ machine }: { machine: MachineView }) {
  const t = useT(), send = useCloudSend(), linked = Boolean(machine.power?.provider), manages = machine.can.includes('machines.manage'), { data } = usePower(machine.id, { enabled: linked })
  const [editing, setEditing] = useState(false), [busy, setBusy] = useState(false)
  if (!linked || !data || machine.role === 'phone' || (!manages && data.rule?.mode !== 'idle')) return null
  const { rule, production, power, savings, advice } = data, on = rule?.mode === 'idle' ? rule : undefined
  /** Em produção o intermediador responde com o que sai do ar e o nome a digitar; só com ele a mudança vale. */
  const change = (input: PowerRuleInput, done: string) => attempt(async () => {
    const path = machineRoute(machine.id) + '/power'
    setBusy(true)
    try {
      await send<PowerReport>(path, input, 'PATCH').catch(async (error: unknown) => {
        if (!(error instanceof ApiError) || error.status !== 409 || typeof error.body.confirm !== 'string') throw error
        const name = error.body.confirm, down = Array.isArray(error.body.down) ? error.body.down as string[] : []
        if (!await confirmName({ title: tr('Deixar {{name}} parar sozinha?', { name }), verb: tr('Aceitar'), name, pc: machine.id, children: <>
          <p>{tr('Esta máquina é de produção. Quando ela parar, sai do ar para todo mundo:')}</p>
          {down.length ? <ul className="grid list-disc gap-0.5 pl-5">{down.map(item => <li key={item} className="[overflow-wrap:anywhere]">{item}</li>)}</ul> : <p className="text-muted">{tr('Nenhum site ou nome conhecido. Confira antes o que ela serve.')}</p>}
        </> })) throw new ApiError(tr('Nada mudou.'), 0, { cancelled: true })
        await send<PowerReport>(path, { ...input, confirm: name }, 'PATCH')
      })
      setEditing(false); toast(done)
    } finally { setBusy(false) }
  })
  return (
    <Section title={t('Energia')} icon={MoonStar}>
      {editing ? <RuleForm rule={rule} production={production} busy={busy} note={<Bill power={power} />} onCancel={() => setEditing(false)} onSave={next => void change(ruleInput(next), on ? tr('Regra salva.') : tr('Regra aceita. Por enquanto ela só anota quando teria parado.'))} /> : <>
        <div className="flex flex-wrap items-start gap-x-4 gap-y-2 text-sm">
          <div className="grid min-w-0 flex-1 basis-60 gap-1">{on ? ruleTexts(t, on).map(text => <p key={text} className="first:font-medium [&:not(:first-child)]:text-muted">{text}</p>) : <><p className="font-medium">{t('Nunca para sozinha.')}</p><p className="text-muted">{production ? t('Máquina de produção: fica assim até alguém aceitar uma regra, com o nome dela digitado.') : t('Ela pode parar depois de um tempo sem nada rodando e ligar quando alguém pedir.')}</p></>}</div>
          {manages ? <div className="flex flex-wrap gap-2"><Button variant={on ? 'outline' : 'tonal'} onClick={() => setEditing(true)}>{on ? t('Mudar a regra') : t('Deixar parar sozinha')}</Button>{on ? <Button variant="ghost" busy={busy} disabled={busy} onClick={() => void change({ mode: 'never' }, tr('Ela não para mais sozinha.'))}>{t('Nunca parar sozinha')}</Button> : null}</div> : null}</div>
        {on || manages ? <Bill power={power} /> : null}
        {on && power.idle?.phase === 'blocked' ? <Blocked machine={machine} idle={power.idle} manages={manages} /> : null}
        {on?.observing ? <Watching report={data} until={on.observing.until} busy={busy} onBegin={manages ? () => void change({ observe: false }, tr('A regra vale a partir de agora.')) : undefined} /> : null}
        {on && savings && savings.hours > 0 ? <Hint>{on.observing ? t('Em 30 dias ela teria ficado parada {{hours}} h.', { hours: number(savings.hours, 1) }) : t('Nos últimos 30 dias ela ficou parada {{hours}} h.', { hours: number(savings.hours, 1) })}{savings.cents && savings.currency ? ' ' + t('São até {{value}} a menos na conta.', { value: cash(savings.cents, savings.currency as Currency) }) : ''}</Hint> : null}
        {on && advice ? <p role="note" className="flex items-start gap-2.5 rounded-lg bg-surface-2 px-3 py-2 text-sm"><Lightbulb className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />{said(advice)}</p> : null}
      </>}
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
