import { activityLabel } from '@/lib/agents'
import { sessionSituation, situationInfo, type SituationInfo } from '@/lib/situations'
import { clock, dayKey, dayName } from '@/lib/time'
import type { Activity, Pending, Session, Situation } from '@/lib/types'

export interface SessionView {
  situation: Situation; info: SituationInfo
  /** Frase curta: o que a IA faz agora ou por que parou. */
  text: string
  /** Trabalhando desde quando. */
  since?: number
  /** Quando parou ou terminou. */
  at?: number
}
const LIVE = new Set<Situation>(['working', 'question', 'permission'])
/** O que uma situação vira quando o PC dela está desligado: o que estava em andamento fica "PC desligado"; o resto não muda. */
export const whileAway = (situation: Situation): Situation => LIVE.has(situation) ? 'offline' : situation
const AWAY = 'O PC está desligado. Continua quando ele ligar.'

/**
 * O estado de uma conversa pronto para a tela, pela tabela única (lib/situations).
 * Com o PC desligado, o que estava em andamento aparece como "PC desligado": ninguém trabalha nem espera resposta lá.
 */
export function sessionView(session: Session, options: { pending?: Pick<Pending, 'kind'>[]; offline?: boolean; activity?: Activity | null } = {}): SessionView {
  const own = sessionSituation(session, options.pending)
  if (options.offline && whileAway(own) === 'offline') return { situation: 'offline', info: situationInfo('offline'), text: AWAY, at: session.updated }
  const info = situationInfo(own)
  const activity = options.activity === undefined ? session.activity : options.activity
  const said = (session.situationText ?? '').trim()
  const text = said && said !== info.label ? said : own === 'working' && activity ? activityLabel(activity) : session.reason?.trim() ?? ''
  if (own === 'working') return { situation: own, info, text, since: activity?.since || session.situationAt || session.started || session.updated }
  return { situation: own, info, text, at: session.situationAt ?? session.finished ?? session.answered ?? session.updated }
}

/** Hora quando foi hoje; senão o dia. */
export const stamp = (at: number) => dayKey(at) === dayKey(Date.now()) ? clock(at) : dayName(at)

/** Pedidos abertos de cada conversa, por "pc/sessão". */
export function pendingBySession<T extends { pc: string; session: string }>(pending: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const item of pending) { const key = item.pc + '/' + item.session; const list = map.get(key); if (list) list.push(item); else map.set(key, [item]) }
  return map
}
