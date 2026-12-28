import { useState } from 'react'
import { Field, Hint, Input } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { attempt, toast } from '@/features/shell/feedback'
import { Sheet } from '@/features/shell/Sheet'
import { tr, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { useMachines } from '@/live/machines'
import type { CloudReport } from '../../../../shared/cloud'
import { machineRoute, useCloudSend } from './data'

const PLACE = 'onde-o-painel-roda', OUTSIDE = '-'
/** A pergunta que falta antes de qualquer parada: em que máquina o painel roda, e de quais outras ele depende. Nenhuma dessas para por aqui. */
export function PanelPlace({ pc, panel, onDone }: { pc: string; panel: CloudReport['panel']; onDone(): void }) {
  const t = useT(), send = useCloudSend(), machines = useMachines().machines.filter(machine => machine.role !== 'phone' && machine.state !== 'waiting')
  const [where, setWhere] = useState(panel.where[0] ?? (panel.asked ? '' : OUTSIDE)), [needs, setNeeds] = useState(panel.needs), [typed, setTyped] = useState(''), [busy, setBusy] = useState(false)
  // O nome digitado é o da máquina em que o painel roda; fora de todas, o da máquina que abriu a pergunta.
  const subject = where && where !== OUTSIDE ? where : pc, name = machines.find(machine => machine.id === subject)?.name ?? subject, sure = Boolean(where) && typed.trim() === name
  const save = () => attempt(async () => {
    setBusy(true)
    try { await send(machineRoute(subject) + '/cloud', { action: 'relay', here: where !== OUTSIDE, needs: needs.filter(id => id !== where), confirm: typed.trim() }); toast(tr('Guardado.')); onDone() } finally { setBusy(false) }
  })
  return (
    <Sheet title={t('Onde o painel roda')} pc={pc} footer={<><Button onClick={onDone}>{t('Agora não')}</Button><Button type="submit" form={PLACE} variant="primary" busy={busy} disabled={busy || !sure}>{t('Confirmar')}</Button></>}><form id={PLACE} className="grid gap-5 text-sm" onSubmit={event => { event.preventDefault(); if (sure) void save() }}>
      {panel.moved ? <p role="alert" className="rounded-lg bg-warn-soft px-3 py-2">{t('O endereço do painel mudou de lugar. Confirme em que máquina ele roda antes de parar qualquer uma.')}</p> : null}
      <Hint>{t('O painel é esta tela. Se a máquina dele parar, ninguém a liga de volta por aqui, então o OTG nunca a para.')}</Hint>
      <fieldset className="grid gap-2"><legend className="mb-2 font-semibold">{t('Em que máquina o painel roda?')}</legend>
        {[...machines.map(machine => ({ id: machine.id, name: machine.name })), { id: OUTSIDE, name: t('Em nenhuma destas') }].map(item => <label key={item.id} className={cn('flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 has-focus-visible:ring-2 has-focus-visible:ring-accent', where === item.id && 'border-accent bg-accent-soft')}><input type="radio" name="painel" value={item.id} checked={where === item.id} onChange={() => { setWhere(item.id); setTyped('') }} className="size-4 shrink-0 accent-accent" /><span className="min-w-0 [overflow-wrap:anywhere]">{item.name}</span></label>)}</fieldset>
      <fieldset className="grid"><legend className="font-semibold">{t('O painel depende de mais alguma?')}</legend><Hint className="mb-1 text-xs">{t('Por exemplo, a que guarda o banco dele ou recebe o endereço. Estas também não param por aqui.')}</Hint>
        {machines.filter(machine => machine.id !== where).map(machine => <label key={machine.id} className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={needs.includes(machine.id)} onChange={event => setNeeds(list => event.target.checked ? [...list, machine.id] : list.filter(id => id !== machine.id))} className="size-4 shrink-0 accent-accent" /><span className="min-w-0 [overflow-wrap:anywhere]">{machine.name}</span></label>)}</fieldset>
      {where ? <Field label={t('Digite {{name}} para confirmar', { name })}><Input value={typed} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={event => setTyped(event.target.value)} /></Field> : null}
    </form></Sheet>
  )
}
