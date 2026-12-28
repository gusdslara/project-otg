import { language, tr } from './i18n'

/** Números, tamanhos e datas no idioma da tela. */
const formats = new Map<string, Intl.NumberFormat>()
function format(kind: string, value: number, options: Intl.NumberFormatOptions): string {
  const key = language() + ' ' + kind
  let found = formats.get(key)
  if (!found) formats.set(key, found = new Intl.NumberFormat(language(), options))
  // O espaço que não quebra, de alguns idiomas, vira espaço comum.
  return found.format(value).replace(/\s/g, ' ')
}
export const number = (value: number, digits = 0) => format(String(digits), value, { maximumFractionDigits: digits, minimumFractionDigits: digits })
/** Contagens grandes, curtas: "1,2 mil" em português, "1.2K" em inglês. */
export const compact = (value: number) => { const digits = value < 10_000 || value >= 1_000_000 ? 1 : 0; return format('compact' + digits, value, { notation: 'compact', maximumFractionDigits: digits }) }
export const money = (value: number) => format('money', value, { style: 'currency', currency: 'USD' })
/** O tamanho de um arquivo, até MB. */
export const fileSize = (size: number) => size < 1024 ? size + ' B' : size < 1024 ** 2 ? number(size / 1024) + ' KB' : number(size / 1024 ** 2, size < 10 * 1024 ** 2 ? 1 : 0) + ' MB'
/** Uma casa só quando ela diz algo: "5,2", "61", "194". */
export const short = (value: number) => number(value, value < 100 && Math.round(value * 10) % 10 !== 0 ? 1 : 0)
export const percent = (value: number) => number(value) + '%'

const units = ['B', 'KB', 'MB', 'GB', 'TB'] as const
/** Na base que o sistema mostra (df -h, free -h): 1 GB são 1024 MB. */
const scale = (bytes: number) => Math.min(units.length - 1, bytes < 1 ? 0 : Math.floor(Math.log2(bytes) / 10 + 1e-9))
export function bytes(value: number): string {
  const at = scale(value)
  return short(value / 1024 ** at) + ' ' + units[at]
}
/** "16,1" e "de 32 GB": as duas partes na unidade do total. */
export function share(used: number, total: number): { value: string; unit: string } {
  const at = scale(total)
  return { value: short(used / 1024 ** at), unit: tr('de {{total}}', { total: short(total / 1024 ** at) + ' ' + units[at] }) }
}
/** Tráfego em MB/s: "2,1", ou "0,04" quando é pouco. */
export const traffic = (bytesPerSecond: number) => { const value = bytesPerSecond / 1024 ** 2; return number(value, value >= 100 ? 0 : value > 0 && value < 0.095 ? 2 : 1) }
/** "há 14 dias" vira "14 dias": o texto em volta diz desde quando. */
export function since(at: number, now = Date.now()): string {
  const minutes = Math.max(1, Math.floor((now - at) / 60_000))
  if (minutes < 60) return tr('{{count}} min', { count: minutes })
  if (minutes < 48 * 60) return tr('{{count}} h', { count: Math.floor(minutes / 60) })
  return tr('{{count}} dias', { count: Math.floor(minutes / 1440) })
}
