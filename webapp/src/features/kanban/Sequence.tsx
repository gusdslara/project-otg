import { ListOrdered, Power, Unlink } from 'lucide-react'
import { useState } from 'react'
import { CardLink } from '@/components/CardLink'
import { SituationChip } from '@/components/Situation'
import { Field, Hint, Select } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { attempt, toast } from '@/features/shell/feedback'
import { tr, useT } from '@/lib/i18n'
import { situationInfo } from '@/lib/situations'
import type { Card, KanbanProject } from '@/lib/types'
import { usePerson } from '@/live/machines'
import { useKanban } from './api'
import { afterChoices, holding, waitLine } from './model'

/** Liga a automação do projeto ali mesmo, para quem cuida dos cards. Os outros só leem que está desligada. */
export function TurnOn({ project, variant }: { project: Pick<KanbanProject, 'id' | 'name'>; variant?: 'link' }) {
  const t = useT(), actions = useKanban(), person = usePerson(), [busy, setBusy] = useState(false)
  if (!person.can('cards.manage')) return null
  const press = () => attempt(async () => {
    setBusy(true)
    try { await actions.project(project.id, { enabled: true }); toast(tr('Automação ligada em {{project}}.', { project: project.name })) } finally { setBusy(false) }
  })
  return <Button size="sm" variant={variant} icon={variant ? undefined : Power} busy={busy} className="shrink-0" onClick={() => void press()}>{t('Ligar automação')}</Button>
}

/** As opções de "Vem depois de": primeiro os cards do mesmo projeto. */
export function AfterSelect({ cards, project, value, known, disabled, onChange }: { cards: Card[]; project: string; value: string; /** O escolhido, quando não está entre os cards à vista. */ known?: { id: string; number: number; title: string | null }; disabled?: boolean; onChange(id: string): void }) {
  const t = useT(), groups = [[t('Neste projeto'), cards.filter(card => card.project.id === project)], [t('Em outros projetos'), cards.filter(card => card.project.id !== project)]] as const
  const name = (card: { number: number; title: string | null }) => '#' + card.number + ' ' + (card.title ?? t('de outro projeto'))
  return (
    <Field label={t('Vem depois de')}>
      <Select value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
        <option value="">{t('Nenhum card')}</option>
        {known && !cards.some(card => card.id === known.id) ? <option value={known.id}>{name(known)}</option> : null}
        {groups.map(([label, items]) => items.length ? <optgroup key={label} label={label}>{items.map(card => <option key={card.id} value={card.id}>{name(card)}</option>)}</optgroup> : null)}
      </Select>
    </Field>
  )
}

/** No card que ainda não começou: por qual card ele espera e por quê, e como pôr depois de outro ou desfazer. */
export function Sequence({ card, cards }: { card: Card; cards: Card[] }) {
  const t = useT(), actions = useKanban(), person = usePerson(), [busy, setBusy] = useState(false)
  const { after } = card, may = person.can('cards.manage')
  // Um relay antigo não manda o campo, e ignoraria o pedido calado.
  if (after === undefined || card.origin === 'session' || !['ideas', 'todo'].includes(card.column) || (!after && !may)) return null
  const put = (id: string) => attempt(async () => {
    setBusy(true)
    try { await actions.update(card, { after: id || null }); toast(id ? tr('O card entrou na sequência.') : tr('O card saiu da sequência.')) } finally { setBusy(false) }
  })
  return (
    <section aria-label={t('Sequência')} className="grid gap-3 rounded-xl border p-3.5">
      <h3 className="flex items-center gap-2"><ListOrdered className="size-4 text-muted" aria-hidden />{t('Sequência')}</h3>
      {after ? <div className="grid gap-1.5">
        <p className="text-sm">{holding(card) ? waitLine(after) : t('O card #{{number}} já foi concluído e não segura este.', { number: after.number })}</p>
        <div className="flex min-w-0 flex-wrap items-center gap-2">{after.title === null ? null : <CardLink card={{ id: after.id, number: after.number, title: after.title }} className="-ml-2" />}<SituationChip value={after.situation} info={situationInfo(after.situation)} short /></div>
      </div> : <Hint>{t('Posto depois de outro, este card só começa quando aquele for concluído.')}</Hint>}
      {may ? <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 basis-52"><AfterSelect cards={afterChoices(cards, card)} project={card.project.id} value={after?.id ?? ''} known={after ?? undefined} disabled={busy} onChange={id => void put(id)} /></div>
        {after ? <Button icon={Unlink} disabled={busy} onClick={() => void put('')}>{t('Tirar da sequência')}</Button> : null}
      </div> : null}
    </section>
  )
}
