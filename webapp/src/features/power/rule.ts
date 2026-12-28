import { language, msg, type Translate } from '@/lib/i18n'
import type { PowerRule, PowerRuleInput } from '../../../../shared/power'
import { minutesText } from './data'

export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6]
const names = new Map<string, string[]>()
/** Os dias da semana no idioma da tela, de domingo a sábado. */
export function dayNames(style: 'short' | 'long' = 'short'): string[] {
  const key = language() + style
  let found = names.get(key)
  // 1/1/2023 foi um domingo.
  if (!found) { const format = new Intl.DateTimeFormat(language(), { weekday: style, timeZone: 'UTC' }); names.set(key, found = EVERY_DAY.map(day => format.format(Date.UTC(2023, 0, 1 + day)))) }
  return found
}
export const daysText = (t: Translate, days: number[]) => days.length === 7 ? t('todos os dias') : days.join() === '1,2,3,4,5' ? t('de segunda a sexta') : days.map(day => dayNames()[day]).join(', ')
export const hoursText = (t: Translate, hours: NonNullable<PowerRule['hours']>) => hours.map(({ days, from, to }) => t('{{days}}, das {{from}} às {{to}}', { days: daysText(t, days), from, to })).join('; ')
export const startsText = (t: Translate, starts: NonNullable<PowerRule['startAt']>) => starts.map(({ days, at }) => t('{{days}}, às {{time}}', { days: daysText(t, days), time: at })).join('; ')

export const cardChoices: { id: PowerRule['cards']; label: string; said: string }[] = [
  { id: 'ask', label: msg('Perguntar a quem administra'), said: msg('Se um card chegar com ela parada, quem administra é avisado.') },
  { id: 'schedule', label: msg('Ligar sozinha, fora do horário em que pode parar'), said: msg('Se um card chegar com ela parada, ela liga sozinha, fora do horário em que pode parar.') },
  { id: 'never', label: msg('Esperar alguém ligar'), said: msg('Se um card chegar com ela parada, ele espera alguém ligar.') },
]
/** A regra em frases, como uma pessoa a leria. */
export const ruleTexts = (t: Translate, rule: PowerRule): string[] => [
  t('Para depois de {{time}} sem nada rodando, com aviso {{warn}} antes.', { time: minutesText(rule.afterMin), warn: minutesText(rule.warnMin) }),
  rule.hours ? t('Só pode parar: {{list}}.', { list: hoursText(t, rule.hours) }) : t('Pode parar a qualquer hora.'),
  rule.startAt ? t('Liga sozinha: {{list}}.', { list: startsText(t, rule.startAt) }) : '',
  rule.observing && (rule.startAt || rule.cards === 'schedule') ? t('Só observando, ela também não liga sozinha: fica anotado no registro.') : '',
  t(cardChoices.find(({ id }) => id === rule.cards)!.said),
  rule.hours || rule.startAt ? t('Horários no fuso {{zone}}.', { zone: rule.zone }) : '',
].filter(Boolean)

/** Os mesmos limites do servidor, que é quem recusa: aqui só não se oferece o que ele não aceita. */
const LIMITS = { dev: { afterMin: 15, warnMin: 5, graceMin: 5 }, production: { afterMin: 60, warnMin: 30, graceMin: 30 } }
const STEPS = { afterMin: [15, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720, 1440], warnMin: [5, 10, 15, 20, 30, 45, 60], graceMin: [5, 10, 15, 30, 60, 120, 240] }
export const stepsOf = (name: keyof typeof STEPS, production: boolean, now: number) => [...new Set([...STEPS[name], now])].filter(value => value >= LIMITS[production ? 'production' : 'dev'][name]).sort((a, b) => a - b)
/** O que o formulário mostra antes de haver regra. Em produção o horário é obrigatório, e o proposto é a madrugada. */
export function startingRule(rule: PowerRule | null, production: boolean): PowerRule {
  const least = LIMITS[production ? 'production' : 'dev'], base = rule ?? { mode: 'never', afterMin: 60, warnMin: 10, graceMin: 15, zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', startsPerDay: 6, cards: 'ask', backForLimit: false, personHours: 12 }
  return { ...base, afterMin: Math.max(base.afterMin, least.afterMin), warnMin: Math.max(base.warnMin, least.warnMin), graceMin: Math.max(base.graceMin, least.graceMin), ...(production && !base.hours ? { hours: [{ days: EVERY_DAY, from: '22:00', to: '07:00' }] } : {}) }
}
/** O formulário inteiro, com null no que foi tirado. */
export const ruleInput = ({ observing: _, hours, startAt, ...rule }: PowerRule): PowerRuleInput => ({ ...rule, mode: 'idle', hours: hours?.length ? hours : null, startAt: startAt?.length ? startAt : null } as unknown as PowerRuleInput)
