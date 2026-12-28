/** "Sempre ligado": o que faz o OTG e os serviços voltarem sozinhos depois de um reinício, e a prova de que voltaram. Só tipos e listas fechadas. */
import type { Remedy, Text } from './contract.ts'

/** Cada consertável tem um só jeito, escolhido pelo host: aqui vai o que consertar, nunca um comando. */
export const ALWAYS_FIXES = ['linger', 'unit', 'node', 'memory', 'docker', 'restarter', 'boot-script', 'wake-lock', 'suspend'] as const
export type AlwaysFix = (typeof ALWAYS_FIXES)[number]
/** O que se confere. Os que não são de AlwaysFix só se resolvem pela pessoa, e a tela diz o passo. */
export type AlwaysId = AlwaysFix | 'systemd' | 'battery' | 'phantoms' | 'wifi' | 'power-back' | 'agents' | 'watchdog'
/** ask: não dá para ler daqui, e quem confere é a pessoa, com o passo em details. */
export interface AlwaysCheck { id: AlwaysId; state: 'ok' | 'warn' | 'danger' | 'ask' | 'unknown'; what: Text; details?: Text[]; fix?: Remedy }
/** Uma partida: quando a máquina ligou, quando o OTG respondeu e o que voltou com ele. */
export interface BootReport {
  machineAt: number; otgAt: number
  /** Presente só depois da conferência, em até 5 min. */
  checkedAt?: number
  units?: { total: number; back: number
    /** unsure: não deu para conferir, o que não é o mesmo que não ter voltado. */
    missing: { unit: string; name: string; why?: Text; unsure?: true }[] }
  sessions?: number; cards?: { back: number; asking: number }
  /** Quem abriu o OTG foi a própria máquina, e só isso comprova. Ausente quando pode ter sido uma pessoa, ou onde o sistema não diz. */
  alone?: true
}
/** Um serviço marcado para ficar sempre no ar. stopped: uma pessoa o parou, então ele fica parado. */
export interface AlwaysUnit { unit: string; name: string; project?: string | null; on: { by: string | null; at: number }; stopped?: { by: string | null; at: number }
  /** O sistema deixou de religá-lo depois da marca, como quando o Compose recria o contêiner. */
  lost?: true
  /** Fora da lista da máquina. gone: o sistema diz que ele não existe mais. unknown: não deu para saber, como com o Docker fora do ar. */
  absent?: 'gone' | 'unknown' }
/** GET machine/always. boot é a última partida em que o OTG voltou logo; sem ela, ou sem alone, "Ainda não comprovado". */
export interface AlwaysReport { at: number; checks: AlwaysCheck[]; boot: BootReport | null; units: AlwaysUnit[] }
