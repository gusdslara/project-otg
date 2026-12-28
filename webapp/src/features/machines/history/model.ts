import type { History, Range, Series } from '@/lib/contract'
import { bytes, percent, short, traffic } from '@/lib/format'
import { msg, tr } from '@/lib/i18n'
import type { Measure } from '@/lib/measures'

export const rangeLabel: Record<Range, string> = { '1h': msg('1 hora'), '24h': msg('24 horas'), '7d': msg('7 dias'), '30d': msg('30 dias'), '1y': msg('1 ano') }
/** As séries que uma medida desenha: a rede tem duas linhas, as outras uma. */
export const seriesOf = (kind: Measure): Series[] => kind === 'net' ? ['net.down', 'net.up'] : [kind]
export const seriesName = (series: Series) => series === 'net.down' ? tr('Recebendo') : series === 'net.up' ? tr('Enviando') : ''

/** Um instante do gráfico e da tabela: média e pico de cada série, na ordem delas; null onde não houve medida. */
export interface Moment { at: number; values: ([average: number, peak: number] | null)[] }
/** Junta as séries pelo intervalo da medida, na ordem do tempo. É daqui que saem o gráfico e a tabela: os números são os mesmos. */
export function moments(lists: Pick<History, 'points' | 'stepMs'>[]): Moment[] {
  const found = new Map<number, Moment>()
  lists.forEach(({ points, stepMs }, index) => {
    for (const [at, average, peak] of points) {
      const slot = Math.round(at / Math.max(1, stepMs))
      const moment = found.get(slot) ?? { at, values: lists.map(() => null) }
      moment.values[index] = [average, peak]
      found.set(slot, moment)
    }
  })
  return [...found.values()].sort((a, b) => a.at - b.at)
}
/** Sem medida por mais de um intervalo e meio, entra um vazio: a linha quebra em vez de ligar dois pontos distantes. */
export function broken(list: Moment[], stepMs: number): Moment[] {
  return list.flatMap((moment, index) => {
    const before = list[index - 1]
    return before && moment.at - before.at > stepMs * 1.5 ? [{ at: before.at + stepMs, values: moment.values.map(() => null) }, moment] : [moment]
  })
}
export interface Summary { average: number; peak: number; peakAt: number }
export function summary(list: Moment[], index: number): Summary | undefined {
  const known = list.flatMap(moment => { const value = moment.values[index]; return value ? [{ at: moment.at, average: value[0], peak: value[1] }] : [] })
  if (!known.length) return
  const top = known.reduce((best, item) => item.peak > best.peak ? item : best)
  return { average: known.reduce((sum, item) => sum + item.average, 0) / known.length, peak: top.peak, peakAt: top.at }
}

/** Como escrever e desenhar os valores de uma medida. divide leva o valor à unidade do eixo, para as marcas caírem em números redondos. */
export interface Scale { divide: number; unit: string; top: number; text(value: number): string }
/**
 * limit é o teto que a máquina manda junto (o total da memória, os núcleos). O disco da máquina vem em % quando não há um total em bytes;
 * o de um projeto é sempre em bytes.
 */
export function scaleOf(kind: Measure, highest: number, limit: number | undefined, project: boolean): Scale {
  const room = (top: number) => Math.max(top, highest * 1.02)
  if (kind === 'cpu') return { divide: 1, unit: '%', top: project ? highest * 1.15 || 1 : room(100), text: value => value < 10 ? short(value) + '%' : percent(value) }
  if (kind === 'load') return { divide: 1, unit: '', top: room(limit ?? highest * 1.15) || 1, text: short }
  if (kind === 'net') { const divide = 1024 ** 2; return { divide, unit: 'MB/s', top: highest / divide * 1.15 || 0.1, text: value => traffic(value) + ' MB/s' } }
  if (kind === 'disk' && !project && (limit ?? 100) <= 100 && highest <= 100) return { divide: 1, unit: '%', top: 100, text: percent }
  const roof = room(project ? highest * 1.15 : limit ?? highest * 1.15) || 1
  const at = Math.min(4, Math.max(0, Math.floor(Math.log2(roof) / 10 + 1e-9)))
  return { divide: 1024 ** at, unit: ['B', 'KB', 'MB', 'GB', 'TB'][at]!, top: roof / 1024 ** at, text: bytes }
}
