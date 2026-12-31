import { language, msg, type Translate } from '@/lib/i18n'
import type { PowerRule, PowerRuleInput, PowerSleep } from '../../../../shared/power'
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
/** O que fazer com o que está rodando quando dá o horário. */
export const endings: { id: PowerSleep['busy']; label: string; hint: string; said: string }[] = [
  { id: 'wait', label: msg('Esperar terminar'), hint: msg('Ela só desliga quando o que está rodando acabar.'), said: msg('Se algo estiver rodando na hora, ela espera terminar.') },
  { id: 'force', label: msg('Parar tudo na hora'), hint: msg('Conversas e tarefas param no meio, e seguem quando ela voltar. Só uma publicação termina antes.'), said: msg('Na hora, ela para tudo o que estiver rodando.') },
]
/** Alguma das duas chaves está ligada. */
export const acting = (rule: PowerRule | null): rule is PowerRule => rule !== null && (rule.mode === 'idle' || rule.sleep?.on === true)
export const idleText = (t: Translate, rule: PowerRule) => t('Para depois de {{time}} sem nada rodando, com aviso {{warn}} antes.', { time: minutesText(rule.afterMin), warn: minutesText(rule.warnMin) })
export const sleepText = (t: Translate, sleep: PowerSleep) => t('Fica desligada: {{list}}.', { list: hoursText(t, [sleep]) })
/** O que as chaves não dizem: o resto da regra. */
export const restTexts = (t: Translate, rule: PowerRule): string[] => [
  rule.mode === 'never' ? '' : rule.hours ? t('Só pode parar: {{list}}.', { list: hoursText(t, rule.hours) }) : t('Sem uso, pode parar a qualquer hora.'),
  rule.startAt ? t('Liga sozinha: {{list}}.', { list: startsText(t, rule.startAt) }) : '',
  rule.observing && (rule.startAt || rule.cards === 'schedule') ? t('Só observando, ela também não liga sozinha: fica anotado no registro.') : '',
  t(cardChoices.find(({ id }) => id === rule.cards)!.said),
  (rule.mode === 'idle' && rule.hours) || rule.startAt || rule.sleep?.on ? t('Horários no fuso {{zone}}.', { zone: rule.zone }) : '',
].filter(Boolean)
/** A regra em frases, como uma pessoa a leria. */
export const ruleTexts = (t: Translate, rule: PowerRule): string[] => [...(rule.mode === 'idle' ? [idleText(t, rule)] : []), ...(rule.sleep?.on ? [sleepText(t, rule.sleep), t(endings.find(({ id }) => id === rule.sleep!.busy)!.said)] : []), ...restTexts(t, rule)]
export const zonesFrom = (zone: string) => [...new Set([zone, ...(Intl.supportedValuesOf?.('timeZone') ?? []), 'UTC'])]
export const hereZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
/** A madrugada, esperando terminar: o que a chave propõe antes de alguém escolher. */
export const NIGHT: PowerSleep = { on: true, days: EVERY_DAY, from: '00:00', to: '07:00', busy: 'wait' }

/** Os mesmos limites do servidor, que é quem recusa: aqui só não se oferece o que ele não aceita. */
const LIMITS = { dev: { afterMin: 15, warnMin: 5, graceMin: 5 }, production: { afterMin: 60, warnMin: 30, graceMin: 30 } }
const STEPS = { afterMin: [15, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720, 1440], warnMin: [5, 10, 15, 20, 30, 45, 60], graceMin: [5, 10, 15, 30, 60, 120, 240] }
export const stepsOf = (name: keyof typeof STEPS, production: boolean, now: number) => [...new Set([...STEPS[name], now])].filter(value => value >= LIMITS[production ? 'production' : 'dev'][name]).sort((a, b) => a - b)
/** Os tempos nunca abaixo do que o servidor aceita: a máquina pode ter virado produção depois. */
export function startingRule(rule: PowerRule, production: boolean): PowerRule {
  const least = LIMITS[production ? 'production' : 'dev']
  return { ...rule, afterMin: Math.max(rule.afterMin, least.afterMin), warnMin: Math.max(rule.warnMin, least.warnMin), graceMin: Math.max(rule.graceMin, least.graceMin) }
}
/** O formulário inteiro, com null no que foi tirado. As chaves ficam como estão. */
export const ruleInput = ({ observing: _, sleep: __, mode: ___, hours, startAt, ...rule }: PowerRule): PowerRuleInput => ({ ...rule, hours: hours?.length ? hours : null, startAt: startAt?.length ? startAt : null } as unknown as PowerRuleInput)
