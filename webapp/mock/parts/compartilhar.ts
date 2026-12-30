// O link público dos arquivos gerados: privado até alguém ligar, e quem tem o endereço lê só a lista da conversa, sem conta.
import type { ShareLink } from '../../../shared/share.ts'
import { Fail, Reply, world, type Ask, type Part, type Pc } from '../core'
import type { Row } from '../data'
import { capsOn, person } from './contas'
import { conversa } from './conversa'

interface Kept { link: ShareLink; pc: string; session: string }
let links = new Map<string, Kept>()
const GONE = 'Este link não existe ou foi desligado.'
const keyOf = (pc: string, session: string) => pc + ' ' + session

const host = (route: string, pc: Pc, id: string, more: Partial<Ask> = {}) => conversa.host![route]!({ pc, id, second: '', body: {}, url: new URL('http://otg/'), token: '', ...more }) as Row | Promise<Row>
const listOf = async (pc: Pc, session: string): Promise<Row> => host('GET sessions/:id', pc, session, { url: new URL('http://otg/?artifacts=1') })
/** A máquina de ":id", com a conversa à vista de quem pede. */
async function mine({ id, second }: Ask, can: 'sessions.view' | 'sessions.write'): Promise<Pc> {
  const pc = world.pcs.get(id)
  if (!pc || !capsOn(id).length) throw new Fail(404, 'Máquina indisponível.')
  if (!capsOn(id).includes(can)) throw new Fail(403, 'Seu acesso não permite isto. Peça a um administrador.', { capability: can })
  if (!pc.online) throw new Fail(503, 'Máquina sem conexão.', { offline: true, since: null })
  await listOf(pc, second)
  return pc
}
/** O link de um endereço e a lista de agora. */
async function opened(token: string): Promise<{ kept: Kept; pc: Pc; items: Row[] }> {
  const kept = [...links.values()].find(item => item.link.token === token), pc = kept && world.pcs.get(kept.pc)
  if (!kept || !pc) throw new Fail(404, GONE)
  if (!pc.online) throw new Fail(503, 'A máquina que guarda estes arquivos está desligada ou sem conexão. Tente de novo mais tarde.', { offline: true })
  return { kept, pc, items: (await listOf(pc, kept.session)).items as Row[] }
}

export const compartilhar: Part = {
  relay: {
    'GET machines/:id/shares/:session': async ask => { await mine(ask, 'sessions.view'); return { link: links.get(keyOf(ask.id, ask.second))?.link ?? null } },
    'POST machines/:id/shares/:session': async ask => {
      await mine(ask, 'sessions.write')
      const key = keyOf(ask.id, ask.second), known = links.get(key)
      if (known) return { link: known.link }
      const link: ShareLink = { token: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url'), by: person().name, at: Date.now() }
      links.set(key, { link, pc: ask.id, session: ask.second })
      return new Reply(201, { link })
    },
    'DELETE machines/:id/shares/:session': async ask => { await mine(ask, 'sessions.write'); links.delete(keyOf(ask.id, ask.second)); return { link: null } },
    'GET shared/:token': async ({ id }) => { const { kept, items } = await opened(id); return { by: kept.link.by, at: kept.link.at, items } },
    'POST shared/:token/file': async ({ id, body }) => {
      const { kept, pc, items } = await opened(id)
      const item = items.find(item => typeof body.id === 'string' ? item.source === 'upload' && item.id === body.id : typeof body.path === 'string' && item.source === 'file' && item.path === body.path)
      if (!item) throw new Fail(404, 'Este arquivo não faz parte do que foi compartilhado.')
      const got = item.source === 'upload'
        ? await host('GET uploads/:id/content', pc, item.id, { url: new URL('http://otg/?' + (body.thumb === true ? 'size=thumb' : 'part=' + Number(body.part ?? 0))) })
        : await host('POST files', pc, '', { body: { target: { session: kept.session }, action: 'fetch', path: item.path, part: body.part ?? 0 } })
      return { data: got.data, parts: got.parts ?? 1, ...(got.mime ? { mime: got.mime } : {}) }
    },
  },
  reset() { links = new Map() },
}
