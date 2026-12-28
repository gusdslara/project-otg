/** Servidores de dev com endereço e o caderno de nomes (DNS). Só tipos e listas fechadas. */
import type { Text } from './contract.ts'

/** manual: por botão; session: com a sessão do projeto; always: sempre que a máquina estiver ligada, sem segurá-la ligada. */
export type DevPolicy = 'manual' | 'session' | 'always'
/** team: quem entra no OTG e alcança o projeto; link: quem tem o endereço, por prazo; public: qualquer um, com selo à vista. */
export type DevAccess = 'team' | 'link' | 'public'
/** cwd e command só para quem tem machines.view. wanted é o que se quer, separado do estado: quem para pelo painel não é religado. */
export interface DevServer {
  id: string; project: string; name: string; card?: string; session?: string
  policy: DevPolicy; wanted: boolean; state: 'stopped' | 'starting' | 'running' | 'failed'; url?: string; port?: number
  access: DevAccess; accessUntil?: number; usedAt?: number; error?: Text; cwd?: string; command?: string[]
  /** prefix: atende só este caminho do endereço do projeto, como /api; local: o programa recebe os pedidos como se viessem de localhost. */
  prefix?: string; local?: true
  /** A linha que falta na configuração do Next do projeto: ele recusou recarregar a página por este endereço. */
  needs?: string
}
/** found: o comando achado no projeto, mostrado antes do primeiro uso. */
export interface DevReport { items: DevServer[]; found?: { project: string; name: string; command: string[] }[]; zone?: { name: string; ready: boolean; reason?: Text } }
export type DevInput =
  | { action: 'up'; project: string; name?: string; id?: string } | { action: 'down' | 'restart'; id: string }
  | { action: 'logs'; id: string; lines?: number }
  | { action: 'configure'; id?: string; project: string; name: string; command?: string[]; policy?: DevPolicy; prefix?: string | null; local?: boolean }
  | { action: 'share'; id: string; access: DevAccess; hours?: number }
  | { action: 'ticket'; id: string }
  /** Só o relay a usa: encerra na hora as entradas de quem perdeu o acesso. */
  | { action: 'forget'; user: string }
export type DevReply = { server: DevServer } | { lines: string[] } | { url: string; expiresAt: number } | { ok: true }

/** Uma linha do caderno. owned: o OTG a criou e o valor lido é o anotado; as outras são só para ler. */
export interface NameRecord { id: string; zone: string; name: string; type: 'A' | 'AAAA' | 'CNAME'; value: string; owned: boolean; machine?: string; project?: string; card?: string; by?: string; at?: number; found?: string; disabled?: true }
/** Um pedido de endereço feito por uma IA. reason é o texto dela, mostrado à parte. */
export interface NameRequest { id: string; card: string; project: string; machine: string; name: string; reason: string; at: number }
/** O que se sabe do endereço de uma máquina. dev: onde ficam os endereços de dev dela, como dev.exemplo.com; auto: os nomes dela mudam sozinhos quando o IP muda; now: o IP que o provedor diz agora, quando já não é o anotado. */
export interface NamePlace { machine: string; address?: string; now?: string; dev?: string; wildcard?: boolean; auto?: boolean }
export interface NamesReport { zones: { name: string; provider: string; ready: boolean; reason?: Text }[]; records: NameRecord[]; requests: NameRequest[]; places: NamePlace[]
  /** Só os projetos (ids do quadro) em que alguém escolheu algo: o domínio de cada um e o "Endereço pela IA". Sem linha, vale "ask". */
  projects: { project: string; zone?: string; addressByAi: AddressByAi }[] }
export type NamesPlanInput =
  | { action: 'create'; name: string; zone: string; machine: string; project?: string } | { action: 'follow'; record: string; value: string }
  /** Todos os nomes que o OTG anotou para a máquina, de uma vez; ou só a marca de fazer isso sozinho quando o IP mudar. */
  | { action: 'follow'; machine: string; value: string } | { action: 'auto'; machine: string; on: boolean }
  | { action: 'remove'; record: string } | { action: 'prepare'; zone: string; prefix: string; machine: string } | { action: 'approve'; request: string }
export interface NamesPlan { id: string; expiresAt: number; title: Text; changes: { do: 'create' | 'change' | 'remove'; name: string; type: string; value: string; before?: string }[]; notes: Text[]; confirm?: string; blocked?: Text }
/** "Endereço pela IA", por projeto. Vai em POST kanban/projects/:id/domain, que pede settings.manage e senha; nunca em PATCH projects/:id. */
export type AddressByAi = 'never' | 'ask' | 'auto'
