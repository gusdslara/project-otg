import { Activity, BellRing, CircleAlert, History, PlugZap } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { Badge, Empty, Hint, PageHead, Section, Skeletons } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { useBoard } from '@/features/kanban/api'
import { chatPath } from '@/features/shell/nav'
import { Page, PcFilter } from '@/features/shell/Shell'
import { SessionRow } from '@/features/sessions/SessionRow'
import { StartComposer } from '@/features/sessions/StartComposer'
import { agentNames, busy } from '@/lib/agents'
import { dayKey, useNow } from '@/lib/time'
import { plural } from '@/lib/utils'
import { useFleet } from '@/live/hooks'
import { PendingCard } from './PendingCard'

export function InboxPage() {
  const fleet = useFleet()
  const board = useBoard()
  const navigate = useNavigate()
  const now = useNow(60)
  const waiting = new Set(fleet.pending.map(p => p.pc + '/' + p.session))
  const key = (row: { pc: string; id: string }) => row.pc + '/' + row.id
  const running = fleet.sessions.filter(row => busy(row) && !waiting.has(key(row)))
  const answered = fleet.sessions.filter(row => !busy(row) && !row.archived && row.status !== 'aguardando' && !waiting.has(key(row)) && (row.finished ?? row.answered))
    .sort((a, b) => Number(b.finished ?? b.answered) - Number(a.finished ?? a.answered))
  const today = answered.filter(row => dayKey(Number(row.finished ?? row.answered)) === dayKey(now)).length
  const cards = board.data?.cards.filter(card => card.flag === 'needs_you') ?? []
  const attention = fleet.pending.length + cards.length
  const names = new Map(fleet.projects.map(p => [p.pc + '/' + p.id, p.name]))
  const several = fleet.devices.length > 1
  const allOffline = !fleet.loading && fleet.offline.size === fleet.devices.length && !fleet.sessions.length

  const needs = attention ? (
    <Section title="Precisa de você" icon={BellRing} count={attention}>
      <div className="grid items-start gap-3 xl:grid-cols-2">
        {fleet.pending.map(item => <PendingCard key={item.pc + item.id} item={item} pc={item.pc} caption={item.row
          ? { title: item.row.title, where: [names.get(item.pc + '/' + item.row.project) ?? item.row.project, agentNames[item.row.agent], several ? item.row.pcName : ''].filter(Boolean).join(' · ') }
          : { title: 'Abrir conversa', where: item.pc }} />)}
        {cards.map(card => (
          <Link key={card.id} to={'/kanban/' + card.id} className="grid content-start gap-1 rounded-xl border border-warn/45 bg-warn-soft p-3.5 transition-colors hover:border-warn">
            <span className="flex items-center gap-2 font-medium"><CircleAlert className="size-4 shrink-0 text-warn" aria-hidden /><span className="min-w-0 flex-1 truncate">#{card.number} {card.title}</span><Badge>{card.project.name}</Badge></span>
            <span className="text-sm text-muted">{card.flagReason || 'O card espera uma resposta sua.'}</span>
          </Link>
        ))}
      </div>
    </Section>
  ) : null

  return (
    <Page>
      <PageHead title="Entrada" subtitle={attention ? plural(attention, 'pedido espera', 'pedidos esperam') + ' a sua resposta' : running.length ? plural(running.length, 'agente trabalhando', 'agentes trabalhando') + ', nada depende de você' : 'Nada depende de você agora'}>
        <div className="lg:hidden"><PcFilter fleet={fleet} /></div>
      </PageHead>
      {allOffline ? (
        <Empty icon={PlugZap} title="Nenhum PC conectado" action={<LinkButton variant="primary" href={'#/pcs/' + encodeURIComponent(fleet.devices[0]?.id ?? '')}>Conectar um PC</LinkButton>}>
          O OTG tenta de novo a cada 5 s e abre tudo sozinho quando um PC voltar.
        </Empty>
      ) : <>
        {needs}
        <section aria-label="Iniciar nova conversa" className="rounded-2xl border bg-surface p-3.5 sm:p-4"><StartComposer onStarted={(pc, id) => void navigate(chatPath(pc, id))} /></section>
        <div className="grid gap-7 xl:grid-cols-2 xl:gap-10">
          <Section title="Em andamento" icon={Activity} count={running.length || undefined}>
            {fleet.loading && !fleet.sessions.length ? <Skeletons count={2} className="h-14" /> : running.length ? <div>{running.map(row => <SessionRow key={key(row)} row={row} waiting={false} showPc={several} />)}</div> : <Hint>Nenhum agente trabalhando agora.</Hint>}
          </Section>
          <Section title="Últimas respostas" icon={History} count={today ? today + ' hoje' : undefined} action={<Button variant="link" size="sm" onClick={() => void navigate('/sessoes')}>Ver todas</Button>}>
            {fleet.loading && !fleet.sessions.length ? <Skeletons count={3} className="h-14" /> : answered.length ? <div>{answered.slice(0, 8).map(row => <SessionRow key={key(row)} row={row} waiting={false} showPc={several} />)}</div> : <Hint>As conversas concluídas pelo OTG aparecem aqui com a hora da resposta.</Hint>}
          </Section>
        </div>
      </>}
    </Page>
  )
}
