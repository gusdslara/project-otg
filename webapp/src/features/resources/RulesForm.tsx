import { useState } from 'react'
import { Field, Input, Select, Toggle } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { attempt, toast } from '@/features/shell/feedback'
import { effortLabel } from '@/lib/agents'
import { tr, useT } from '@/lib/i18n'
import type { HelperEffort, HelperFamily, ResourceRules } from '../../../../shared/resources'
import { change } from './data'

const FAMILIES: [HelperFamily, string][] = [['fable', 'Fable'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku'], ['other', 'Codex']]
const hours = Array.from({ length: 24 }, (_, hour) => hour)

/** Os limites desta máquina. Ficam gravados nela e valem na hora. */
export function RulesForm({ pc, rules, disabled }: { pc: string; rules: ResourceRules; disabled: boolean }) {
  const t = useT(), [draft, setDraft] = useState(rules), [busy, setBusy] = useState(false)
  const pair = (key: 'ram' | 'cpu' | 'disk', at: 0 | 1, label: string, unit: string, step = 1) => <Field label={label + ' (' + unit + ')'}>
    <Input type="number" inputMode="decimal" min={0} step={step} value={Number.isNaN(draft[key][at]) ? '' : draft[key][at]} onChange={event => setDraft({ ...draft, [key]: draft[key].map((value, index) => index === at ? event.target.valueAsNumber : value) as [number, number] })} /></Field>
  const number = (label: string, value: number, put: (value: number) => void, max: number, hint?: string) => <Field label={label} hint={hint}><Input type="number" inputMode="numeric" min={0} max={max} value={Number.isNaN(value) ? '' : value} onChange={event => put(event.target.valueAsNumber)} /></Field>
  const save = () => { setBusy(true); void attempt(async () => { await change(pc, { action: 'rules', rules: draft }); toast(tr('Salvo na máquina.')) }).finally(() => setBusy(false)) }
  return (
    <form className="grid gap-5" onSubmit={event => { event.preventDefault(); save() }}>
      <fieldset disabled={disabled} className="grid gap-5">
        <Toggle label={t('Proteger os recursos da máquina')} hint={t('Desligado, tudo começa na hora e nada é pausado.')} checked={draft.on} disabled={disabled} onChange={on => setDraft({ ...draft, on })} />
        <section className="grid gap-2"><h4 className="font-medium">{t('Quando segurar e quando pausar')}</h4>
          <div className="grid grid-cols-2 gap-3">
            {pair('ram', 0, t('Memória: segurar'), '%')}{pair('ram', 1, t('Memória: pausar'), '%')}
            {pair('cpu', 0, t('Processador: segurar'), t('carga por núcleo'), 0.1)}{pair('cpu', 1, t('Processador: pausar'), t('carga por núcleo'), 0.1)}
            {pair('disk', 0, t('Disco: segurar'), t('GB livres'))}{pair('disk', 1, t('Disco: pausar'), t('GB livres'))}
            <Field label={t('A noite começa')}><Select value={draft.night[0]} onChange={event => setDraft({ ...draft, night: [Number(event.target.value), draft.night[1]] })}>{hours.map(hour => <option key={hour} value={hour}>{hour}:00</option>)}</Select></Field>
            <Field label={t('A noite acaba')}><Select value={draft.night[1]} onChange={event => setDraft({ ...draft, night: [draft.night[0], Number(event.target.value)] })}>{hours.map(hour => <option key={hour} value={hour}>{hour}:00</option>)}</Select></Field>
          </div>
          {number(t('Conversas trabalhando ao mesmo tempo'), draft.most, most => setDraft({ ...draft, most }), 100, t('0 é sem limite: só os recursos decidem.'))}
          <Toggle label={t('Mandar pedidos novos para outra máquina')} hint={t('Quando esta estiver cheia, se outra tiver o mesmo projeto, folga e o mesmo agente. Sem nenhuma, o pedido espera aqui.')} checked={draft.move} disabled={disabled} onChange={move => setDraft({ ...draft, move })} /></section>
        <section className="grid gap-2"><h4 className="font-medium">{t('Subagentes que a IA cria sozinha')}</h4>
          <p className="text-sm text-muted">{t('Contam em cada pedido seu. Se você pedir um número, como “crie 10 subagentes”, vale o número que você pediu.')}</p>
          <div className="grid grid-cols-2 gap-3 @min-[26rem]:grid-cols-3">{FAMILIES.map(([id, name]) => <div key={id}>{number(name, draft.helpers[id], value => setDraft({ ...draft, helpers: { ...draft.helpers, [id]: value } }), 100)}</div>)}
            <Field label={t('Esforço máximo')}><Select value={draft.helpers.effort} onChange={event => setDraft({ ...draft, helpers: { ...draft.helpers, effort: event.target.value as HelperEffort } })}>{(['low', 'medium', 'high', 'xhigh', 'max'] as const).map(id => <option key={id} value={id}>{effortLabel(id)}</option>)}</Select></Field></div>
          <p className="text-xs text-muted">{t('O Antigravity não deixa o OTG limitar os subagentes dele.')}</p>
          {number(t('Sub-sessões abertas pela IA, por conversa'), draft.children, children => setDraft({ ...draft, children }), 50)}</section>
      </fieldset>
      <Button type="submit" variant="primary" busy={busy} disabled={disabled} className="justify-self-start">{t('Salvar limites')}</Button>
    </form>
  )
}
