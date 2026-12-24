// Página só de teste (bun run e2e:base): monta os componentes da base com os dados do simulador, para o Playwright
// medir cor, contraste, alvos de toque, imagens e ditado num navegador de verdade. Não entra no dist.
import '../index.css'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { StrictMode, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router'
import { CardLink, SessionLink } from '@/components/CardLink'
import { MicButton } from '@/components/MicButton'
import { ProgressBar, ProgressRing } from '@/components/Progress'
import { SituationChip, SituationIcon } from '@/components/Situation'
import { TestsChip } from '@/components/TestsChip'
import { Gallery } from '@/components/Thumb'
import { Badge, Dot, Textarea } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { pcCapability } from '@/lib/agents'
import { request, rootRequest } from '@/lib/api'
import { evidenceImage, uploadImage } from '@/lib/images'
import { cardSituation, sessionSituation, situationInfo, SITUATIONS } from '@/lib/situations'
import type { Board, CardEvent, Device, Inventory, SessionDetail, Situation } from '@/lib/types'

async function load() {
  const login = await fetch('/v1/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'otg-demo-1234' }) })
  const { token } = await login.json() as { token: string }
  const device: Device = { id: 'casa', name: 'Desktop de casa', prefix: '/pc/casa', token }
  const [inventory, board, chat] = await Promise.all([request<Inventory>(device, 'inventory'), rootRequest<Board>(device, 'kanban/board'), request<SessionDetail>(device, 'sessions/s-direta?full=1')])
  const { events } = await rootRequest<{ events: CardEvent[] }>(device, 'kanban/cards/' + board.cards.find(card => card.number === 10)!.id)
  return { device, inventory, board, chat, events }
}

function Page() {
  const { data } = useQuery({ queryKey: ['gallery'], queryFn: load, staleTime: Infinity })
  const field = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState('')
  if (!data) return <p role="status" className="p-4">Carregando…</p>
  const { device, inventory, board, chat, events } = data
  return (
    <main className="grid h-full content-start gap-6 overflow-y-auto p-4">
      <section aria-label="Estados" className="grid gap-2">
        <h2>Estados</h2>
        <ul className="flex flex-wrap gap-2">{(Object.keys(SITUATIONS) as Situation[]).map(id => <li key={id} className="flex items-center gap-2 rounded-lg border bg-surface p-2"><SituationIcon value={id} /><SituationChip value={id} /><SituationChip value={id} short solid /></li>)}</ul>
        <div className="flex flex-wrap items-center gap-2 bg-surface-2 p-2">{(Object.keys(SITUATIONS) as Situation[]).map(id => <SituationChip key={id} value={id} />)}</div>
        <p className="flex flex-wrap items-center gap-3">{(['warn', 'busy', 'done', 'live', 'error', 'idle'] as const).map(tone => <span key={tone} className="inline-flex items-center gap-1.5"><Dot tone={tone} /><Badge tone={tone}>{tone}</Badge></span>)}</p>
        <p className="rounded-xl bg-warn-soft p-3"><Button variant="tonal" size="sm">Responder</Button></p>
        <p className="py-3 text-sm">O card voltou para a fila. <a className="hit underline" href="#/kanban">Ver o quadro</a></p>
      </section>
      <section aria-label="Conversas" className="grid gap-2">
        <h2>Conversas</h2>
        <ul className="grid gap-1">{inventory.sessions.slice(0, 9).map(session => (
          <li key={session.id} className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border bg-surface p-2">
            <ProgressRing progress={session.progress} label={'Progresso de ' + session.title} tone={situationInfo(sessionSituation(session)).tone} waiting={sessionSituation(session) === 'working'} />
            <span className="min-w-0 flex-1 truncate">{session.title}</span>
            <SituationChip value={sessionSituation(session)} short detail={session.situationText} /><TestsChip tests={session.tests} /><CardLink card={session.cardRef} compact />
          </li>
        ))}</ul>
      </section>
      <section aria-label="Cards" className="grid gap-2">
        <h2>Cards</h2>
        <ul className="grid gap-1">{board.cards.map(card => (
          <li key={card.id} className="grid min-w-0 gap-1.5 rounded-lg border bg-surface p-2">
            <span className="flex min-w-0 flex-wrap items-center gap-2"><span className="min-w-0 flex-1 truncate">#{card.number} {card.title}</span><SituationChip value={cardSituation(card)} detail={card.situationText} />{card.session ? <SessionLink pc={card.session.host} session={card.session.id} /> : null}</span>
            <ProgressBar progress={card.progress} label={'Progresso do card ' + card.number} tone={situationInfo(cardSituation(card)).tone} waiting={cardSituation(card) === 'working'} />
            <TestsChip tests={card.tests} details={card.flag === 'failed'} />
          </li>
        ))}</ul>
      </section>
      <section aria-label="Imagens" className="grid gap-2">
        <h2>Imagens</h2>
        <Gallery label="Anexos da conversa" images={chat.messages.flatMap(message => message.attachments ?? []).map(item => uploadImage(device, item))} />
        <Gallery label="Prints do card" images={events.flatMap(event => event.images ?? []).map(image => evidenceImage(device, image))} />
      </section>
      <section aria-label="Voz" className="grid gap-2">
        <h2>Voz</h2>
        <Textarea ref={field} aria-label="Mensagem" rows={3} value={text} onChange={event => setText(event.target.value)} />
        <MicButton field={field} value={text} onChange={setText} device={device} transcription={pcCapability(inventory, 'transcription')} />
      </section>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><QueryClientProvider client={new QueryClient()}><HashRouter><Page /></HashRouter></QueryClientProvider></StrictMode>)
