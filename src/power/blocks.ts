import { PROTOCOL, type Text } from '../../shared/contract.ts'
import type { PowerBlock, PowerView } from '../../shared/power.ts'
import type { Busy } from '../../shared/work.ts'
import type { RelayContext } from '../relay-modules.ts'
import { LOCKED_HERE } from '../routes.ts'
import { fqdnOf } from '../names/book.ts'
import { DAY, say } from './rule.ts'

/** The work of a machine is only worth for this long after it told it. */
export const FRESH_WORK_MS = 60_000
const EXPIRES_MS = 7 * DAY

/** site: what the reason names, for whoever does not reach it to read it without the name. */
export type Block = { block: PowerBlock; why: Text; fix: Text; site?: { machine: string; item: Busy } }
export const HIDDEN_SITE = say('O IP dela pode mudar ao ligar, e um site dela não está no caderno de nomes do OTG.')

/** How a machine is heard. By the clock of this process: a reading that arrived late is not fresh because another clock says so. */
export function hearing({ told }: Pick<RelayContext, 'told'>, id: string): 'fresh' | 'old' | 'silent' {
  const seen = told(id)
  if (seen?.state !== 'online') return 'silent'
  if (seen.protocol < PROTOCOL) return 'old'
  return seen.work && Date.now() - (seen.workAt ?? 0) <= FRESH_WORK_MS ? 'fresh' : 'silent'
}

/** What a machine of several OTGs has against stopping by itself, whatever runs in it. The first one found is the one that is told. */
export async function blockOf(context: RelayContext, machine: string, group: string[], view: PowerView | undefined, on: boolean): Promise<Block | undefined> {
  const { services, profile } = context, cloud = services.cloud, link = cloud?.link(machine), infos = group.map(id => profile(id)?.info)
  if (group.some(id => context.machines.get(id)?.role === 'phone' || profile(id)?.info?.role === 'phone')) return { block: 'phone', why: say('Um celular não para nem liga por aqui.'), fix: say('Não há o que liberar: esta regra é para máquinas de um provedor de nuvem.') }
  if (!cloud || !link || !view) return { block: 'provider', why: say('Sem o provedor conectado, o OTG não conseguiria ligá-la de volta.'), fix: say('Conecte a conta e vincule esta máquina em Provedor.') }
  const fixed = cloud.fixed(machine)
  if (fixed || link.relayHere) return { block: 'panel', why: fixed ?? say('O painel depende desta máquina.'), fix: say('Diga em Provedor onde o painel está. A máquina dele, e as de que ele precisa, nunca param por aqui.') }
  if (infos.some(info => info?.features?.ops?.reason === LOCKED_HERE)) return { block: 'locked', why: say('A trava remote.ops está fechada no host.json desta máquina.'), fix: say('Abra remote.ops no host.json dela e reinicie o OTG.') }
  if (on) {
    const heard = group.map(id => hearing(context, id))
    if (heard.includes('old')) return { block: 'old', why: say('O OTG desta máquina é antigo e não diz o que está rodando.'), fix: say('Atualize o OTG dela.') }
    // It has just come back, and still looks at what runs in it: it is connected, so to say that it does not answer would be false.
    if (group.every((id, at) => heard[at] !== 'silent' || context.told(id)?.state === 'online') && heard.includes('silent')) return { block: 'silent', why: say('Ainda não se sabe o que roda nela. Até lá, ela não para.'), fix: say('Espere um instante. Ela volta a contar quando disser.') }
    if (heard.includes('silent')) return { block: 'silent', why: say('A máquina não responde. Sem saber o que roda nela, ela não para.'), fix: say('Confira o OTG dela. Ela volta a contar quando responder.') }
  }
  // The address, the key and what the provider says: the same answer that the button gives.
  if (on && (!view.flow || view.flow.step === 'refused') && !view.can.stop.ready) return { block: 'key', why: say(view.can.stop.reason ?? 'O provedor não deixa parar esta máquina.'), fix: say('Corrija em Provedor.') }
  if (link.expiresAt !== null && link.expiresAt - Date.now() < EXPIRES_MS) return { block: 'expiring', why: say('A chave desta conta vence em menos de 7 dias. Vencida, a máquina não voltaria.'), fix: say('Troque a chave em Provedor.') }
  if (link.startedAt === null) return { block: 'unproved', why: say('O OTG ainda não ligou esta máquina com a chave de agora, e não há prova de que ela volta.'), fix: say('Pare e ligue esta máquina por aqui uma vez.') }
  if (view.ip !== 'keeps') {
    const books = (await Promise.all(group.map(id => services.names?.records(id) ?? []))).flat().map(({ name, zone }) => fqdnOf(name, zone))
    const kept = (site: string) => books.some(name => name === site || (name.startsWith('*.') && site.endsWith(name.slice(1)) && !site.slice(0, -name.length + 1).includes('.')))
    const addressOf = ({ what }: Busy) => String(what.params?.address ?? what.text).split(/[/:]/)[0]!
    const site = group.flatMap(machine => (context.told(machine)?.work?.busy ?? []).map(item => ({ machine, item }))).find(({ item }) => item.kind === 'site' && !kept(addressOf(item)))
    if (site) return { block: 'address', site, why: say('O IP dela pode mudar ao ligar, e {{name}} não está no caderno de nomes do OTG.', { name: addressOf(site.item) }), fix: say('Fixe o IP no provedor, ou passe este nome para o caderno.') }
  }
  return undefined
}
