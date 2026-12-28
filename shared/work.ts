/**
 * O que está rodando numa máquina e a segura ligada: uma lista só, usada pela prévia de parar, por "Ligada por: …" e pela parada por falta de uso.
 * Só tipos. Na dúvida a máquina fica ligada: um sinal que não deu para ler entra como "unknown" e conta como ocupado.
 */
import type { Text } from './contract.ts'

export const BUSY_KINDS = [
  'session', 'question', 'queue', 'card', 'publishing', 'test', 'task', 'upload', 'terminal', 'ssh', 'desktop', 'dev', 'agent', 'process', 'system', 'site', 'tunnel', 'hold', 'person', 'unknown',
] as const
export type BusyKind = (typeof BUSY_KINDS)[number]
/**
 * project e owner servem para o corte pelo alcance, com reaches(): o de fora vira "Outros" e nunca chega com nome. until: até quando segura.
 * holds false: cai junto se a máquina parar, mas não a segura ligada, como um site no ar ou um túnel. id: só em "hold", para cancelar o pedido.
 */
export interface Busy { kind: BusyKind; what: Text; since?: number; until?: number; project?: string | null; owner?: string | null; holds?: false; id?: string }
/** O que vai no poll. idleSince: desde quando nada segura a máquina; null com algo que a segura. */
export interface WorkInfo { busy: Busy[]; idleSince: number | null }
/** GET machine/work: o mesmo, já cortado para quem pede. others: quantos ficaram de fora do alcance. */
export interface WorkReport extends WorkInfo { at: number; others: number }
/**
 * O preparo para a máquina parar, pedido pelo relay antes de chamar o provedor. action é o id da ação e repetir com o mesmo renova.
 * sent: o provedor já foi chamado, então a máquina fica quieta mesmo sem ouvir o relay. Só o relay o diz: de uma pessoa, em /pc/:id, é recusado.
 */
export interface PrepareStop { action: 'prepare-stop'; id: string; sent?: true; reason?: 'person' | 'idle' }
/** id: de um preparo, ou de um "Manter ligada" feito no terminal da máquina, que quem tem machines.manage pode soltar. */
export interface CancelStop { action: 'cancel-stop'; id: string }
/** ready vale até until. Sem ele, busy diz o que ainda não pode ser interrompido. */
export interface StopReply { ready: boolean; until?: number; busy: Busy[]
  /** Só em cancel-stop. false: não havia preparo com este id, e nada mudou. */
  released?: boolean
  /** O id do preparo em curso quando não é o do pedido, também no 409 de prepare-stop. Só para quem tem machines.manage, que pode cancelá-lo com ele. */
  held?: string }
