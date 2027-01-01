import { ArrowRight, CircleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { BOARD_COLUMNS, COLUMN_NAMES, uncovered, type BoardColumn, type BoardView, type ColumnMode, type ColumnsPlan, type Mapping } from '../../../../shared/github'
import { Hint, Select, Skeletons, Toggle } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { columnLabel } from '@/features/kanban/model'
import { toast } from '@/features/shell/feedback'
import { ApiError, errorText } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { useBusy, useGithub } from './api'

const names = (): Record<BoardColumn, string> => Object.fromEntries(BOARD_COLUMNS.map(column => [column, columnLabel(column)])) as Record<BoardColumn, string>
const listed = (columns: readonly BoardColumn[]) => columns.map(columnLabel).join(', ')

/** Qual coluna de lá é qual daqui. A sugestão vem pelo nome, e só vale depois de a pessoa confirmar. */
export function ColumnsDialog({ view, onClose }: { view: BoardView; onClose(): void }) {
  const t = useT(), { send } = useGithub(), { busy, run } = useBusy()
  const options = view.field?.options ?? [], { settings } = view, at = { owner: view.owner, number: view.number }
  const [mapping, setMapping] = useState<Mapping>(() => Object.fromEntries(options.map(({ id }) => [id, settings.mapping[id] !== undefined ? settings.mapping[id] : view.suggestion[id] ?? null])))
  const [sync, setSync] = useState(settings.sync), [starts, setStarts] = useState(settings.starts), [mode, setMode] = useState<ColumnMode | null>(null)
  // O quadro pode mudar lá com a janela aberta: coluna nova entra sem par, e a que saiu não vai no pedido.
  const now: Mapping = Object.fromEntries(options.map(({ id }) => [id, mapping[id] ?? null])), gaps = uncovered(now, options)
  const save = () => run('save', async () => { await send({ route: 'PATCH github/board', body: { ...at, mapping: now, starts: sync && starts, sync } }); toast(sync ? t('Colunas ligadas. O que mudar daqui em diante vale dos dois lados.') : t('Colunas guardadas, sem sincronia.')); onClose() })
  if (mode) return <ChangeThere view={view} mode={mode} mapping={now} onClose={() => setMode(null)} onDone={next => { setMapping(next); setMode(null) }} />
  return (
    <Dialog wide title={t('Colunas do quadro')} description={view.title + ' · ' + view.owner} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancelar')}</Button><Button variant="primary" busy={busy === 'save'} onClick={save}>{settings.confirmed ? t('Salvar') : t('Confirmar colunas')}</Button></>}>
      <div className="grid gap-5">
        <Hint>{t('Diga o que cada coluna do GitHub é no Kanban. Nada muda de lugar agora: só o que for movido depois de confirmar.')}</Hint>
        <ul className="grid gap-2" aria-label={t('Correspondência das colunas')}>{options.map(option => (
          <li key={option.id} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 sm:gap-3">
            <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{option.name}</span><ArrowRight className="size-4 text-muted" aria-hidden />
            <Select aria-label={t('{{name}} no Kanban', { name: option.name })} value={now[option.id] ?? ''} onChange={event => setMapping(current => ({ ...current, [option.id]: (event.target.value || null) as BoardColumn | null }))}><option value="">{t('Não acompanhar')}</option>{BOARD_COLUMNS.map(column => <option key={column} value={column}>{columnLabel(column)}</option>)}</Select>
          </li>
        ))}</ul>
        {gaps.length ? <p className="flex gap-2 text-sm text-muted"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /><span>{t('Sem coluna no GitHub: {{columns}}. Um card que chega nelas não move o item de lá.', { columns: listed(gaps) })}</span></p> : null}
        <section className="grid justify-items-start gap-2" aria-label={t('Mudar as colunas do GitHub')}>
          <h3>{t('Mudar as colunas do GitHub')}</h3>
          <Hint>{t('Opcional. Antes de qualquer mudança você vê a lista do que vai acontecer lá.')}</Hint>
          <div className="flex flex-wrap gap-2">{gaps.length ? <Button size="sm" onClick={() => setMode('missing')}>{t('Criar as que faltam')}</Button> : null}<Button size="sm" onClick={() => setMode('match')}>{t('Deixar igual ao Kanban')}</Button></div>
        </section>
        <div className="grid gap-2 border-t pt-4">
          <Toggle label={t('Manter os dois lados iguais')} hint={t('Mover aqui move lá, e mover lá move aqui. Se os dois mudarem juntos, vale o daqui.')} checked={sync} onChange={setSync} />
          <Toggle label={t('Começar o que for movido para A fazer no GitHub')} hint={t('Desligado, o card fica parado até você liberar. Ligado, quem mexe no quadro do GitHub pode pôr a IA para trabalhar.')} checked={sync && starts} disabled={!sync} onChange={setStarts} />
        </div>
      </div>
    </Dialog>
  )
}

/** A prévia do que muda lá. O servidor só faz o que está nela: se o quadro mudou nesse meio-tempo, mostra outra. */
function ChangeThere({ view, mode, mapping, onClose, onDone }: { view: BoardView; mode: ColumnMode; mapping: Mapping; onClose(): void; onDone(mapping: Mapping): void }) {
  const t = useT(), { send } = useGithub(), { busy, run } = useBusy()
  const [remove, setRemove] = useState(false), [plan, setPlan] = useState<ColumnsPlan>(), [failed, setFailed] = useState<unknown>(), [turn, setTurn] = useState(0)
  const body = { owner: view.owner, number: view.number, mode, mapping, remove, names: names() }, key = JSON.stringify([body, turn])
  useEffect(() => {
    let live = true
    send<ColumnsPlan & Record<string, unknown>>({ route: 'POST github/columns/plan', body }).then(found => { if (live) { setPlan(found); setFailed(undefined) } }, (error: unknown) => { if (live) setFailed(error) })
    return () => { live = false }
  // O pedido é o que está em key; send muda a cada desenho.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const nothing = plan && !plan.create.length && !plan.rename.length && !plan.remove.length, spare = plan ? plan.remove.length + plan.extra.filter(item => mapping[item.id]).length : 0
  const go = () => run('go', async () => {
    try { const after = await send<{ settings: BoardView['settings'] }>({ route: 'POST github/columns/run', body: { ...body, plan: plan!.id } }); toast(t('Colunas mudadas no GitHub.')); onDone(after.settings.mapping) } catch (error) {
      if (error instanceof ApiError && error.body.changed) { setPlan(undefined); setTurn(value => value + 1) }
      throw error
    }
  })
  return (
    <Dialog title={mode === 'missing' ? t('Criar colunas no GitHub') : t('Deixar o GitHub igual ao Kanban')} description={view.title + ' · ' + view.owner} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Voltar')}</Button><Button variant={plan?.remove.length ? 'solidDanger' : 'primary'} disabled={!plan || nothing} busy={busy === 'go'} onClick={go}>{t('Mudar no GitHub')}</Button></>}>
      {failed ? <p role="alert" className="text-sm text-danger">{errorText(failed)}</p> : !plan ? <Skeletons count={2} className="h-10" /> : (
        <div className="grid gap-4 text-sm">
          {nothing ? <p>{t('Não há nada para mudar: o quadro já tem o que o Kanban usa.')}</p> : <Hint>{t('Isto muda o quadro para todo mundo que o usa no GitHub.')}</Hint>}
          {plan.create.length ? <Change title={t('Criar')} items={plan.create.map(item => item.name)} /> : null}
          {plan.rename.length ? <Change title={t('Mudar o nome')} items={plan.rename.map(item => t('{{from}} passa a {{to}}', { from: item.from, to: item.to }))} /> : null}
          {plan.remove.length ? <Change title={t('Apagar')} danger items={plan.remove.map(item => item.items ? t('{{name}}, com {{count}} itens que vão antes para {{to}}', { name: item.name, count: item.items, to: target(plan, view, item.to) }) : item.name)} /> : null}
          {plan.extra.length ? <Change title={t('Ficam como estão')} items={plan.extra.map(item => item.name)} /> : null}
          {mode === 'match' && spare ? <Toggle label={t('Apagar as colunas repetidas')} hint={t('São as que têm o mesmo sentido de outra. Os itens delas mudam de coluna antes.')} checked={remove} onChange={setRemove} /> : null}
        </div>
      )}
    </Dialog>
  )
}
const target = (plan: ColumnsPlan, view: BoardView, id: string) => plan.rename.find(item => item.id === id)?.to ?? view.field?.options.find(option => option.id === id)?.name ?? COLUMN_NAMES.ideas
const Change = ({ title, items, danger }: { title: string; items: string[]; danger?: boolean }) => <section aria-label={title} className="grid gap-1"><h3 className={danger ? 'text-danger' : undefined}>{title}</h3><ul className="grid list-disc gap-0.5 pl-5">{items.map(item => <li key={item} className="[overflow-wrap:anywhere]">{item}</li>)}</ul></section>
