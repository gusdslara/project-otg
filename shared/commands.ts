import type { Text } from './contract.ts'

/**
 * Os comandos que a pessoa copia para ir ao terminal: entrar na máquina, continuar uma conversa na CLI dela e as duas coisas de uma vez.
 * Só este arquivo os monta. Pasta, id, usuário e endereço vêm da máquina, que não é de confiança: cada um é conferido e citado para cada
 * shell por onde passa, e o que não serve vira um motivo, nunca um comando pela metade.
 */
export type CliAgent = 'claude' | 'codex' | 'antigravity'
export interface SshPlace { user?: string; address?: string; port?: number }
export type Command = { command: string } | { why: Text }

const HOST = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i, IPV6 = /^[0-9a-f:]{2,39}(\.\d{1,3}){0,3}$/i
const USER = /^[a-z_][a-z0-9_.-]{0,63}$/i, ID = /^[a-z0-9][a-z0-9_-]{0,127}$/i, PLAIN = /^[a-z0-9_@+=:,./-]+$/i
/** Quebra de linha e outros sinais de controle rodariam o começo do comando sozinho; a barra invertida não quer dizer o mesmo em todo shell. */
const UNSAFE = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Cf}\\]/u

/**
 * Um texto como um argumento só, em bash, dash, zsh e fish, para UM shell e sem barra invertida no texto. Nunca cite de novo o que já foi citado:
 * dentro de aspas simples o fish lê \' como uma aspa, os outros não, e a segunda citação se desfaz. O que passa por dois shells vai em sealed().
 */
export const quote = (text: string): string => PLAIN.test(text) ? text : "'" + text.replaceAll("'", "'\\''") + "'"
export const isHost = (address: unknown): address is string => typeof address === 'string' && (HOST.test(address) || (address.includes(':') && IPV6.test(address)))
export const isPort = (port: unknown): port is number => Number.isInteger(port) && Number(port) >= 1 && Number(port) <= 65535
/** Da rede de casa, da VPN ou da própria máquina: só responde a quem está na mesma rede. */
export const isLocalAddress = (address: string): boolean => /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(address) || /^(f[cd]|fe80|::1$)/i.test(address) || address === 'localhost' || address.endsWith('.local')

/** Por que ainda não dá para montar o ssh desta máquina; undefined quando dá. */
export function sshProblem({ user, address, port }: SshPlace): Text | undefined {
  if (!address) return { text: 'Esta máquina não tem um endereço conhecido.' }
  if (!isHost(address)) return { text: 'O endereço que esta máquina informa não serve para um comando.' }
  if (!user) return { text: 'Esta máquina não informa com que usuário entrar.' }
  if (!USER.test(user)) return { text: 'O usuário que esta máquina informa não serve para um comando.' }
  if (port === undefined) return { text: 'A porta do ssh desta máquina não é conhecida.' }
  if (!isPort(port)) return { text: 'A porta do ssh que esta máquina informa não serve para um comando.' }
}

/** Entrar na máquina. terminal: com um comando junto, o ssh só abre um terminal se for pedido. */
const enter = ({ user, address, port }: SshPlace, terminal = false) => 'ssh ' + (terminal ? '-t ' : '') + (port === 22 ? '' : '-p ' + port + ' ') + user + '@' + address
export function sshCommand(place: SshPlace): Command {
  const why = sshProblem(place)
  return why ? { why } : { command: enter(place) }
}

/** Conferido no --help de cada uma: Claude Code 2.1, Antigravity 1.6 e Codex 0.180. */
const RESUME: Record<CliAgent, (id: string) => string> = { claude: id => 'claude --resume ' + id, codex: id => 'codex resume ' + id, antigravity: id => 'agy --conversation ' + id }
const OPEN: Record<CliAgent, string> = { claude: 'claude', codex: 'codex', antigravity: 'agy' }
export const isCliAgent = (agent: string): agent is CliAgent => Object.hasOwn(OPEN, agent)

export interface Talk {
  agent: string
  /** A pasta em que a conversa roda, inteira. */
  path?: string | null
  /** O id da conversa na CLI. Sem ele o comando começa uma nova. */
  id?: string | null
  /** A IA trabalha nela pelo OTG agora: o comando diz isto e só segue depois de um Enter. */
  busy?: string
}
/** Ir à pasta e abrir a CLI ali, para colar num terminal que já está na máquina. */
export function cliCommand(talk: Talk): Command {
  const made = opening(talk)
  // O fish tem um _ que não se grava: o Enter vai para um nome próprio.
  return 'why' in made ? made : { command: (made.wait ? asks(made.wait) + ' && read OTG_ENTER && ' : '') + 'cd ' + quote(made.path) + ' && ' + made.open }
}
const asks = (text: string) => "printf '%s ' " + quote(text)
/** Conferido, e ainda em pedaços: cada caminho o cita à sua maneira. */
function opening({ agent, path, id, busy }: Talk): { why: Text } | { path: string; open: string; wait?: string } {
  if (!isCliAgent(agent)) return { why: { text: 'Este agente não tem uma CLI conhecida.' } }
  if (!path) return { why: { text: 'A pasta desta conversa não é conhecida.' } }
  if (!path.startsWith('/') || path.length > 4096 || UNSAFE.test(path)) return { why: { text: 'O caminho desta pasta tem um sinal que não é seguro copiar em um comando.' } }
  if (id !== undefined && id !== null && !ID.test(id)) return { why: { text: 'O id que esta máquina informa para a conversa não serve para um comando.' } }
  return { path, open: id ? RESUME[agent](id) : OPEN[agent], ...(busy ? { wait: busy.replace(/[\p{Cc}\\]/gu, ' ') } : {}) }
}

/**
 * Um roteiro do sh que atravessa dois shells que não se conhecem, o do computador da pessoa e o de entrada na máquina, sem que nenhum o interprete:
 * em base64 só há letras, números, + / e =. Fora dele ficam as aspas duplas e a barra vertical, que bash, dash, zsh, fish, PowerShell e cmd leem
 * igual aqui, porque dentro não há $, crase, aspas, barra invertida nem exclamação.
 */
const sealed = (script: string) => '"echo ' + btoa(Array.from(new TextEncoder().encode(script), byte => String.fromCharCode(byte)).join('')) + '|base64 -d|sh"'

/**
 * Do computador da pessoa direto para a conversa. Um comando mandado pelo ssh não lê o perfil de quem entra, e a CLI costuma estar numa
 * pasta que só o perfil põe no PATH (~/.local/bin, nvm): por isso ele roda no shell da pessoa, como de quem entra e interativo. No Termux
 * o shell é pedido pelo nome, porque lá não há /bin/bash nem um SHELL garantido. A pasta chega a esse shell como valor de uma variável, e não
 * como texto do comando. A entrada do sh é o próprio roteiro: o teclado vem da saída, que com -t é o mesmo terminal.
 */
export function sshCliCommand(place: SshPlace & { phone?: boolean }, talk: Talk): Command {
  const why = sshProblem(place), made = opening(talk)
  if (why) return { why }
  if ('why' in made) return made
  return { command: enter(place, true) + ' ' + sealed((made.wait ? asks(made.wait) + ' && read OTG_ENTER <&1 && ' : '')
    + 'export OTG_PASTA=' + quote(made.path) + ' && exec ' + (place.phone ? 'bash' : '"$SHELL"') + " -lic 'cd \"$OTG_PASTA\" && " + made.open + "' <&1\n") }
}
