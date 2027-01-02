import { closestCorners, DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, useDroppable, useSensor, useSensors, type Announcements, type DragEndEvent, type KeyboardCoordinateGetter } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { CircleAlert, DatabaseZap, Inbox, ListFilter, Plus, SlidersHorizontal, SquareKanban } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { Badge, Empty, Heading, Mono, Select, Skeletons } from '@/components/ui/basics'
import { Button, IconButton, LinkButton } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '@/components/ui/menu'
import { kanbanLive } from '@/features/auth/access'
import { useIssues, waiting } from '@/features/github/api'
import { toast } from '@/features/shell/feedback'
import { ListBoard } from '@/features/shell/ListBoard'
import { useAddressParams } from '@/features/shell/nav'
import { useScrollMemory } from '@/features/shell/scroll'
import { errorText } from '@/lib/api'
import { heard } from '@/lib/heard'
import { tr, useT } from '@/lib/i18n'
import { boardOnce } from '@/lib/sameProject'
import { createStore, useStore } from '@/lib/store'
import type { Card, Column } from '@/lib/types'
import { cn } from '@/lib/utils'
import type { LinkState } from '@/live/link'
import { notConfigured, useBoard, useKanban } from './api'
import { CardDialog } from './CardDialog'
import { CardForm } from './CardForm'
import { CardTile } from './CardTile'
import { attention, boardColumns, canDrop, columnLabel, dropBlocked, filterCards, firstColumn, origins, placeOf, situationGroups, sortCards, type BoardColumn } from './model'
import { ProjectSettings } from './ProjectSettings'
import { BoardStanding } from './Standings'
import { StopAll } from './StopAll'

/** A coluna aberta no celular. Vazia até o quadro chegar: aí abre na que precisa do dono. */
const mobileColumn = createStore<BoardColumn | null>(null)
const idle = createStore<LinkState>('connecting')

/** Esquerda e direita pulam para a coluna vizinha, mesmo vazia; cima e baixo andam entre os cards. */
const keyboardMove: KeyboardCoordinateGetter = (event, args) => {
  const side = event.code === 'ArrowRight' ? 1 : event.code === 'ArrowLeft' ? -1 : 0
  const { collisionRect, droppableContainers, droppableRects } = args.context
  if (!side || !collisionRect) return sortableKeyboardCoordinates(event, args)
  event.preventDefault()
  const center = collisionRect.left + collisionRect.width / 2
  const next = droppableContainers.getEnabled().filter(c => String(c.id).startsWith('col:')).flatMap(c => droppableRects.get(c.id) ?? [])
    .filter(rect => side > 0 ? rect.left > center : rect.right < center).sort((a, b) => side * (a.left - b.left))[0]
  return next && { x: next.left + 8, y: collisionRect.top }
}

/** Quantos cards a coluna tem e, em destaque, quantos esperam o dono. */
function Counts({ cards }: { cards: Card[] }) {
  const t = useT()
  const waiting = cards.filter(attention).length
  return <><Mono className="text-xs">{cards.length}</Mono>{waiting ? <Badge tone="warn" role="img" aria-label={t('{{count}} precisam de você', { count: waiting })}>{waiting}</Badge> : null}</>
}

export default function KanbanPage() {
  const t = useT()
  const { card: openId } = useParams()
  const [params, setParam] = useAddressParams()
  const navigate = useNavigate()
  const location = useLocation()
  const board = useBoard()
  const actions = useKanban()
  const link = useStore(kanbanLive()?.status ?? idle)
  const [dragged, setDragged] = useState<Card | null>(null)
  const chosen = useStore(mobileColumn)
  const lanes = useRef<HTMLDivElement>(null)
  const tabs = useRef<HTMLDivElement>(null)
  const project = params.get('projeto') ?? '', situation = params.get('situacao') ?? '', origin = params.get('origem') ?? ''
  const creating = params.get('novo') !== null
  const settings = params.get('ajustes')
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 260, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: keyboardMove }),
  )
  const all = board.data?.cards, listed = board.data?.projects
  // Um projeto aparece uma vez, com os cards dele em todas as máquinas.
  const once = useMemo(() => boardOnce(listed ?? []), [listed]), picked = once.find(item => item.places.some(at => at.id === project))
  const scope = useMemo(() => picked ? picked.places.map(at => at.id) : project, [picked, project])
  const cards = useMemo(() => sortCards(filterCards(all ?? [], { project: scope, situation, origin })), [all, scope, situation, origin])
  const byColumn = (id: BoardColumn) => cards.filter(c => placeOf(c) === id)
  // Calculada uma vez, na chegada do quadro: depois disso quem escolhe a coluna é o dono.
  const [first, setFirst] = useState<BoardColumn | null>(null)
  if (all && first === null) setFirst(firstColumn(cards))
  const tab = chosen ?? first ?? 'todo'
  const placed = useRef(false)
  useEffect(() => {
    if (first === null || placed.current) return
    placed.current = true
    const row = lanes.current
    if (row && row.scrollWidth > row.clientWidth + 1) row.querySelector('[data-column="' + tab + '"]')?.scrollIntoView({ inline: 'start', block: 'nearest' })
  }, [first, tab])
  useEffect(() => { tabs.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ inline: 'center', block: 'nearest' }) }, [tab, first])

  if (!board.data) {
    if (board.isPending) return <div className="p-6"><Skeletons className="h-24" /></div>
    if (notConfigured(board.error)) return (
      <Empty className="pt-[12vh]" icon={DatabaseZap} title={t('Kanban ainda não configurado')} action={<LinkButton href="#/quadro" icon={SquareKanban}>{t('Abrir o GitHub Projects')}</LinkButton>}>
        {errorText(board.error)} {t('O painel está sem banco de dados para guardar os cards. Configure o Postgres junto dele; as sessões continuam funcionando normalmente.')}
      </Empty>
    )
    return <Empty className="pt-[12vh]" icon={CircleAlert} title={t('Não foi possível abrir o Kanban')} action={<Button variant="primary" onClick={() => void board.refetch()}>{t('Tentar de novo')}</Button>}>{errorText(board.error)}</Empty>
  }
  const { projects, controls } = board.data
  const off = !project && projects.length > 0 && !projects.some(p => p.enabled)
  const filters = (situation ? 1 : 0) + (origin ? 1 : 0)
  const inScope = filterCards(board.data.cards, { project: scope }).length
  const byId = new Map(cards.map(c => [c.id, c]))
  const whereIs = (id: unknown): BoardColumn | undefined => { const key = String(id); if (key.startsWith('col:')) return key.slice(4) as BoardColumn; const card = byId.get(key); return card && placeOf(card) }
  const name = (id: unknown) => { const card = byId.get(String(id)); return card ? tr('Card {{number}}, {{title}}', { number: card.number, title: card.title }) : tr('Card') }
  const announcements: Announcements = {
    onDragStart: ({ active }) => tr('{{card}} selecionado, em {{column}}.', { card: name(active.id), column: columnLabel(whereIs(active.id) ?? 'ideas') }),
    onDragOver: ({ active, over }) => { const card = byId.get(String(active.id)); const to = over && whereIs(over.id); return !card || !to ? undefined : canDrop(card, to) ? tr('Sobre {{column}}.', { column: columnLabel(to) }) : dropBlocked(card, to) },
    onDragEnd: ({ active, over }) => over ? tr('{{card}} solto em {{column}}.', { card: name(active.id), column: columnLabel(whereIs(over.id) ?? 'ideas') }) : tr('Movimento cancelado.'),
    onDragCancel: () => tr('Movimento cancelado.'),
  }
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragged(null)
    const card = byId.get(String(active.id))
    const to = over && whereIs(over.id)
    if (!card || !to || over.id === active.id) return
    if (!canDrop(card, to)) { toast(dropBlocked(card, to), 'warn'); return }
    const list = byColumn(to)
    const target = list.findIndex(c => c.id === over.id)
    const from = list.findIndex(c => c.id === card.id)
    // Descendo na mesma coluna o card entra depois do alvo; nos outros casos, antes dele.
    const before = target < 0 ? undefined : list[from >= 0 && from < target ? target + 1 : target]?.id
    if (from >= 0 && from === list.length - 1 && !before) return
    actions.move(card, to === 'waiting' ? card.column : to, before)
  }
  // Quem abriu o card pelo quadro volta para ele com o Voltar; fechar faz o mesmo, sem empilhar outra tela.
  const open = (card: Card) => void navigate('/kanban/' + card.id + location.search, { state: { board: true } })
  const close = () => { if ((location.state as { board?: boolean } | null)?.board) void navigate(-1); else void navigate('/kanban' + location.search, { replace: true }) }
  const going = cards.filter(card => placeOf(card) === 'coding').length, waiting = cards.filter(attention).length
  const brief = [picked?.name, going ? t('{{count}} rodando', { count: going }) : '', waiting ? t('{{count}} precisam de você', { count: waiting }) : ''].filter(Boolean).join(' · ') || t('Ninguém trabalhando agora')
  const column = (id: BoardColumn, sortable: boolean) => <ColumnList key={id} id={id} cards={byColumn(id)} sortable={sortable} dragged={dragged} onOpen={open} onMove={(card, to, before) => actions.move(card, to, before)} onNew={id === 'ideas' ? () => setParam('novo', '1') : undefined} />
  const jump = 'flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 text-sm font-medium'

  return (
    <div className="flex h-full min-w-0 flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b px-4 py-3 lg:px-6">
        <div className="mr-1 empty:hidden"><Heading title={t('Kanban')} brief={brief} /></div>
        <ListBoard value="quadro" />
        {link !== 'live' && link !== 'unsupported' ? <Badge tone="idle">{t('Reconectando…')}</Badge> : null}
        <Select aria-label={t('Projeto')} className="w-auto min-w-0 max-w-52 max-sm:min-w-40 max-sm:flex-1" value={picked?.places[0]!.id ?? project} onChange={event => setParam('projeto', event.target.value)}><option value="">{t('Todos os projetos')}</option>{once.map(item => <option key={item.key} value={item.places[0]!.id}>{item.name}</option>)}</Select>
        <Menu label={t('Filtros')} align="start" trigger={<Button icon={ListFilter} aria-label={filters ? t('Filtros: {{count}} ligados', { count: filters }) : t('Filtros')}><span className="max-sm:sr-only">{t('Filtros')}</span>{filters ? <Badge tone="busy">{filters}</Badge> : null}</Button>}>
          <MenuLabel>{t('Situação')}</MenuLabel>
          {situationGroups.map(group => <MenuItem key={group.id} checked={situation === group.id} onSelect={() => setParam('situacao', situation === group.id ? null : group.id)}>{t(group.label)}</MenuItem>)}
          <MenuSeparator /><MenuLabel>{t('Origem')}</MenuLabel>
          {origins.map(item => <MenuItem key={item.id} checked={origin === item.id} onSelect={() => setParam('origem', origin === item.id ? null : item.id)}>{t(item.label)}</MenuItem>)}
        </Menu>
        <IssuesPill />
        <Link to="/quadro" className="hit hidden text-sm text-muted hover:text-ink hover:underline 2xl:inline">{t('GitHub Projects')}</Link>
        <div className="ml-auto flex items-center gap-2">
          <IconButton icon={SlidersHorizontal} label={t('Ajustes do projeto')} variant="outline" data-tutorial="kanban.ajustes" onClick={() => setParam('ajustes', project || '1')} />
          <div className="lg:hidden"><StopAll controls={controls} compact /></div>
          <Button variant="primary" icon={Plus} data-tutorial="kanban.novo" className="max-sm:hidden" onClick={() => setParam('novo', '1')}>{t('Novo card')}</Button>
          <IconButton variant="tonal" icon={Plus} data-tutorial="kanban.novo" label={t('Novo card')} className="sm:hidden" onClick={() => setParam('novo', '1')} />
        </div>
      </header>
      {controls.paused ? <p role="status" className="bg-warn-soft px-4 py-1.5 text-center text-sm">{controls.reason ? t('Automação parada: {{reason}}.', { reason: heard(controls.reason) }) : t('Automação parada.')} {t('Nenhum card novo começa até você retomar.')}</p> : null}
      {off && !controls.paused ? <div role="status" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b bg-side px-4 py-1 text-sm text-muted">{t('Nenhum projeto está com a automação ligada: a IA não pega cards.')}<Button size="sm" variant="link" onClick={() => setParam('ajustes', '1')}>{t('Configurar')}</Button></div> : null}
      <BoardStanding board={board.data} project={picked?.places.find(at => at.enabled)?.id ?? (picked ? project : undefined)} />
      {filters ? <div role="status" className="flex flex-wrap items-center justify-center gap-x-3 border-b bg-side px-4 py-1 text-sm text-muted">{t('Mostrando {{shown}} de {{count}} cards.', { shown: cards.length, count: inScope })}<Button size="sm" variant="link" onClick={() => { setParam('situacao', null); setParam('origem', null) }}>{t('Limpar filtros')}</Button></div> : null}
      <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={event => setDragged(byId.get(String(event.active.id)) ?? null)} onDragCancel={() => setDragged(null)} onDragEnd={onDragEnd}
        accessibility={{ announcements, screenReaderInstructions: { draggable: t('Aperte espaço para pegar o card, use as setas para mover e espaço para soltar. Esc cancela. O botão Mover para faz o mesmo sem arrastar.') } }}>
        {/* Tablet: duas ou três colunas por vez; esta faixa leva direto a qualquer uma. As sete só cabem juntas de 1680 px para cima. */}
        <nav aria-label={t('Ir para a coluna')} className="hidden shrink-0 gap-1 overflow-x-auto border-b px-2 sm:flex min-[105rem]:hidden">
          {boardColumns.map(c => <button key={c.id} type="button" className={cn(jump, 'border-transparent text-muted hover:text-ink')} onClick={() => lanes.current?.querySelector('[data-column="' + c.id + '"]')?.scrollIntoView({ inline: 'start', block: 'nearest', behavior: 'smooth' })}>{t(c.label)}<Counts cards={byColumn(c.id)} /></button>)}
        </nav>
        <div ref={lanes} className="hidden min-h-0 flex-1 snap-x scroll-px-3 gap-2 overflow-x-auto px-3 py-3 sm:flex lg:scroll-px-4 lg:px-4 min-[105rem]:overflow-x-hidden">{boardColumns.map(c => column(c.id, true))}</div>
        <div className="flex min-h-0 flex-1 flex-col sm:hidden">
          <div ref={tabs} role="tablist" aria-label={t('Colunas')} data-tutorial="kanban.colunas" className="flex shrink-0 gap-1 overflow-x-auto border-b px-2">
            {boardColumns.map(c => (
              <button key={c.id} type="button" role="tab" aria-selected={tab === c.id} onClick={() => mobileColumn.set(c.id)}
                className={cn(jump, tab === c.id ? 'border-accent text-ink' : 'border-transparent text-muted')}>{t(c.label)}<Counts cards={byColumn(c.id)} /></button>
            ))}
          </div>
          {column(tab, false)}
        </div>
        <DragOverlay dropAnimation={null}>{dragged ? <CardTile card={dragged} overlay onOpen={() => {}} onMove={() => {}} /> : null}</DragOverlay>
      </DndContext>
      {creating ? <Dialog wide title={t('Novo card')} onClose={() => setParam('novo', null)}>
        {projects.length ? <CardForm projects={projects} cards={all} project={project || undefined} submitLabel={t('Criar card')} onCancel={() => setParam('novo', null)} onSubmit={async body => { await actions.create(body); mobileColumn.set(body.column as Column); toast(tr('Card criado.')); setParam('novo', null) }} />
          : <Empty icon={SquareKanban} title={t('Nenhum projeto no Kanban')}>{t('Os projetos das suas máquinas aparecem aqui quando elas se conectam ao painel.')}</Empty>}
      </Dialog> : null}
      {openId ? <CardDialog id={openId} projects={projects} onClose={close} /> : null}
      {settings ? <ProjectSettings projects={projects} initial={projects.some(p => p.id === settings) ? settings : project} onClose={() => setParam('ajustes', null)} /> : null}
    </div>
  )
}

/** As issues do GitHub que ainda não viraram trabalho: antes de Ideias, numa tela própria. */
function IssuesPill() {
  const t = useT(), { data } = useIssues(true), count = waiting(data).length
  return <Link to="/entrada" aria-label={count ? t('Entrada: {{count}} issues esperando decisão', { count }) : t('Entrada')} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line-strong bg-surface px-3 text-sm font-medium hover:bg-surface-2 pointer-coarse:min-h-11 [&_svg]:size-4"><Inbox aria-hidden /><span className="max-sm:sr-only">{t('Entrada')}</span>{count ? <Badge tone="busy">{count}</Badge> : null}</Link>
}

function ColumnList({ id, cards, sortable, dragged, onOpen, onMove, onNew }: { id: BoardColumn; cards: Card[]; sortable: boolean; dragged: Card | null; onOpen(card: Card): void; onMove(card: Card, to: Column, before?: string): void; onNew?(): void }) {
  const t = useT()
  const info = boardColumns.find(c => c.id === id)!
  // A lista do celular fica montada junto, então tem outro id: com o mesmo, ela desligaria a coluna do quadro.
  const { setNodeRef, isOver } = useDroppable({ id: (sortable ? 'col:' : 'lista:') + id, disabled: !sortable })
  const scroll = useScrollMemory<HTMLDivElement>('kanban/' + id + (sortable ? '' : '/m'))
  const refused = dragged ? !canDrop(dragged, id) : false
  return (
    <section ref={setNodeRef} aria-label={t(info.label)} data-column={sortable ? id : undefined}
      className={cn('flex min-h-0 min-w-0 flex-col transition-opacity', sortable ? 'shrink-0 snap-start basis-[calc((100%-0.5rem)/2)] md:basis-[calc((100%-1rem)/3)] xl:basis-[calc((100%-2rem)/5)] min-[105rem]:shrink min-[105rem]:grow min-[105rem]:basis-0' : 'flex-1', refused && 'opacity-45')}>
      {sortable ? <header data-tutorial={'kanban.coluna kanban.coluna.' + id} className="flex min-h-9 items-center gap-2 px-1"><h2 className="truncate text-sm">{t(info.label)}</h2><Counts cards={cards} /></header> : null}
      <div ref={scroll} className={cn('grid min-h-24 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-2 overflow-y-auto overscroll-contain', sortable ? 'rounded-xl bg-side p-1.5' : 'p-3 pb-6', dragged && !refused && 'outline-1 outline-dashed outline-accent/60', isOver && !refused && 'bg-accent-soft')}>
        <SortableContext items={cards.map(c => c.id)} strategy={verticalListSortingStrategy} disabled={!sortable}>
          {cards.map(card => sortable ? <SortableCard key={card.id} card={card} onOpen={() => onOpen(card)} onMove={to => onMove(card, to)} /> : <CardTile key={card.id} card={card} lane={cards} onOpen={() => onOpen(card)} onMove={(to, before) => onMove(card, to, before)} />)}
        </SortableContext>
        {cards.length ? null : <p className="px-3 py-6 text-center text-sm text-muted">{t(info.hint)}</p>}
        {onNew ? <Button variant="ghost" size="sm" icon={Plus} className="justify-start" onClick={onNew}>{t('Novo card')}</Button> : null}
      </div>
    </section>
  )
}
function SortableCard({ card, onOpen, onMove }: { card: Card; onOpen(): void; onMove(to: Column): void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: card.id })
  return (
    <CardTile ref={setNodeRef} card={card} onOpen={onOpen} onMove={onMove} dragging={isDragging} style={{ transform: CSS.Translate.toString(transform), transition }}
      onMouseDown={listeners?.onMouseDown as React.MouseEventHandler | undefined} onTouchStart={listeners?.onTouchStart as React.TouchEventHandler | undefined}
      handle={{ ...attributes, ref: setActivatorNodeRef, onKeyDown: listeners?.onKeyDown as React.KeyboardEventHandler | undefined }} />
  )
}
