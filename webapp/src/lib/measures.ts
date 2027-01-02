import type { AlertLimits, Known, Metrics } from './contract'
import { bytes, percent, share, short, traffic } from './format'
import { msg, tr } from './i18n'

export type Measure = 'load' | 'cpu' | 'ram' | 'swap' | 'disk' | 'net'
export const MEASURES: readonly Measure[] = ['load', 'cpu', 'ram', 'swap', 'disk', 'net']
export const measureLabel: Record<Measure, string> = { load: msg('Carga'), cpu: msg('CPU'), ram: msg('RAM'), swap: msg('Swap'), disk: msg('Disco'), net: msg('Rede') }

export type Level = 'muted' | 'warn' | 'danger'
/** Uma medida pronta para desenhar. value "–" é "não sei", nunca zero. */
export interface Reading {
  label: string; value: string; unit?: string
  /** "+1": há outro disco além do mais cheio, que é o mostrado. */
  more?: string
  /** 0 a 100, para a barra. */
  percent?: number
  tone: Level
  /** Embaixo do valor, quando não há barra. */
  note?: string
  /** Só da rede: recebendo e enviando, já em MB/s. */
  down?: string; up?: string
}

/** O nível sai dos limites que a máquina manda (MachineInfo.limits). Sem eles não há alarme: a tela não inventa um número. */
export function levelOf(value: number, limits: readonly [number, number] | undefined): Level {
  if (!limits) return 'muted'
  return value >= limits[1] ? 'danger' : value >= limits[0] ? 'warn' : 'muted'
}
export const known = <T,>(item: Known<T> | undefined): T | undefined => item && 'value' in item ? item.value : undefined
const clamp = (value: number) => Math.min(100, Math.max(0, Math.round(value)))
const part = (used: number, total: number) => total > 0 ? used / total * 100 : 0

/** O disco mais cheio, que é o que a tela mostra. */
export const fullest = (disks: { mount: string; used: number; total: number }[]) => disks.reduce<typeof disks[number] | undefined>((worst, disk) => !worst || part(disk.used, disk.total) > part(worst.used, worst.total) ? disk : worst, undefined)

export function reading(kind: Measure, metrics: Partial<Metrics> | undefined, limits: AlertLimits | undefined): Reading {
  const label = tr(measureLabel[kind])
  const missing: Reading = { label, value: '–', tone: 'muted', note: tr('não informado') }
  switch (kind) {
    case 'load': {
      const load = known(metrics?.load)
      // A cor sai da média de 5 min, contra o número de núcleos: um pico de segundos não é alarme.
      return load ? { label, value: short(load.one), unit: tr('de {{count}} núcleos', { count: load.cores }), percent: clamp(part(load.one, load.cores)), tone: levelOf(load.five / Math.max(1, load.cores), limits?.load) } : missing
    }
    case 'cpu': {
      const cpu = known(metrics?.cpu), cores = known(metrics?.load)?.cores
      // CPU nunca é alarme: compilar a 100% é normal.
      return cpu === undefined ? missing : { label, value: percent(cpu), ...(cores ? { unit: tr('de {{count}} núcleos', { count: cores }) } : {}), percent: clamp(cpu), tone: 'muted' }
    }
    case 'ram': {
      const ram = known(metrics?.ram)
      return ram ? { label, ...share(ram.used, ram.total), percent: clamp(part(ram.used, ram.total)), tone: levelOf(part(ram.used, ram.total), limits?.ram) } : missing
    }
    case 'swap': {
      const swap = known(metrics?.swap)
      if (!swap) return missing
      if (!swap.total) return { label, value: tr('Sem swap'), tone: 'warn', note: tr('Configurar') }
      return { label, ...share(swap.used, swap.total), percent: clamp(part(swap.used, swap.total)), tone: levelOf(part(swap.used, swap.total), limits?.swap) }
    }
    case 'disk': {
      const disks = known(metrics?.disks) ?? []
      const disk = fullest(disks)
      if (!disk) return missing
      const text = share(disk.used, disk.total)
      return { label, value: text.value, unit: text.unit, ...(disks.length > 1 ? { more: '+' + (disks.length - 1) } : {}), percent: clamp(part(disk.used, disk.total)), tone: levelOf(part(disk.used, disk.total), limits?.disk) }
    }
    case 'net': {
      const net = known(metrics?.net)
      return net ? { label, value: traffic(net.down), unit: 'MB/s', tone: 'muted', down: traffic(net.down), up: traffic(net.up) } : missing
    }
  }
}
/** O nome acessível: "Disco: 171 de 194 GB, 88%, atenção". */
export function spoken(item: Reading): string {
  const said = item.down !== undefined ? tr('recebendo {{down}} MB/s, enviando {{up}} MB/s', { down: item.down, up: item.up })
    : [[item.value === '–' ? '' : item.value, item.unit, item.more].filter(Boolean).join(' '), item.percent !== undefined && !item.value.endsWith('%') ? percent(item.percent) : '', item.note].filter(Boolean).join(', ')
  return item.label + ': ' + said + (item.tone === 'warn' ? ', ' + tr('atenção') : item.tone === 'danger' ? ', ' + tr('crítico') : '')
}
/** O nível de uma máquina inteira: o pior entre as medidas. */
export function worstLevel(metrics: Partial<Metrics> | undefined, limits: AlertLimits | undefined): Level {
  const levels = MEASURES.map(kind => reading(kind, metrics, limits).tone)
  return levels.includes('danger') ? 'danger' : levels.includes('warn') ? 'warn' : 'muted'
}
export const usedBytes = (value: number | null | undefined) => value === null || value === undefined ? '–' : bytes(value)
