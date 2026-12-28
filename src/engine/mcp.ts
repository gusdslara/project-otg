import { createHmac } from 'node:crypto'
import { createServer } from 'node:http'
import { digest, tokenMatches, type Data } from '../common.ts'

export type Tool = { name: string; description: string; inputSchema: Data }
export type Access = { tools: Tool[]; call: (name: string, input: Data) => Promise<string> }
export type McpRequest = { method: string; authorization?: string; origin?: string; body?: unknown }
export type McpReply = { status: number; body?: Data; headers?: Record<string, string> }

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26']
const text = (description: string, maxLength = 4000) => ({ type: 'string', description, maxLength })
const schema = (properties: Data, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false })

const common: Tool[] = [
  { name: 'card_get', description: 'Lê o card desta execução: título, descrição, critérios de aceite, o que o dono disse (owner_messages) e o que as IAs registraram, inclusive reviews (agent_notes).', inputSchema: schema({}) },
  { name: 'card_add_evidence', description: 'Anexa ao card uma imagem desta pasta, como o print de uma tela alterada. O dono a vê no celular e no relógio.',
    inputSchema: schema({ path: text('Caminho da imagem (PNG, JPEG, WebP ou GIF) dentro da pasta do card.', 1000), caption: text('O que a imagem mostra, em português, sem segredos.', 300) }) },
  { name: 'card_comment', description: 'Registra no card algo importante para o dono: plano, decisão, bloqueio ou comentário. Até duas frases curtas, sem jargão.',
    inputSchema: schema({ kind: { type: 'string', enum: ['comment', 'plan', 'decision', 'blocker'] }, text: text('Texto em português, sem segredos.') }) },
]
export const coderTools: Tool[] = [
  ...common,
  { name: 'card_request_input', description: 'Pergunta ao dono quando não dá para continuar sem a resposta. Depois de chamar, encerre a resposta.', inputSchema: schema({ question: text('Pergunta objetiva.', 1000) }) },
  { name: 'card_report_url', description: 'Informa um endereço público útil para o card, como uma prévia.', inputSchema: schema({ url: text('Endereço https público.', 2048) }) },
  { name: 'card_check_criterion', description: 'Marca um critério de aceite como atendido, ou desmarca.',
    inputSchema: schema({ index: { type: 'integer', minimum: 1, description: 'Número do critério, a partir de 1.' }, done: { type: 'boolean' } }, ['index']) },
  { name: 'dev_server', description: 'Liga e acompanha o servidor de desenvolvimento deste card, na porta e no endereço que o OTG escolheu. Use em vez de deixar um servidor rodando por conta própria. Ele para quando o card termina.',
    inputSchema: schema({ action: { type: 'string', enum: ['up', 'status', 'logs', 'restart', 'down'] }, name: text('Só quando o projeto tem mais de um servidor, como api. Sem isto, web.', 24) }, ['action']) },
  { name: 'card_request_address', description: 'Pede um endereço na internet para o servidor de desenvolvimento deste card, quando o dono precisa abrir por um nome. Você só escolhe o rótulo: o nome é sempre o do projeto, e o dono pode ter de aprovar.',
    inputSchema: schema({ label: text('Palavra curta que diz o que é, com letras minúsculas, números e hífen, como previa.', 30), reason: text('Por que o dono precisa deste endereço, em uma frase.', 300) }) },
]
/** Only where the project asks for documentation with each card. */
export const docsTool: Tool = { name: 'card_docs_not_needed', description: 'Diz que esta mudança não pede documentação, com o motivo, que o dono lê no card.', inputSchema: schema({ reason: text('O motivo, em uma frase concreta.', 300) }) }
export const reviewerTools: Tool[] = [
  ...common,
  { name: 'card_submit_review', description: 'Entrega o veredito da review. Vale só para o commit informado.',
    inputSchema: schema({ verdict: { type: 'string', enum: ['approved', 'rejected'] }, head_sha: text('Commit completo que foi revisado.', 64), summary: text('Resumo.'),
      findings: { type: 'array', maxItems: 30, items: text('Problema, com arquivo e linha.', 1500) } }, ['verdict', 'head_sha', 'summary']) },
]

/** The tools with their arguments, in one line each, so that the agent has no reason to look for their description elsewhere. */
export const toolLines = (tools: Tool[]) => tools.map(({ name, inputSchema }) => {
  const fields = Object.entries<Data>(inputSchema.properties).map(([key, field]) => key + (inputSchema.required.includes(key) ? '' : '?') + ': '
    + (field.enum ? field.enum.map((value: string) => '"' + value + '"').join(' | ') : field.type === 'array' ? 'lista de textos' : field.type === 'string' ? 'texto' : field.type === 'integer' ? 'número' : 'true | false'))
  return '- ' + name + (fields.length ? ' {' + fields.join(', ') + '}' : ' {}')
})

/**
 * Minimal MCP server over Streamable HTTP (JSON answers, no session and no stream). Each token opens one card, for one role,
 * and only while that run is registered.
 */
export function createCardMcp(secret: string) {
  const open = new Map<string, Access>()
  return {
    /** The token is derived, not stored, so an agent that outlives a restart of the host keeps working. */
    open(scope: string, access: Access): string {
      const token = createHmac('sha256', secret).update(scope).digest('base64url')
      open.set(digest(token), access)
      return token
    },
    close(token: string) { open.delete(digest(token)) },

    async handle(request: McpRequest): Promise<McpReply> {
      // Agents are local programs; a browser page has no reason to call this address.
      if (request.origin) return { status: 403, body: { error: 'Origem não permitida.' } }
      const token = /^Bearer (\S+)$/.exec(request.authorization ?? '')?.[1] ?? ''
      const access = [...open].find(([hash]) => tokenMatches(token, hash))?.[1]
      if (!access) return { status: 401, body: { error: 'Acesso encerrado ou inválido.' }, headers: { 'WWW-Authenticate': 'Bearer' } }
      if (request.method !== 'POST') return { status: 405, headers: { Allow: 'POST' } }
      const message = request.body as Data
      if (!message || typeof message !== 'object' || Array.isArray(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
        return { status: 400, body: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Requisição inválida.' } } }
      }
      if (message.id === undefined) return { status: 202 }
      const answer = (result: Data) => ({ status: 200, body: { jsonrpc: '2.0', id: message.id, result } })
      const refuse = (code: number, reason: string) => ({ status: 200, body: { jsonrpc: '2.0', id: message.id, error: { code, message: reason } } })
      if (message.method === 'initialize') {
        const asked = message.params?.protocolVersion
        return answer({ protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'otg-card', version: '1' } })
      }
      if (message.method === 'ping') return answer({})
      if (message.method === 'tools/list') return answer({ tools: access.tools })
      if (message.method !== 'tools/call') return refuse(-32601, 'Método desconhecido.')
      const { name, arguments: input } = message.params ?? {}
      if (!access.tools.some(tool => tool.name === name)) return refuse(-32602, 'Ferramenta desconhecida.')
      try {
        return answer({ content: [{ type: 'text', text: await access.call(name, input && typeof input === 'object' ? input : {}) }] })
      } catch (error) {
        return answer({ isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : 'Falha.' }] })
      }
    },
  }
}
export type CardMcp = ReturnType<typeof createCardMcp>

/** Loopback listener for the agents of this machine. */
export async function serveCardMcp(mcp: Pick<CardMcp, 'handle'>, port = 0) {
  const server = createServer(async (req, res) => {
    let result: McpReply
    try {
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 256 * 1024) throw new Error('grande')
        chunks.push(chunk)
      }
      result = await mcp.handle({ method: req.method ?? 'GET', authorization: req.headers.authorization, origin: req.headers.origin,
        body: size ? JSON.parse(Buffer.concat(chunks).toString()) : undefined })
    } catch { result = { status: 400, body: { error: 'Requisição inválida.' } } }
    res.writeHead(result.status, { ...(result.body ? { 'Content-Type': 'application/json' } : {}), 'Cache-Control': 'no-store', ...result.headers })
    res.end(result.body ? JSON.stringify(result.body) : undefined)
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve) })
  const address = server.address() as { port: number }
  return { url: 'http://127.0.0.1:' + address.port + '/mcp', close: () => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() }) }
}
