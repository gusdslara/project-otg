import { closestCorners, DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, useDroppable, useSensor, useSensors, type Announcements, type DragEndEvent, type KeyboardCoordinateGetter } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { CircleAlert, DatabaseZap, Plus, SlidersHorizontal, SquareKanban } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { Badge, Empty, Mono, Select, Skeletons } from '@/components/ui/basics'
import { Button, IconButton, LinkButton } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { kanbanLive } from '@/features/auth/access'
import { toast } from '@/features/shell/feedback'
import { useScrollMemory } from '@/features/shell/scroll'
import { createStore, useStore } from '@/lib/store'
import type { Card, Column } from '@/lib/types'
import { cn } from '@/lib/utils'
import type { LinkState } from '@/live/link'
import { notConfigured, useBoard, useKanban } from './api'
import { CardDialog } from './CardDialog'
import { CardForm } from './CardForm'
import { CardTile } from './CardTile'
import { canMove, columnLabel, columns, moveBlocked, sortCards } from './model'
import { ProjectSettings } from './ProjectSettings'
import { StopAll } from './StopAll'

const mobileColumn = createStore<Column>('todo')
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

export default function KanbanPage() {
  const { card: openId } = useParams()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const board = useBoard()
  const actions = useKanban()
  const link = useStore(kanbanLive()?.status ?? idle)
  const [settings, setSettings] = useState(false)
  const [dragged, setDragged] = useState<Card | null>(null)
  const tab = useStore(mobileColumn)
  const project = params.get('projeto') ?? ''
  const creating = params.get('novo') !== null
  const setParam = (key: string, value: string | null) => setParams(current => { const next = new URLSearchParams(current); if (value === null || value === '') next.delete(key); else next.set(key, value); return next }, { replace: true })
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 260, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: keyboardMove }),
  )
  const cards = useMemo(() => sortCards((board.data?.cards ?? []).filter(c => !project || c.project.id === project)), [board.data?.cards, project])
  const byColumn = (id: Column) => cards.filter(c => c.column === id)
  const suffix = project ? '?projeto=' + encodeURIComponent(project) : ''

  if (!board.data) {
    if (board.isPending) return <div className="p-6"><Skeletons className="h-24" /></div>
    if (notConfigured(board.error)) return (
      <Empty className="pt-[12vh]" icon={DatabaseZap} title="Kanban ainda não configurado" action={<LinkButton href="#/quadro" icon={SquareKanban}>Abrir o quadro do GitHub</LinkButton>}>
        O relay está sem banco de dados para guardar os cards{board.error?.message ? ': ' + board.error.message.replace(/\.$/, '') : ''}. Configure o Postgres junto ao relay; as sessões continuam funcionando normalmente.
      </Empty>
    )
    return <Empty className="pt-[12vh]" icon={CircleAlert} title="Não foi possível abrir o Kanban" action={<Button variant="primary" onClick={() => void board.refetch()}>Tentar de novo</Button>}>{board.error?.message}</Empty>
  }
  const { projects, controls } = board.data
  const scope = project ? projects.filter(p => p.id === project) : projects
  const off = scope.some(p => p.enabled) ? [] : scope
  const byId = new Map(cards.map(c => [c.id, c]))
  const whereIs = (id: unknown): Column | undefined => { const key = String(id); return key.startsWith('col:') ? key.slice(4) as Column : byId.get(key)?.column }
  const name = (id: unknown) => { const card = byId.get(String(id)); return card ? 'Card ' + card.number + ', ' + card.title : 'Card' }
  const announcements: Announcements = {
    onDragStart: ({ active }) => name(active.id) + ' selecionado, em ' + columnLabel(whereIs(active.id) ?? 'ideas') + '.',
    onDragOver: ({ active, over }) => { const card = byId.get(String(active.id)); const to = over && whereIs(over.id); return !card || !to ? undefined : canMove(card, to) ? 'Sobre ' + columnLabel(to) + '.' : moveBlocked(card, to) },
    onDragEnd: ({ active, over }) => over ? name(active.id) + ' solto em ' + columnLabel(whereIs(over.id) ?? 'ideas') + '.' : 'Movimento cancelado.',
    onDragCancel: () => 'Movimento cancelado.',
  }
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragged(null)
    const card = byId.get(String(active.id))
    const to = over && whereIs(over.id)
    if (!card || !to || over.id === active.id) return
    if (!canMove(card, to)) { toast(moveBlocked(card, to), 'warn'); return }
    const list = byColumn(to)
    const target = list.findIndex(c => c.id === over.id)
    const from = list.findIndex(c => c.id === card.id)
    // Descendo na mesma coluna o card entra depois do alvo; nos outros casos, antes dele.
    const before = target < 0 ? undefined : list[from >= 0 && from < target ? target + 1 : target]?.id
    if (to === card.column && from === list.length - 1 && !before) return
    actions.move(card, to, before)
  }
  const open = (card: Card) => void navigate('/kanban/' + card.id + suffix)
  const column = (id: Column, sortable: boolean) => <ColumnList key={id} id={id} cards={byColumn(id)} sortable={sortable} dragged={dragged} onOpen={open} onMove={(card, to) => actions.move(card, to)} onNew={id === 'ideas' ? () => setParam('novo', '1') : undefined} />

  return (
    <div className="flex h-full min-w-0 flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b px-4 py-3 lg:px-6">
        <h1 className="mr-1">Kanban</h1>
        {link !== 'live' && link !== 'unsupported' ? <Badge tone="idle">Reconectando…</Badge> : null}
        <Select aria-label="Projeto" className="w-auto min-w-0 max-w-52 max-sm:flex-1" value={project} onChange={event => setParam('projeto', event.target.value)}><option value="">Todos os projetos</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
        <Link to="/quadro" className="hidden text-sm text-muted hover:text-ink hover:underline xl:inline">Quadro GitHub</Link>
        <div className="ml-auto flex items-center gap-2">
          <IconButton icon={SlidersHorizontal} label="Automação por projeto" variant="outline" onClick={() => setSettings(true)} />
          <div className="lg:hidden"><StopAll controls={controls} compact /></div>
          <Button variant="primary" icon={Plus} className="max-sm:hidden" onClick={() => setParam('novo', '1')}>Novo card</Button>
          <IconButton variant="primary" icon={Plus} label="Novo card" className="sm:hidden" onClick={() => setParam('novo', '1')} />
        </div>
      </header>
      {controls.paused ? <p role="status" className="bg-warn-soft px-4 py-1.5 text-center text-sm">Automação parada{controls.reason ? ': ' + controls.reason : ''}. Nenhum card novo começa até você retomar.</p> : null}
      {off.length && !controls.paused ? <div role="status" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b bg-side px-4 py-1 text-sm text-muted">{project ? 'A automação deste projeto está desligada: a IA não pega cards dele.' : 'Nenhum projeto está com a automação ligada: a IA não pega cards.'}<Button size="sm" variant="link" onClick={() => setSettings(true)}>Configurar</Button></div> : null}
      <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={event => setDragged(byId.get(String(event.active.id)) ?? null)} onDragCancel={() => setDragged(null)} onDragEnd={onDragEnd}
        accessibility={{ announcements, screenReaderInstructions: { draggable: 'Aperte espaço para pegar o card, use as setas para mover e espaço para soltar. Esc cancela. O botão Mover para faz o mesmo sem arrastar.' } }}>
        <div className="hidden min-h-0 flex-1 gap-3 overflow-x-auto px-4 py-4 lg:flex lg:px-6">{columns.map(c => column(c.id, true))}</div>
        <div className="flex min-h-0 flex-1 flex-col lg:hidden">
          <div role="tablist" aria-label="Colunas" className="flex shrink-0 gap-1 overflow-x-auto border-b px-2">
            {columns.map(c => { const list = byColumn(c.id); return (
              <button key={c.id} type="button" role="tab" aria-selected={tab === c.id} onClick={event => { mobileColumn.set(c.id); event.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest' }) }}
                className={cn('flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 text-sm font-medium', tab === c.id ? 'border-accent text-ink' : 'border-transparent text-muted')}>{c.label}<Mono className="text-xs">{list.length}</Mono>{list.some(x => x.flag === 'needs_you') ? <span className="size-1.5 rounded-full bg-warn" role="img" aria-label="Precisa de você" /> : null}</button>) })}
          </div>
          {column(tab, false)}
        </div>
        <DragOverlay dropAnimation={null}>{dragged ? <CardTile card={dragged} overlay onOpen={() => {}} onMove={() => {}} /> : null}</DragOverlay>
      </DndContext>
      {creating ? <Dialog wide title="Novo card" onClose={() => setParam('novo', null)}>
        {projects.length ? <CardForm projects={projects} project={project || undefined} submitLabel="Criar card" onCancel={() => setParam('novo', null)} onSubmit={async body => { await actions.create(body); mobileColumn.set(body.column as Column); toast('Card criado.'); setParam('novo', null) }} />
          : <Empty icon={SquareKanban} title="Nenhum projeto no Kanban">Os projetos cadastrados nos seus PCs aparecem aqui quando eles conectam ao relay.</Empty>}
      </Dialog> : null}
      {openId ? <CardDialog id={openId} projects={projects} onClose={() => void navigate('/kanban' + suffix)} /> : null}
      {settings ? <ProjectSettings projects={projects} initial={project} onClose={() => setSettings(false)} /> : null}
    </div>
  )
}

function ColumnList({ id, cards, sortable, dragged, onOpen, onMove, onNew }: { id: Column; cards: Card[]; sortable: boolean; dragged: Card | null; onOpen(card: Card): void; onMove(card: Card, to: Column): void; onNew?(): void }) {
  const info = columns.find(c => c.id === id)!
  // A lista do celular fica montada junto, então tem outro id: com o mesmo, ela desligaria a coluna do quadro.
  const { setNodeRef, isOver } = useDroppable({ id: (sortable ? 'col:' : 'lista:') + id, disabled: !sortable })
  const scroll = useScrollMemory<HTMLDivElement>('kanban/' + id + (sortable ? '' : '/m'))
  const refused = dragged ? !canMove(dragged, id) : false
  return (
    <section ref={setNodeRef} aria-label={info.label} className={cn('flex min-h-0 min-w-0 flex-col transition-opacity', sortable ? 'w-72 shrink-0 grow basis-0 min-w-64' : 'flex-1', refused && 'opacity-45')}>
      {sortable ? <header className="flex min-h-9 items-center gap-2 px-1"><h2 className="text-sm">{info.label}</h2><Mono className="text-xs">{cards.length}</Mono></header> : null}
      <div ref={scroll} className={cn('grid min-h-24 flex-1 content-start gap-2 overflow-y-auto overscroll-contain', sortable ? 'rounded-xl bg-side p-2' : 'p-3 pb-6', dragged && !refused && 'outline-1 outline-dashed outline-accent/60', isOver && !refused && 'bg-accent-soft')}>
        <SortableContext items={cards.map(c => c.id)} strategy={verticalListSortingStrategy} disabled={!sortable}>
          {cards.map(card => sortable ? <SortableCard key={card.id} card={card} onOpen={() => onOpen(card)} onMove={to => onMove(card, to)} /> : <CardTile key={card.id} card={card} onOpen={() => onOpen(card)} onMove={to => onMove(card, to)} />)}
        </SortableContext>
        {cards.length ? null : <p className="px-3 py-6 text-center text-sm text-muted">{info.hint}</p>}
        {onNew ? <Button variant="ghost" size="sm" icon={Plus} className="justify-start" onClick={onNew}>Novo card</Button> : null}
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
