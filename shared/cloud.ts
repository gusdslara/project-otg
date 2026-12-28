/** Contas de nuvem e a máquina vista pelo provedor. Só tipos e listas fechadas; nenhum deles leva segredo de volta para a tela. */
import type { MachineRole, Metrics, Text } from './contract.ts'
import type { PowerPlan, PowerReport } from './power.ts'

export const CLOUD_PROVIDERS = ['hostinger', 'magalu', 'aws-ec2', 'aws-lightsail', 'azure', 'google'] as const
export type CloudProvider = (typeof CLOUD_PROVIDERS)[number]
/** stopped-billed: parada e ainda cobrada. Valor que o provedor inventar vira unknown, nunca parada nem ligada. */
export type CloudState = 'running' | 'starting' | 'stopping' | 'stopped' | 'stopped-billed' | 'suspended' | 'repairing' | 'deleted' | 'error' | 'unknown'
/** Por que o OTG não a para: grupo que recria, disco que se perde, trava ligada no provedor. */
export type CloudGuard = 'group' | 'local-disk' | 'protected'
/** O erro do provedor num código nosso, com frase traduzida. O texto dele, mascarado, só vai a quem cuida das máquinas. */
export type CloudProblem = 'credential' | 'denied' | 'not-found' | 'wrong-state' | 'no-capacity' | 'busy' | 'too-many' | 'protected' | 'clock' | 'unreachable'
export interface CloudInstance {
  provider: CloudProvider; ref: string; uid: string; name: string; region: string | null; zone?: string; size?: string
  state: CloudState; busy: boolean; publicIps: string[]; privateIps: string[]; ipFixed?: boolean; guards: CloudGuard[]
  /** Outro id que parece ser dela. Só serve de sugestão: ninguém garante que é o mesmo da máquina. */
  alias?: string
}
/** O que o host leu no serviço de metadados. Só preenche uma escolha: nada se vincula sozinho. */
export interface CloudIdentity { provider: CloudProvider; uid?: string; region?: string; publicIps?: string[] }

export type CloudAbility = 'view' | 'start' | 'stop' | 'restart' | 'console' | 'cost'
/** tail: os últimos caracteres da chave, para reconhecê-la. expiresAt é o que a pessoa informou onde o provedor não diz. */
export interface CloudAccount {
  id: string; provider: CloudProvider; name: string; tail: string; savedAt: number; expiresAt: number | null
  state: 'ok' | 'expiring' | 'expired' | 'refused' | 'unreadable'; can: Record<CloudAbility, boolean | 'unknown'>
  /** As máquinas do painel vinculadas a ela. */
  machines: string[]
}
/** Os campos da credencial são os que cada provedor pede. Vão cifrados para o banco e não voltam por rota nenhuma. */
export interface CloudAccountInput { provider: CloudProvider; name: string; secret: Record<string, string>; expiresAt?: number | null }
export type CloudAccountPatch = Partial<Omit<CloudAccountInput, 'provider'>>
/** suggests: por que esta máquina do painel parece ser ela. confirmed: a própria máquina disse o mesmo uid. */
export interface CloudFound extends CloudInstance { machine?: string
  /** Outros OTGs que dizem rodar na máquina já vinculada, sem ninguém confirmar. Escolher esta mesma instância num deles é confirmar. */
  claims?: string[]; suggests?: { machine: string; by: 'uid' | 'ip' | 'name'; confirmed?: true }[] }
/**
 * Vincular, desvincular, dizer se é produção (role, no link que já existe) ou onde o intermediador está. confirm é o nome da máquina, digitado.
 * relay: here diz que ele roda nesta máquina; sem here, que não roda em nenhuma do painel. needs: as outras de que o painel depende.
 */
export type CloudLinkInput =
  | { action: 'link'; account: string; ref: string; uid: string; role?: MachineRole; confirm?: string }
  | { action: 'unlink'; confirm?: string }
  | { action: 'relay'; here: boolean; needs?: string[]; confirm?: string }
export interface CloudEvent { at: number; action: string; result: 'ok' | 'failed' | 'running' | 'unknown'; what?: Text; by?: string }
export interface CloudSnapshot { id: string; name: string; at: number; bytes?: number; expiresAt?: number; state: 'ready' | 'creating' | 'failed' }
/** GET machines/:id/power/log. console traz texto puro, sem ANSI nem segredo; missing diz por que não há. */
export interface CloudLog { console: { text: string; at?: number; cut?: boolean; kept?: true } | { missing: Text }; events: CloudEvent[] }
/** Medidas lidas no provedor, só com o host fora do ar. */
export type CloudMetrics = Partial<Metrics>
/** O que vai junto do PowerPlan. waits false: não se sabe o que roda, então não dá para esperar terminar. otherNames: endereços que apontam para ela e são de projetos fora do alcance, só na conta. */
export interface CloudPlan extends PowerPlan { waits?: false; otherNames?: number }
/** O vínculo inteiro. */
export interface CloudLinked { provider: CloudProvider; name: string; region: string | null; ip: string | null; size?: string; ref: string; uid: string; account: string | null; accountName: string; accountState: CloudAccount['state']; expiresAt: number | null
  /** A própria máquina disse o mesmo uid. */
  confirmed: boolean
  /** A última vez que o OTG a ligou com a chave de agora. */
  startedAt: number | null; snapshots: 'none' | 'single' | 'many'; console: 'none' | 'live-only' | 'kept' }
/** O que vai junto do PowerReport, em toda rota que o devolve: a máquina no provedor e onde o painel está. */
export interface CloudReport extends PowerReport {
  /** Só provider para quem não tem machines.power nela, ou não alcança o OTG vinculado. account só para quem cuida das máquinas. */
  link?: { provider: CloudProvider } | CloudLinked
  /** Outros OTGs que dizem rodar nesta mesma máquina, sem ninguém confirmar. Só para quem cuida das máquinas. */
  claims?: string[]
  /** asked: falta dizer onde o painel roda, e até lá nenhuma máquina para. where e needs são ids. */
  panel: { here: boolean; needed: boolean; asked: boolean; moved: boolean; where: string[]; needs: string[] }
  /** Por que a última leitura no provedor falhou, ou o que não confere entre ele e a máquina. */
  problem?: Text
  /** Medido pelo provedor: só com o host fora do ar. */
  measured?: CloudMetrics
}
