import { Activity, AudioLines, BellRing, CircleCheck, History, OctagonAlert, PlugZap, Plus, SquareKanban, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { cardPath } from '@/components/CardLink'
import { ProgressBar } from '@/components/Progress'
import { SituationChip, SituationIcon } from '@/components/Situation'
import { TestsChip } from '@/components/TestsChip'
import { Hint, PageHead, Section, Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { openCommand } from '@/features/shell/CommandDialog'
import { useMedia } from '@/features/shell/media'
import { chatPath } from '@/features/shell/nav'
import { Page, PcFilter } from '@/features/shell/Shell'
import { SessionRow } from '@/features/sessions/SessionRow'
import { StartComposer } from '@/features/sessions/StartComposer'
import { stamp } from '@/features/sessions/view'
import { agentNames } from '@/lib/agents'
import { percentOf, situationInfo, SITUATIONS, type ToneName } from '@/lib/situations'
import type { Card } from '@/lib/types'
import { cn, plural } from '@/lib/utils'
import { useStore } from '@/lib/store'
import { pcFilter, useFleet } from '@/live/hooks'
import type { Inbox, InboxItem } from './model'
import { PendingCard } from './PendingCard'
import { useInbox } from './useInbox'

type Group = 'needs' | 'working' | 'stuck' | 'finished'
const GROUPS: { id: Group; label: string; icon: LucideIcon; tone: ToneName }[] = [
  { id: 'needs', label: 'Precisa de você', icon: BellRing, tone: SITUATIONS.permission.tone },
  { id: 'working', label: 'Trabalhando', icon: Activity, tone: SITUATIONS.working.tone },
  { id: 'stuck', label: 'Parou sem terminar', icon: OctagonAlert, tone: SITUATIONS.error.tone },
  { id: 'finished', label: 'Terminou hoje', icon: CircleCheck, tone: SITUATIONS.done.tone },
]
const anchor = (id: Group) => 'entrada-' + id
function show(id: Group) {
  const section = document.getElementById(anchor(id))
  section?.scrollIntoView({ block: 'start', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  section?.focus({ preventScroll: true })
}

/** Os quatro números que respondem "como estão as coisas?"; cada um leva à lista dele. */
function Counters({ inbox }: { inbox: Inbox }) {
  const count: Record<Group, number> = { needs: inbox.needs.length, working: inbox.working.length, stuck: inbox.stuck.length, finished: inbox.finishedToday }
  return (
    <nav aria-label="Resumo">
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">{GROUPS.map(({ id, label, icon: Icon, tone }) => (
        <li key={id}>
          <button type="button" data-tone={tone} disabled={!inbox[id].length} aria-label={label + ': ' + count[id]} onClick={() => show(id)}
            className={cn('flex h-full min-h-14 w-full items-center gap-2.5 rounded-xl border bg-surface px-3 py-2 text-left transition-colors enabled:hover:border-line-strong disabled:text-muted', id === 'needs' && count[id] && 'border-tone bg-tone-soft')}>
            <Icon aria-hidden className={cn('size-5 shrink-0', count[id] ? 'text-tone' : 'text-muted')} />
            <span className="shrink-0 font-mono text-xl font-semibold tabular-nums leading-none">{count[id]}</span>
            <span className="min-w-0 text-[0.8rem] font-medium leading-tight">{label}</span>
          </button>
        </li>
      ))}</ul>
    </nav>
  )
}

/** Um card ou uma conversa que pede atenção: o estado, o motivo por extenso e onde fica. */
function Tile({ to, item, title, text, where, card, urgent }: { to: string; item: InboxItem; title: string; text?: string | null; where: string; card?: Card; urgent?: boolean }) {
  return (
    <Link to={to} data-situation={item.situation} className={cn('grid content-start gap-1.5 rounded-xl border bg-surface p-3.5 transition-colors hover:border-line-strong', urgent && 'border-warn/45 bg-warn-soft hover:border-warn')}>
      <span className="flex min-w-0 items-center gap-2"><span className="min-w-0 flex-1 truncate font-medium">{title}</span><SituationChip value={item.situation} short solid={urgent} /></span>
      {text ? <span className="line-clamp-3 text-sm">{text}</span> : null}
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted"><span className="min-w-0 truncate">{where}</span><TestsChip tests={card?.tests} /></span>
    </Link>
  )
}

/** Card sem conversa à vista, nas listas do que trabalha e do que terminou. */
function CardRow({ card, item }: { card: Card; item: InboxItem }) {
  const info = situationInfo(item.situation)
  const working = item.situation === 'working'
  const percent = percentOf(card.progress)
  return (
    <Link to={cardPath(card.id)} data-situation={item.situation} className="flex min-h-14 items-center gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-surface-2 sm:px-3">
      <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-surface-2 text-muted"><SquareKanban className="size-4" aria-hidden /></span>
      <span className="grid min-w-0 flex-1">
        <span className="truncate font-medium">#{card.number} {card.title}</span>
        <span className="flex items-center gap-1.5 text-xs text-muted">
          <SituationIcon value={item.situation} decorative className="size-3.5" />
          <span className="min-w-0 truncate">{[info.label, card.situationText !== info.label ? card.situationText : '', card.project.name].filter(Boolean).join(' · ')}</span>
          <span className="shrink-0">{stamp(item.at)}</span>
        </span>
        {(working && card.progress) || card.tests ? (
          <span className="mt-1 flex min-w-0 items-center gap-2">
            {working && card.progress ? <><ProgressBar bare progress={card.progress} label={'Progresso do card ' + card.number} tone={info.tone} className="max-w-40" />{percent === null ? null : <span className="shrink-0 font-mono text-xs tabular-nums text-muted">{percent}%</span>}</> : null}
            <TestsChip tests={card.tests} />
          </span>
        ) : null}
      </span>
    </Link>
  )
}

export function InboxPage() {
  const fleet = useFleet()
  const inbox = useInbox(fleet)
  // Com o filtro em um PC, o que espera o dono nos outros não aparece nas listas: a tela avisa e oferece ver tudo.
  const filtered = useStore(pcFilter)
  const elsewhere = useInbox(useFleet(true)).needs.length - inbox.needs.length
  const navigate = useNavigate()
  const roomy = useMedia('(min-width: 640px)')
  const [composing, setComposing] = useState(false)
  const names = new Map(fleet.projects.map(p => [p.pc + '/' + p.id, p.name]))
  const several = fleet.devices.length > 1
  const loading = fleet.loading && !fleet.sessions.length
  const noPc = !fleet.loading && fleet.devices.every(device => fleet.offline.has(device.id))
  const where = (row: { pc: string; project: string; agent: string; pcName: string }) => [names.get(row.pc + '/' + row.project) ?? row.project, agentNames[row.agent], several ? row.pcName : ''].filter(Boolean).join(' · ')

  const tile = (item: InboxItem, urgent: boolean) => {
    if (item.kind === 'pending') {
      const { pending, card } = item
      return <PendingCard key={item.key} item={pending} pc={pending.pc} card={card} caption={pending.row ? { title: pending.row.title, where: where(pending.row) } : { title: 'Abrir conversa', where: pending.pc }} />
    }
    if (item.kind === 'card') return <Tile key={item.key} to={cardPath(item.card.id)} item={item} urgent={urgent} card={item.card} title={'#' + item.card.number + ' ' + item.card.title} text={item.card.situationText || item.card.flagReason} where={item.card.project.name} />
    return <Tile key={item.key} to={chatPath(item.row.pc, item.row.id)} item={item} urgent={urgent} card={item.card} title={item.row.title} text={item.view.text} where={[where(item.row), item.card ? '#' + item.card.number : '', item.at ? stamp(item.at) : ''].filter(Boolean).join(' · ')} />
  }
  const row = (item: InboxItem) => item.kind === 'session' ? <SessionRow key={item.key} row={item.row} showPc={several} /> : item.kind === 'card' ? <CardRow key={item.key} card={item.card} item={item} /> : null
  const group = (id: Group) => ({ id: anchor(id), tabIndex: -1, className: 'scroll-mt-4 rounded-lg outline-none' })
  const needs = inbox.needs.length

  return (
    <Page>
      <PageHead title="Entrada" subtitle={needs ? plural(needs, 'item espera', 'itens esperam') + ' por você' : inbox.working.length ? plural(inbox.working.length, 'IA trabalhando', 'IAs trabalhando') + ', nada depende de você' : loading ? 'Carregando…' : 'Nada depende de você agora'}>
        <div className="lg:hidden"><PcFilter fleet={fleet} /></div>
        {noPc ? null : <Button size="sm" icon={AudioLines} onClick={() => openCommand()}>Comando</Button>}
      </PageHead>
      <Counters inbox={inbox} />
      {filtered && elsewhere > 0 ? (
        <p role="status" data-tone={SITUATIONS.permission.tone} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-tone/60 bg-tone-soft p-3.5 text-sm">
          <BellRing className="size-4 shrink-0 text-tone" aria-hidden />
          <span className="min-w-0 flex-1 basis-60"><strong className="font-medium">{plural(elsewhere, 'item espera', 'itens esperam')} por você em outro PC.</strong> O filtro mostra só {fleet.inventories.get(filtered)?.machine.name ?? filtered}.</span>
          <Button size="sm" onClick={() => pcFilter.set('')}>Ver todos os PCs</Button>
        </p>
      ) : null}
      {noPc ? (
        <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border bg-surface p-3.5 text-sm">
          <PlugZap className="size-4 shrink-0 text-muted" aria-hidden /><strong className="font-medium">Nenhum PC conectado</strong>
          <span className="min-w-0 flex-1 basis-60 text-muted">Não dá para conversar nem começar nada agora. O OTG tenta de novo a cada 5 s e volta sozinho quando um PC ligar.</span>
          <Link className="hit font-medium text-accent underline" to={'/pcs/' + encodeURIComponent(fleet.devices[0]?.id ?? '')}>Ver como conectar</Link>
        </p>
      ) : null}
      {needs ? <div {...group('needs')}><Section title="Precisa de você" icon={BellRing} count={needs}><div className="grid items-start gap-3 xl:grid-cols-2">{inbox.needs.map(item => tile(item, true))}</div></Section></div> : null}
      {inbox.stuck.length ? <div {...group('stuck')}><Section title="Parou sem terminar" icon={OctagonAlert} count={inbox.stuck.length}><div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">{inbox.stuck.map(item => tile(item, false))}</div></Section></div> : null}
      {noPc ? null : roomy || composing
        ? <section aria-label="Iniciar nova conversa" className="rounded-2xl border bg-surface p-3.5 sm:p-4"><StartComposer onStarted={(pc, id) => void navigate(chatPath(pc, id))} /></section>
        : <Button icon={Plus} className="min-h-12 justify-start rounded-2xl bg-surface font-normal text-muted" onClick={() => setComposing(true)}>Pedir algo a uma IA</Button>}
      <div className="grid gap-7 xl:grid-cols-2 xl:gap-10">
        <div {...group('working')}>
          <Section title="Trabalhando" icon={Activity} count={inbox.working.length || undefined}>
            {loading ? <Skeletons count={2} className="h-14" /> : inbox.working.length ? <div>{inbox.working.map(row)}</div> : <Hint>Nenhuma IA trabalhando agora.</Hint>}
          </Section>
        </div>
        <div {...group('finished')}>
          <Section title="Últimas respostas" icon={History} count={inbox.finishedToday ? inbox.finishedToday + ' hoje' : undefined} action={<Button variant="link" size="sm" onClick={() => void navigate('/sessoes')}>Ver todas</Button>}>
            {loading ? <Skeletons count={3} className="h-14" /> : inbox.finished.length ? <div>{inbox.finished.slice(0, 8).map(row)}</div> : <Hint>O que as IAs concluírem aparece aqui, com a hora.</Hint>}
          </Section>
        </div>
      </div>
    </Page>
  )
}
