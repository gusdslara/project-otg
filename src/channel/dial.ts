import type { WebSocket } from 'ws'
import { CHANNEL_PATHS, type ChannelUse } from '../../shared/contract.ts'
import { HttpError, publicUrl, type Data } from '../common.ts'
import { PROTOCOL_NAME, TICKET } from './codes.ts'
import { MESSAGE } from './pump.ts'

/** The relay this machine is connected to, and its credential there. Without one there is no channel. */
export function relayOf({ relay }: Data): { url: string; token: string } | undefined {
  return relay && typeof relay.url === 'string' && typeof relay.token === 'string' ? { url: publicUrl(relay.url), token: relay.token } : undefined
}

/** The machine calls the relay with its own credential and the ticket that came with the request. It has to be there before the request is answered. */
export async function dialRelay(use: ChannelUse, { url, token }: { url: string; token: string }, ticket: string, limitMs: number): Promise<WebSocket> {
  const { WebSocket } = await import('ws').catch(() => { throw new HttpError(409, 'Falta uma peça do OTG nesta máquina (ws). Instale de novo.') })
  return new Promise((done, fail) => {
    const ws = new WebSocket(url.replace(/^http/, 'ws') + CHANNEL_PATHS[use], [PROTOCOL_NAME, TICKET + ticket], { headers: { Authorization: 'Bearer ' + token }, perMessageDeflate: false, maxPayload: MESSAGE, handshakeTimeout: limitMs })
    ws.once('open', () => done(ws))
    // Nothing of the request goes to the message or to the log.
    ws.on('error', () => fail(new HttpError(502, 'A máquina não conseguiu abrir o canal até o painel.')))
  })
}
