import { MAX_CENTS, type Currency, type Day, type Month } from '../../../../shared/finance'
import { language } from '@/lib/i18n'
import { dayKey } from '@/lib/time'

/** Dinheiro e datas do Financeiro no idioma da tela. O valor é sempre um inteiro: nada aqui passa por número quebrado. */
const formats = new Map<string, Intl.NumberFormat>()
function currencyFormat(currency: Currency) {
  const key = language() + currency
  let found = formats.get(key)
  if (!found) formats.set(key, found = new Intl.NumberFormat(language(), { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }))
  return found
}
/** 123456 vira "1234.56", para o formatador receber o valor exato. */
const exact = (value: number, places: number): string => { if (value < 0) return '-' + exact(-value, places); const digits = String(value).padStart(places + 1, '0'); return digits.slice(0, -places) + '.' + digits.slice(-places) }
export const cash = (cents: number, currency: Currency) => currencyFormat(currency).format(exact(cents, 2) as unknown as number).replace(/\s/g, ' ')
/** O valor como se digita: sem moeda e sem separar milhares. places: 2 para centavos, 4 para a tarifa, 6 para a cotação. */
export function typed(value: number, places = 2): string {
  const [whole, rest = ''] = exact(value, places).split('.')
  const kept = places === 2 ? rest : rest.replace(/0+$/, '').padEnd(2, '0')
  return whole + (language() === 'en' ? '.' : ',') + kept
}
/** "1.234,56", "1,234.56", "1234,5" ou "1234" em centavos. O que não é um valor vira null, e não zero. */
export function centsOf(text: string): number | null {
  const [, whole = '', cents = ''] = /^(\d+|\d{1,3}(?:\.\d{3})+(?!\.)|\d{1,3}(?:,\d{3})+(?!,))(?:[.,](\d{1,2}))?$/.exec(text.replace(/\s/g, '')) ?? []
  if (!whole) return null
  const value = Number(whole.replace(/\D/g, '') + cents.padEnd(2, '0'))
  return Number.isSafeInteger(value) && value <= MAX_CENTS ? value : null
}
/** Tarifa e cotação: uma vírgula ou um ponto separa as casas, até o limite. */
export function unitsOf(text: string, places: number): number | null {
  const [, whole = '', rest = ''] = /^(\d{1,9})(?:[.,](\d+))?$/.exec(text.trim()) ?? []
  if (!whole || rest.length > places) return null
  const value = Number(whole + rest.padEnd(places, '0'))
  return Number.isSafeInteger(value) && value > 0 ? value : null
}

const days = new Map<string, Intl.DateTimeFormat>()
/** A data inteira na ordem do idioma. O dia não tem fuso: é o mesmo em qualquer lugar. */
export function dayText(day: Day): string {
  let found = days.get(language())
  if (!found) days.set(language(), found = new Intl.DateTimeFormat(language(), { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }))
  return found.format(new Date(day + 'T00:00:00Z'))
}
const months = new Map<string, Intl.DateTimeFormat>()
/** O mês com o ano, na ordem do idioma: 03/2026. */
export function monthText(month: Month): string {
  let found = months.get(language())
  if (!found) months.set(language(), found = new Intl.DateTimeFormat(language(), { month: '2-digit', year: 'numeric', timeZone: 'UTC' }))
  return found.format(new Date(month + '-01T00:00:00Z'))
}
export const today = (): Day => dayKey(Date.now())
