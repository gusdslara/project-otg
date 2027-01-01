import { ExternalLink, MessagesSquare, RefreshCw, SquarePlus } from 'lucide-react'
import { Badge, Facts, Hint, Skeletons } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { Problem } from '@/components/Problem'
import { Markdown } from '@/features/chat/Markdown'
import { newSession } from '@/features/sessions/NewSession'
import { choicesOf, bestPlace } from '@/features/sessions/places'
import { toast } from '@/features/shell/feedback'
import { Sheet } from '@/features/shell/Sheet'
import type { SheetProps } from '@/features/shell/sheets'
import { heard } from '@/lib/heard'
import { useT } from '@/lib/i18n'
import { ago } from '@/lib/time'
import { safeUrl } from '@/lib/utils'
import { useFleet } from '@/live/hooks'
import { useMachines } from '@/live/machines'
import { useBoardView, useBusy, useGithub, useHubItem } from './api'
import { bringItems } from './BoardPage'
import { CardChip, SourceLink, troubleOf } from './parts'

/** lado=github:<dono>/<número>/<item>: um item do quadro, com o texto inteiro e o card dele. */
export default function BoardSheet({ item: ref }: SheetProps) {
  const t = useT(), { send } = useGithub(), { busy, run } = useBusy(), fleet = useFleet(true), { machines } = useMachines()
  const [owner = '', number = '', id = ''] = ref.split('/'), at = { owner, number: Number(number) }
  const view = useBoardView(at), item = view.data?.items.find(found => found.id === id), whole = useHubItem(at, item?.contentId)
  if (!item) return <Sheet title={t('Item do GitHub')}>{view.data ? <Hint>{t('Este item não está mais no quadro.')}</Hint> : view.error ? <Problem error={view.error} retry={view.refetch} /> : <Skeletons />}</Sheet>
  const url = safeUrl(item.url), { canManage, field } = view.data!, body = whole.data?.body.trim()
  const talk = () => { const choice = choicesOf(fleet.projects).find(project => project.repo?.toLowerCase() === item.repo?.toLowerCase()), place = choice && bestPlace(choice, machines); newSession({ pc: place?.pc, project: place?.id, text: (item.title + ' ' + (item.url ?? '')).trim() }) }
  return (
    <Sheet title={item.title} origin={<SourceLink source={{ ...item, board: view.data! }} full className="justify-self-start font-mono text-xs text-muted" />}
      footer={<><Button icon={MessagesSquare} onClick={talk}>{t('Iniciar sessão')}</Button>{!item.card && canManage ? <Button variant="primary" icon={SquarePlus} busy={busy === 'bring'} onClick={() => run('bring', async () => { if (await bringItems(send, at, view.data!, [item])) toast(t('Entrou no Kanban, parado até você liberar.')) })}>{t('Trazer para o Kanban')}</Button> : null}</>}>
      {item.card ? <section aria-label={t('Card no Kanban')} className="grid justify-items-start gap-2 rounded-xl border p-3"><CardChip card={item.card} />
        {item.card.note ? <p className="text-sm text-muted">{heard(item.card.note)}</p> : null}
        {item.card.changed ? <><p className="text-sm">{item.card.fresh ? t('O texto mudou no GitHub depois que o card foi criado.') : t('O texto mudou no GitHub, mas a IA já começou este card com o de antes.')}</p>{item.card.fresh && canManage ? <Button size="sm" icon={RefreshCw} busy={busy === 'refresh'} onClick={() => run('refresh', async () => { await send({ route: 'POST github/items', body: { ...at, action: 'refresh', item: item.id } }); toast(t('Texto do card atualizado.')) })}>{t('Atualizar o texto do card')}</Button> : null}</> : null}</section> : null}
      <Facts items={[[t('Coluna no GitHub'), field?.options.find(option => option.id === item.option)?.name ?? t('Sem status')], [t('Autor'), item.author], [t('Com quem está'), item.assignees.join(', ')], [t('Etiquetas'), item.labels.length ? <span className="flex flex-wrap gap-1">{item.labels.map(label => <Badge key={label}>{label}</Badge>)}</span> : ''], [t('Atualizado'), item.updatedAt ? ago(item.updatedAt) : '']]} />
      <section aria-label={t('Descrição')} className="grid gap-2"><h3>{t('Descrição')}</h3>{whole.data ? body ? <Markdown text={body} /> : <Hint>{t('Sem descrição.')}</Hint> : whole.error ? <p className="text-sm text-muted">{item.excerpt} <span className="block text-danger">{troubleOf(whole.error).text}</span></p> : <Skeletons count={2} className="h-10" />}</section>
      {url ? <LinkButton href={url} target="_blank" rel="noopener noreferrer" variant="ghost" icon={ExternalLink} className="justify-self-start">{t('Abrir no GitHub')}</LinkButton> : null}
    </Sheet>
  )
}
