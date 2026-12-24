import { useEffect, useRef } from 'react'
import { createStore, saved, useStore } from '@/lib/store'
import type { Inventory } from '@/lib/types'
import { chatPath, openHash } from './nav'
import { toast } from './feedback'
import { access } from '@/features/auth/access'
import { pushOn, subscribePush, unsubscribePush } from './push'

export const notifyOn = createStore(saved.get('otg-notify') === 'on' && typeof Notification !== 'undefined' && Notification.permission === 'granted')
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

export function stateChange(previous: string | undefined, next: string): string | null {
  if (previous === next || (previous === undefined && next !== 'aguardando')) return null
  return next === 'aguardando' ? 'Precisa de você' : next === 'pronta' ? 'Terminou' : next === 'erro' ? 'Falhou' : next === 'interrompida' ? 'Interrompida' : null
}

/** A inscrição é refeita a cada login, porque o relay ou o navegador podem tê-la descartado. */
export function usePush() {
  const { passwordLogin, devices } = useStore(access)
  const device = passwordLogin ? devices[0] : undefined
  const on = useStore(notifyOn)
  useEffect(() => { if (on && device) void subscribePush(device).catch(() => {}) }, [on, device])
}

/** Avisa quando uma sessão de qualquer PC termina, falha ou precisa de resposta. */
export function useSessionNotices(inventories: Map<string, Inventory>) {
  const known = useRef(new Map<string, Map<string, string>>())
  useEffect(() => {
    for (const [pc, inventory] of inventories) {
      const previous = known.current.get(pc)
      const waiting = new Set(inventory.pending.map(p => p.session))
      const states = new Map<string, string>()
      for (const row of inventory.sessions) {
        const state = waiting.has(row.id) ? 'aguardando' : row.status
        states.set(row.id, state)
        if (!previous || (row.external && !row.hook)) continue
        const text = stateChange(previous.get(row.id), state)
        if (!text) continue
        const path = chatPath(pc, row.id)
        const open = !document.hidden && location.hash.includes(row.id)
        if (!open) toast(text + ' · ' + row.title, state === 'erro' ? 'error' : state === 'aguardando' ? 'warn' : 'info', { label: 'Abrir', run: () => openHash(path) })
        // O relay já avisa o que precisa de resposta; repetir aqui tocaria duas vezes.
        if (notifyOn.get() && !open && !(state === 'aguardando' && pushOn.get())) void notify('Project OTG · ' + inventory.machine.name, text + ' · ' + row.title, pc + row.id, path)
      }
      known.current.set(pc, states)
    }
  }, [inventories])
}
