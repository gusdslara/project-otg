import { PowerOff, UsersRound } from 'lucide-react'
import { activityLabel } from '@/lib/agents'
import { heard } from '@/lib/heard'
import { msg, tr } from '@/lib/i18n'
import { provenInfo, sessionSituation, situationInfo, type SituationInfo } from '@/lib/situations'
import { teamLine } from '@/features/team/look'
import { clock, dayKey, dayName } from '@/lib/time'
import type { Activity, Pending, Session, Situation } from '@/lib/types'

export interface SessionView {
  situation: Situation; info: SituationInfo
  /** Frase curta: o que a IA faz agora ou por que parou. */
  text: string
  /** Em andamento desde quando. */
  since?: number
  /** Quando parou ou terminou. */
  at?: number
}
const LIVE = new Set<Situation>(['working', 'question', 'permission'])
/** O que uma situação vira quando a máquina dela está sem conexão: o que estava em andamento fica "Sem conexão"; o resto não muda. */
export const whileAway = (situation: Situation): Situation => LIVE.has(situation) ? 'offline' : situation

/** O turno acabou e as frentes que ela abriu seguem. */
const frontsInfo: SituationInfo = { ...situationInfo('queued'), label: msg('Espera as frentes'), short: msg('Espera as frentes'), icon: UsersRound }

/** Parada, ligando ou parando pelo provedor (cloud/moment isAsleep), a máquina não está "sem conexão": a conversa espera que ela ligue. */
export const awaiting: SituationInfo = { ...situationInfo('offline'), label: msg('Esperando a máquina'), short: msg('Esperando a máquina'), icon: PowerOff }

/**
 * O estado de uma conversa pronto para a tela, pela tabela única (lib/situations).
 * Com a máquina sem conexão, o que estava em andamento aparece como "Sem conexão": ninguém trabalha nem espera resposta lá.
 * asleep: ela está parada pelo provedor, e o texto diz isso.
 */
export function sessionView(session: Session, options: { pending?: Pick<Pending, 'kind'>[]; offline?: boolean; asleep?: boolean; activity?: Activity | null } = {}): SessionView {
  const own = sessionSituation(session, options.pending)
  // Só espera na fila a conversa que continuaria sozinha, e isso também depende da máquina.
  if (options.offline && (own === 'queued' || whileAway(own) === 'offline')) return { situation: 'offline', info: options.asleep ? awaiting : situationInfo('offline'), text: options.asleep ? tr('A máquina não está ligada agora. Continua quando ela ligar.') : tr('A máquina está sem conexão. Continua quando ela voltar.'), at: session.updated }
  // Ela dividiu o trabalho e o turno dela acabou, mas o trabalho não: ela volta quando a última frente terminar.
  if (own === 'done' && session.team && !session.team.ended) return { situation: 'queued', info: frontsInfo, text: teamLine(session.team), since: session.team.created }
  // Uma conversa que voltou a trabalhar ou parou por outro motivo não carrega a conferência do fim anterior.
  const check = session.situation === 'done' || session.status === 'pronta' ? session.check : undefined, info = provenInfo(own, check)
  const activity = options.activity === undefined ? session.activity : options.activity
  const said = (session.situationText ?? '').trim()
  const text = check?.items.length && own === 'blocked' ? heard(check.items.join(' ')) : said && said !== info.label ? heard(said) : own === 'working' && activity ? activityLabel(activity) : heard(session.reason?.trim() ?? '')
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
