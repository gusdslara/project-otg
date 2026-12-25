import { useEffect, useRef } from 'react'
import { cardPath } from '@/components/CardLink'
import { pendingBySession } from '@/features/sessions/view'
import { cardSituation, sessionSituation, situationInfo } from '@/lib/situations'
import { createStore, saved, useStore } from '@/lib/store'
import type { Card, Inventory, Session, Situation } from '@/lib/types'
import { chatPath, openHash } from './nav'
import { toast } from './feedback'
import { access } from '@/features/auth/access'
import { pushOn, subscribePush, unsubscribePush } from './push'

/** Avisos do sistema só existem no navegador; dentro do app Android quem avisa é o próprio app. */
export const notifySupported = () => typeof Notification !== 'undefined'
export const notifyOn = createStore(saved.get('otg-notify') === 'on' && notifySupported() && Notification.permission === 'granted')
export async function toggleNotify() {
  const { passwordLogin, devices } = access.get()
  if (notifyOn.get()) { saved.remove('otg-notify'); notifyOn.set(false); await unsubscribePush(passwordLogin ? devices[0] : undefined); return }
  if (await Notification.requestPermission() !== 'granted') throw new Error('As notificações estão bloqueadas neste navegador.')
  saved.set('otg-notify', 'on'); notifyOn.set(true)
  if (passwordLogin && devices[0] && !await subscribePush(devices[0])) toast('Os avisos chegam enquanto o console estiver aberto.')
}
async function notify(title: string, body: string, tag: string, path: string) {
  // No Android só o service worker pode mostrar notificações.
  const worker = await navigator.serviceWorker?.getRegistration().catch(() => undefined)
  if (worker) { await worker.showNotification(title, { body, tag, icon: '/icon-192.png', data: { hash: '#' + path } }); return }
  try { new Notification(title, { body, tag }).onclick = () => { window.focus(); openHash(path) } } catch { /* navegador sem suporte */ }
}

const ASKS = new Set<Situation>(['question', 'permission'])
const stoppedAlone = (situation: Situation, stoppedBy: Session['stoppedBy'] | Card['stoppedBy']) => situation === 'interrupted' && stoppedBy !== 'user'

/**
 * A mudança de estado de uma conversa merece aviso? Mesma regra do relay (sessionNotice em src/relay.ts), para o aviso
 * na tela e a notificação do celular nunca discordarem: precisa do dono, terminou, falhou ou parou sozinha. Uma conversa
 * com card só avisa enquanto tem pedido aberto; o resto quem conta é o card (cardNews), para não avisar duas vezes.
 */
export function sessionNews(previous: Situation | undefined, situation: Situation, session: Pick<Session, 'stoppedBy' | 'cardRef' | 'card'>): boolean {
  if (previous === situation) return false
  const asks = ASKS.has(situation)
  // Uma conversa vista pela primeira vez só é novidade quando já chega esperando resposta.
  if (previous === undefined && !asks) return false
  const worth = situationInfo(situation).needsYou || situation === 'done' || situation === 'error' || stoppedAlone(situation, session.stoppedBy)
  return worth && (asks || !(session.cardRef ?? session.card))
}
/** Idem para um card: espera o dono (aprovar, revisar, publicar, limite), terminou, foi entregue, falhou ou parou sozinho. */
export function cardNews(previous: Situation | undefined, situation: Situation, card: Pick<Card, 'stoppedBy'>): boolean {
  if (previous === situation || ASKS.has(situation)) return false
  const info = situationInfo(situation)
  if (previous === undefined) return info.needsYou
  return info.needsYou || situation === 'done' || situation === 'delivered' || situation === 'error' || stoppedAlone(situation, card.stoppedBy)
}

/** O que o dono já está vendo não vira aviso: a conversa aberta, o card aberto ou a conversa daquele card. */
export const onScreen = (hash: string, ...ids: (string | null | undefined)[]) => ids.some(id => Boolean(id) && hash.includes(id!))

/** Na tela aberta, um aviso discreto; com ela escondida, a notificação do sistema (o relay manda a dele quando há push). Nunca os dois. */
function announce(situation: Situation, name: string, origin: string, path: string, tag: string, watching: boolean) {
  const info = situationInfo(situation), text = info.label + ' · ' + name
  if (!document.hidden) { if (!watching) toast(text, situation === 'error' ? 'error' : info.needsYou ? 'warn' : 'info', { label: 'Abrir', run: () => openHash(path) }) }
  else if (notifyOn.get() && !pushOn.get()) void notify('Project OTG · ' + origin, text, tag, path)
}

/** A inscrição é refeita a cada login, porque o relay ou o navegador podem tê-la descartado. */
export function usePush() {
  const { passwordLogin, devices } = useStore(access)
  const device = passwordLogin ? devices[0] : undefined
  const on = useStore(notifyOn)
  useEffect(() => { if (on && device) void subscribePush(device).catch(() => {}) }, [on, device])
  // Antes de mostrar o aviso de um push, o service worker pergunta se esta tela, à vista, já avisa daquilo (announce):
  // conversa e card, sim; o resto (PC fora do ar, projeto pausado) só o aviso do sistema conta.
  useEffect(() => {
    const worker = navigator.serviceWorker as ServiceWorkerContainer | undefined
    if (!worker) return
    const answer = (event: MessageEvent<{ type?: string; tag?: string }>) => {
      if (event.data?.type === 'notice') event.ports[0]?.postMessage(!document.hidden && /^(session|card):/.test(event.data.tag ?? ''))
    }
    worker.addEventListener('message', answer)
    return () => worker.removeEventListener('message', answer)
  }, [])
}

/** Avisa quando uma conversa de qualquer PC muda para um estado que interessa ao dono. */
export function useSessionNotices(inventories: Map<string, Inventory>) {
  const known = useRef(new Map<string, Map<string, Situation>>())
  useEffect(() => {
    for (const [pc, inventory] of inventories) {
      const previous = known.current.get(pc)
      const asked = pendingBySession(inventory.pending.map(item => ({ ...item, pc })))
      const states = new Map<string, Situation>()
      for (const row of inventory.sessions) {
        const situation = sessionSituation(row, asked.get(pc + '/' + row.id))
        states.set(row.id, situation)
        // Sem lista anterior é a primeira leitura deste PC: nada ali é novidade. Conversa do terminal só avisa se o OTG a acompanha.
        if (!previous || (row.external && !row.hook) || !sessionNews(previous.get(row.id), situation, row)) continue
        announce(situation, row.title, inventory.machine.name, chatPath(pc, row.id), pc + row.id, onScreen(location.hash, row.id))
      }
      known.current.set(pc, states)
    }
  }, [inventories])
}

/** Avisa quando um card passa a esperar o dono, termina ou falha. */
export function useCardNotices(cards: Card[] | undefined) {
  const known = useRef<Map<string, Situation> | null>(null)
  useEffect(() => {
    if (!cards) return
    const previous = known.current
    const states = new Map<string, Situation>()
    for (const card of cards) {
      const situation = cardSituation(card)
      states.set(card.id, situation)
      if (!previous || !cardNews(previous.get(card.id), situation, card)) continue
      announce(situation, '#' + card.number + ' ' + card.title, card.project.name, cardPath(card.id), 'card:' + card.id, onScreen(location.hash, card.id, card.session?.id, card.reviewSession?.id))
    }
    known.current = states
  }, [cards])
}
