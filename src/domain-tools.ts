import type { Principal } from '../shared/contract.ts'
import { HttpError, string, type Data, type Reply } from './common.ts'
import type { Tool } from './engine/mcp.ts'
import type { DomainsAnswer, DomainsChange } from './names/talk.ts'

const NAME = { type: 'string', maxLength: 253, description: 'O endereço inteiro, como app.exemplo.com, ou exemplo.com para o domínio em si.' }
const WORD = ' Quando a resposta disser que falta a palavra da pessoa, nada mudou: mostre a mudança em palavras simples, pergunte, e só depois do sim dela repita a mesma chamada.'
/** For every agent and in every machine: the key of the provider stays in the panel. */
export const DOMAIN_TOOLS: Tool[] = [
  { name: 'domains_list', description: 'Lista os domínios da conta da Hostinger conectada ao painel do OTG e o IP de cada máquina. Com domain, lista os registros de DNS daquele domínio. Use estas ferramentas domain_* para tudo que for domínio, subdomínio ou DNS: elas funcionam em qualquer máquina e não precisam de chave, token, plugin nem linha de comando da Hostinger.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { domain: { type: 'string', maxLength: 253, description: 'Um domínio da lista, para ver os registros dele.' } } } },
  { name: 'domain_point', description: 'Aponta um endereço para uma máquina do painel, para esta quando nada é dito, ou para outro destino. Use por conta própria quando o trabalho pedido precisa do endereço, como em um deploy. Um nome livre é criado na hora. Repetir é seguro. O nome só abre um site quando o servidor web da máquina também atende por ele, com HTTPS: cuide disso no mesmo trabalho e confira abrindo o endereço.' + WORD,
    inputSchema: { type: 'object', additionalProperties: false, required: ['name'], properties: { name: NAME, machine: { type: 'string', maxLength: 128, description: 'Nome da máquina, de domains_list. Sem isto, esta.' },
      value: { type: 'string', maxLength: 253, description: 'Só para um destino que não é máquina do painel: um IP, ou um nome, que vira CNAME.' } } } },
  { name: 'domain_remove', description: 'Apaga um endereço que o OTG criou. Só quando a pessoa pedir.' + WORD, inputSchema: { type: 'object', additionalProperties: false, required: ['name'], properties: { name: NAME } } },
]

export type DomainsCall = (body: Data) => Promise<Reply>
export type OtgDomains = Record<'domains_list' | 'domain_point' | 'domain_remove', (input: Data) => Promise<string>>
/** What each conversation was told that needs the word of a person, and when. */
export type WaitingWords = Map<string, { ask: string; changes: DomainsChange[]; at: number }>
/** After this long the person has to be asked again. */
const WAIT_MS = 3_600_000

const line = ({ do: what, name, type, value }: DomainsChange) => (what === 'create' ? '+ ' : '- ') + name + ' ' + type + ' ' + value
function said(answer: DomainsAnswer): string {
  if (answer.state === 'list') return JSON.stringify({ dominios: answer.domains.map(({ name, status }) => ({ nome: name, estado: status })), maquinas: answer.machines.map(({ name, address, here }) => ({ nome: name, ip: address ?? 'desconhecido', ...(here ? { esta: true } : {}) })) })
  if (answer.state === 'records') return answer.domain + ':\n' + (answer.records.map(({ name, type, value, otg, disabled }) => name + ' ' + type + ' ' + value + (otg ? ' (criado pelo OTG)' : '') + (disabled ? ' (desativado)' : '')).join('\n') || '(sem registros)') + (answer.more ? '\n… e mais ' + answer.more : '')
  const changes = answer.changes.map(line).join('\n')
  if (answer.state === 'confirm') return ['FALTA A PALAVRA DA PESSOA. Nada mudou ainda.', ...answer.why ?? [], 'O que mudaria:', changes, 'Mostre isto à pessoa e pergunte. Depois que ela disser sim, repita a mesma chamada.'].join('\n')
  return answer.state === 'ready' ? answer.name + ' já está como pedido. Nada mudou.' : ['Feito em ' + answer.name + ':', changes, 'Pode levar alguns minutos para valer em todo lugar.'].join('\n')
}

/**
 * The tools of a conversation. What needs the word of a person only goes on when somebody wrote or answered in it after the AI was told so:
 * the AI alone cannot say that they agreed.
 */
export function domainsFor({ call, who, session, waiting, spoke }: { call: DomainsCall; who: Principal; session: string; waiting: WaitingWords; spoke: () => number }): OtgDomains {
  async function ask(body: Data): Promise<string> {
    if (who.paired) throw new HttpError(403, 'Este aparelho entrou por código e não mexe nos domínios. A pessoa precisa entrar no OTG com a senha dela e pedir de novo.')
    const key = JSON.stringify(body), known = waiting.get(session), heard = known?.ask === key && spoke() > known.at && performance.now() - known.at < WAIT_MS
    let answer: Reply
    try { answer = await call({ ...body, user: who.id, ...(heard ? { confirmed: known.changes } : {}) }) } catch { throw new HttpError(503, 'O painel não respondeu. Repita a chamada: é seguro.') }
    if (answer.status === 404 && answer.body.error === 'Operação inexistente.') throw new HttpError(501, 'O painel ainda não tem isto. Atualize o painel do OTG.')
    if (answer.status !== 200) throw new HttpError(answer.status, String(answer.body.error ?? 'O painel recusou o pedido.'))
    const got = answer.body as unknown as DomainsAnswer
    if (got.state === 'confirm') waiting.set(session, { ask: key, changes: got.changes, at: performance.now() })
    else if (heard) waiting.delete(session)
    return said(got)
  }
  const name = (input: Data) => string(input.name, 'Nome', 253).trim().toLowerCase()
  return {
    domains_list: input => ask({ action: 'list', ...(input.domain ? { domain: string(input.domain, 'Domínio', 253) } : {}) }),
    domain_point: async input => ask({ action: 'point', name: name(input), ...(input.machine ? { machine: string(input.machine, 'Máquina', 128) } : {}), ...(input.value ? { value: string(input.value, 'Destino', 253) } : {}) }),
    domain_remove: async input => ask({ action: 'remove', name: name(input) }),
  }
}
