/** O que um projeto é, de quem é e onde está publicado. O host conta; o console só mostra. */
import type { Text } from './contract.ts'

/** Um projeto pode ter vários: um jogo de relógio é os dois. */
export type ProjectKind = 'web' | 'phone' | 'watch' | 'tv' | 'desktop' | 'game' | 'library'
/** Se um endereço público respondeu. ok null: não deu para conferir, e why diz por quê. */
export interface SiteCheck { ok: boolean | null; at: number; status?: number; why?: Text }
export interface PublishedPlace {
  kind: 'site' | 'pages' | 'release' | 'hub' | 'store'
  /** O domínio, o repositório, ou o nome da loja ou da central de aplicativos. */
  name: string; url: string
  /** Para que aparelhos é o que está ali. */
  for?: ProjectKind[]
  version?: string; /** Quando foi publicada. */ at?: number
  /** A versão do código, quando é mais nova que a publicada. */
  behind?: string
  /** Só baixa quem tem a senha ou entra na conta. */
  locked?: true
  /** Não aparece na lista pública de onde está. */
  unlisted?: true
  /** Só em endereços: a última conferência. Falta enquanto a primeira não terminou. */
  check?: SiteCheck
}
export interface Published {
  /** own: de quem usa o OTG. fork: dele, feito a partir do de outra pessoa. third: de outra pessoa. Falta quando não dá para saber. */
  owner?: 'own' | 'fork' | 'third'
  /** De onde veio: o repositório original. */
  of?: string
  kinds: ProjectKind[]; /** A do código, nesta máquina. */ version?: string
  places: PublishedPlace[]
}
