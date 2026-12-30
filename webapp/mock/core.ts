// O que as partes do simulador dividem: o canal de eventos, o estado de cada máquina e o que uma rota recebe e devolve.
import { machineData, type Row } from './data'
export const STEP = Number(process.env.OTG_MOCK_STEP ?? 45)
export const CHUNK = 1024 * 1024
export const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
export class Fail extends Error { status: number; extra: Row; constructor(status: number, message: string, extra: Row = {}) { super(message); this.status = status; this.extra = extra } }
export class Hub {
  epoch: string = crypto.randomUUID()
  seq = 0
  items: Row[] = []
  readers = new Set<{ send(item: Row): void; close(): void }>()
  publish(type: string, data: Row) {
    const item = { ...data, seq: ++this.seq, type, at: Date.now() }
    this.items.push(item)
    if (this.items.length > 1000) this.items.shift()
    for (const reader of [...this.readers]) reader.send(item)
  }
  /** Valor do instante (card.live): vai sem id, não move o cursor de quem lê e não fica guardado. */
  pass(type: string, data: Row) { for (const reader of [...this.readers]) reader.send({ ...data, type }) }
  drop() { for (const reader of [...this.readers]) reader.close() }
  stream(url: URL, signal: AbortSignal, visible: (item: Row) => boolean = () => true) {
    const encoder = new TextEncoder()
    const after = Number(url.searchParams.get('after')), epoch = url.searchParams.get('epoch')
    let cleanup = () => {}
    const body = new ReadableStream<Uint8Array>({
      start: controller => {
        const write = (data: Row, seq?: number) => { try { controller.enqueue(encoder.encode((seq ? 'id: ' + seq + '\n' : '') + 'data: ' + JSON.stringify(data) + '\n\n')) } catch { cleanup() } }
        const reader = { send: (item: Row) => { if (visible(item)) write(item, item.seq) }, close: () => { cleanup(); try { controller.close() } catch { /* Já fechado. */ } } }
        const ping = setInterval(() => { try { controller.enqueue(encoder.encode(': ping\n\n')) } catch { cleanup() } }, 5000)
        cleanup = () => { clearInterval(ping); this.readers.delete(reader) }
        write({ type: 'hello', epoch: this.epoch, seq: this.seq })
        const first = this.items[0]?.seq ?? this.seq + 1
        if (epoch === this.epoch && after >= first - 1) for (const item of this.items) { if (item.seq > after) reader.send(item) }
        else if (epoch) write({ type: 'reset' })
        this.readers.add(reader)
        signal.addEventListener('abort', () => cleanup())
      },
      cancel: () => cleanup(),
    })
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' } })
  }
}
export interface Pc { id: string; online: boolean; hub: Hub; data: Row; queue: Map<string, Row[]>; stops: Map<string, AbortController>; /** Conversas em que a próxima da fila foi pedida para agora. */ forced: Set<string>; files: Map<string, string>; terms: Map<string, Row>; devices: Row[]; git: Row[]; runtime: Row; dns: Row }

/** Uma máquina antiga (0.3.1) não conhece as rotas novas: o relay responde outdated no lugar dela. */
export const isOld = (pc: Pc) => pc.data.protocol === undefined
/** O estado do simulador inteiro. Só o servidor e as partes mexem aqui; reset() devolve ao começo. */
export const world = {
  pcs: new Map<string, Pc>(), board: {} as Row, boardHub: new Hub(), kanbanOff: false, slowParts: 0, failParts: 0,
  uploads: new Map<string, Row>(), replies: new Map<string, { status: number; body: Row }>(),
  /** Credenciais: account falso é a de aparelho pareado por código. */
  tokens: new Map<string, { account: boolean }>(), /** Hora da última senha confirmada, por credencial. */
  elevated: new Map<string, number>(),
  github: {} as Row, log: [] as Row[], speech: '',
  /** Quem entrou, pelo id em users. O controle "me" troca, para ver o console como cada papel. */
  me: 'u-ana', users: [] as Row[], groups: [] as Row[], audit: [] as Row[], waiting: [] as Row[],
  /** 0.3.1: o relay sem contas nem máquinas. O controle "old" liga. */
  oldRelay: false,
}
export interface Ask {
  /** Só nas rotas de máquina. */
  pc: Pc
  /** O primeiro e o segundo trecho variáveis do caminho (:id, :cursor). */
  id: string; second: string
  body: Row; url: URL; token: string
  /** O login que o cookie deste navegador guarda. */
  kept?: string
}
/** Resposta com outro código que não 200. */
/** keep: o login que o navegador passa a guardar no cookie; vazio, ele esquece. */
export class Reply { status: number; body: Row; keep?: string; constructor(status: number, body: Row, keep?: string) { this.status = status; this.body = body; this.keep = keep } }
export type Handler = (ask: Ask) => Row | Reply | Promise<Row | Reply>
/** As rotas de uma área, com as mesmas chaves das tabelas do contrato ("GET machine/history"). */
export interface Part {
  host?: Record<string, Handler>; relay?: Record<string, Handler>
  /** Comandos de teste em POST /__mock/<nome>. */
  control?: Record<string, (body: Row, pc: Pc) => Row | void>
  /** O estado inicial da área; roda a cada reset, com as máquinas já criadas. */
  reset?(): void
}
export function makePc(id: string, online = true): Pc {
  return {
    id, online, hub: new Hub(), data: machineData(id), queue: new Map(), stops: new Map(), forced: new Set(), terms: new Map(),
    files: new Map([['README.md', '# Projeto de exemplo\n\nArquivo do servidor simulado.\n'], ['src/relay.ts', 'export const timeout = 12_000\n'], ['src/host.ts', 'export const host = true\n'], ['docs/contrato.md', '# Contrato\n']]),
    devices: [{ id: 'd'.repeat(64), name: 'Celular S23', terminal: false }, { id: 'e'.repeat(64), name: 'Relógio', terminal: false }],
    git: [{ path: 'src/relay.ts', index: '.', worktree: 'M', added: 5, removed: 2 }, { path: 'test/relay.test.ts', index: 'M', worktree: '.', added: 24, removed: 0 }, { path: 'notas.txt', index: '?', worktree: '?', added: 0, removed: 0 }],
    runtime: {
      servers: [{ port: 5173, kind: 'frontend', address: '127.0.0.1', process: 'bun', projectName: 'Project OTG', projectId: 'p-otg', command: 'bun run dev --host 127.0.0.1', pid: 4242 }, { port: 5432, kind: 'database', address: '127.0.0.1', process: 'postgres', command: 'postgres -D /var/lib/postgres/data', pid: 811 }],
      containers: [{ id: 'c1', name: 'caddy', image: 'caddy:2', state: 'running', status: 'Up 3 days', ports: '80, 443' }, { id: 'c2', name: 'lojamodelo-db', image: 'postgres:18', state: 'exited', status: 'Exited (0)' }],
      tunnels: [], managed: [], tunnelConfigured: true, devProxy: { available: true },
    },
    dns: { lanIp: '203.0.113.20', devProxyAvailable: true, avahiAvailable: true, configured: ['hostingerToken'], defaultTargetIp: '203.0.113.10', localRoutes: [], mdnsRoutes: [] },
  }
}
