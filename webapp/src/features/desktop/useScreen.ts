import type RFB from '@novnc/novnc'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errorText, request, ApiError } from '@/lib/api'
import type { ChannelTicket } from '@/lib/contract'
import { tr } from '@/lib/i18n'
import type { Device } from '@/lib/types'
import { CLOSED } from './codes'

export type Phase =
  | { name: 'idle' }
  | { name: 'opening' }
  | { name: 'live'; rfb: RFB }
  /** shot: a última imagem, que fica escurecida atrás do aviso. */
  | { name: 'ended'; code: number; reason: string; shot?: string }
  /** viewer: quem entrou antes; só abre assumindo. */
  | { name: 'failed'; text: string; viewer?: Person }
export interface Person { id: string; name: string }
export interface OpenOptions { take?: boolean; clipboard?: boolean }

/** Um pixel vazio não é imagem: sem nada desenhado não há o que mostrar atrás do aviso. */
function photo(rfb: RFB): string | undefined {
  try { const shot = rfb.toDataURL('image/jpeg', 0.6); return shot.length > 2000 ? shot : undefined } catch { return undefined }
}

/** Prova de que quem usa o bilhete é quem entrou no painel, sem mandar a credencial: o relay faz a mesma conta (src/channel/codes.ts). */
export async function proofOf(ticket: string, token: string): Promise<string> {
  const text = new TextEncoder(), key = await crypto.subtle.importKey('raw', text.encode(token), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, text.encode(ticket))))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

/**
 * A ligação com a tela: pede o bilhete, abre o canal e entrega o noVNC, que só é baixado aqui. O bilhete vai no subprotocolo e vale
 * um uso; nada é guardado. Reconectar é pedir outro.
 */
export function useScreen(device: Device | undefined) {
  const [phase, setPhase] = useState<Phase>({ name: 'idle' })
  const [copied, setCopied] = useState('')
  const holder = useRef<HTMLDivElement>(null)
  const used = useRef(0)
  const run = useRef(0)
  const asked = useRef<OpenOptions>({})
  const current = useRef<{ rfb?: RFB; ws: WebSocket } | null>(null)

  const drop = useCallback(() => {
    run.current++
    const old = current.current
    current.current = null
    if (old?.rfb) try { old.rfb.disconnect() } catch { /* Já tinha fechado. */ }
    old?.ws.close()
  }, [])
  useEffect(() => drop, [drop])

  const open = useCallback(async (options: OpenOptions = {}) => {
    if (!device) return
    drop()
    const mine = run.current
    asked.current = options
    setPhase({ name: 'opening' })
    setCopied('')
    try {
      const library = import('@novnc/novnc')
      const { ticket } = await request<ChannelTicket>(device, 'desktop', { action: 'open', ...options }, { password: tr('A área de trabalho dá controle total desta máquina.') })
      const [{ default: Rfb }, proof] = await Promise.all([library, proofOf(ticket, device.token)])
      if (run.current !== mine || !holder.current) return
      const ws = new WebSocket(location.origin.replace(/^http/, 'ws') + '/v1/channel', ['otg.v3', 'ticket.' + ticket, 'proof.' + proof])
      const live: { rfb?: RFB; ws: WebSocket } = { ws }
      current.current = live
      const over = (code: number, reason: string) => {
        if (current.current !== live) return
        current.current = null
        setPhase({ name: 'ended', code, reason, shot: live.rfb && photo(live.rfb) })
      }
      // Antes do noVNC: ele tira a imagem da página assim que o canal fecha, e não conta o motivo.
      ws.addEventListener('close', event => over(event.code, event.reason))
      const rfb = live.rfb = new Rfb(holder.current, ws, { shared: true })
      rfb.background = 'transparent'
      rfb.addEventListener('connect', () => { if (current.current !== live) return; used.current = Date.now(); setPhase({ name: 'live', rfb }) })
      rfb.addEventListener('disconnect', () => over(CLOSED.lost, ''))
      rfb.addEventListener('clipboard', event => {
        const { text } = (event as CustomEvent<{ text: string }>).detail
        setCopied(text)
        // O navegador pode recusar sem um clique: o menu ainda oferece copiar.
        void navigator.clipboard?.writeText(text).catch(() => {})
      })
    } catch (error) {
      if (run.current !== mine) return
      setPhase(error instanceof ApiError && error.body.cancelled ? { name: 'idle' } : { name: 'failed', text: errorText(error), viewer: error instanceof ApiError ? error.body.viewer as Person | undefined : undefined })
    }
  }, [device, drop])

  /** Repete o que esta pessoa pediu e confirmou, e não o que a tela mostra, que pode ser de outra. */
  const again = useCallback(() => open(asked.current), [open])
  const leave = useCallback(() => { drop(); setPhase({ name: 'idle' }) }, [drop])
  /** Um toque, tecla ou movimento; rest diz quanto falta para completar o tempo sem uso. */
  const touch = useCallback(() => { used.current = Date.now() }, [])
  const rest = useCallback((limit: number) => limit - (Date.now() - used.current), [])
  return { phase, open, again, leave, holder, copied, touch, rest }
}
