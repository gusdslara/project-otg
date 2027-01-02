// Servidor simulado do contrato: relay, três máquinas ligadas (uma ainda no 0.3.1), uma desligada e o Kanban. Só para desenvolvimento e testes.
// Cada área responde pelas rotas dela em parts/<área>.ts; quem pode o quê sai das tabelas de shared/contract.ts, como no servidor de src/.
// mock/contract.test.ts compara as respostas daqui com as do servidor de verdade; mock/rotas.test.ts confere que nenhuma rota do contrato ficou de fora.
import { join, normalize } from 'node:path'
import { FINANCE_ROUTES } from '../../shared/finance.ts'
import { GITHUB_ROUTES } from '../../shared/github.ts'
import { GUIDE_ROUTES } from '../../shared/guide.ts'
import { POWER_ROUTES } from '../../shared/power.ts'
import { SHARE_ROUTES } from '../../shared/share.ts'
import { STORAGE_ROUTES } from '../../shared/storage.ts'
import { EVENT_RULES, HOST_ROUTES, KANBAN_ROUTES, OPERATIONS, RELAY_ROUTES, type Lock, type OpId, type RouteRule, type Rule } from '../../shared/contract.ts'
import { Fail, Hub, isOld, makePc, Reply, world, type Handler, type Part, type Pc } from './core'
import type { Row } from './data'
import { casca } from './parts/casca'
import { compartilhar } from './parts/compartilhar'
import { capsOn, contas, shared } from './parts/contas'
import { conversa } from './parts/conversa'
import { dev } from './parts/dev'
import { energia } from './parts/energia'
import { ferramentas } from './parts/ferramentas'
import { financeiro } from './parts/financeiro'
import { quadrosGithub } from './parts/github'
import { guia } from './parts/guia'
import { instalar, useMaker } from './parts/instalar'
import { kanban, kanbans } from './parts/kanban'
import { maquina } from './parts/maquina'
import { nuvem } from './parts/nuvem'
import { beat, painel } from './parts/painel'
import { projetos } from './parts/projetos'
import { publicados } from './parts/publicados'
import { servidor } from './parts/servidor'
import { sempre } from './parts/sempre'
import { equipe } from './parts/equipe'
import { recursos } from './parts/recursos'
import { sessoes } from './parts/sessoes'
import { tela } from './parts/tela'
import { drive } from './parts/drive'
import { terminais } from './parts/terminal'

// --dist serve o build com a CSP do servidor; OTG_MOCK_DIST troca a pasta (a página de componentes de e2e/base).
const DIST = process.argv.includes('--dist')
const PORT = Number(process.env.OTG_MOCK_PORT ?? 4871)
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"

const parts: Part[] = [casca, painel, sessoes, conversa, kanbans, projetos, publicados, maquina, ferramentas, terminais, tela, contas, instalar, servidor, financeiro, nuvem, dev, energia, sempre, recursos, equipe, drive, compartilhar, quadrosGithub, guia]
/** O contrato congelado e o que veio depois dele, como no relay. */
const RELAY_TABLE: Record<string, Rule> = { ...RELAY_ROUTES, ...FINANCE_ROUTES, ...POWER_ROUTES, ...STORAGE_ROUTES, ...SHARE_ROUTES, ...GITHUB_ROUTES, ...GUIDE_ROUTES }
const merge = (pick: 'host' | 'relay') => Object.assign({}, ...parts.map(part => part[pick] ?? {})) as Record<string, Handler>
export const hostRoutes = merge('host'), relayRoutes = merge('relay')
const controls = Object.assign({}, ...parts.map(part => part.control ?? {})) as NonNullable<Part['control']>

function reset() {
  for (const pc of world.pcs.values()) { for (const stop of pc.stops.values()) stop.abort(); pc.hub.drop() }
  world.pcs = new Map([['casa', makePc('casa')], ['vps', makePc('vps')], ['notebook', makePc('notebook')], ['termux', makePc('termux', false)]])
  world.replies.clear(); world.log = []
  for (const part of parts) part.reset?.()
}
useMaker(id => makePc(id))
reset()
setInterval(beat, Number(process.env.OTG_MOCK_LIVE ?? 2000))

/** Acha a rota pela tabela do contrato: "POST uploads/:id/part" casa com "uploads/abc/part". */
function find<T>(table: Record<string, T>, method: string, path: string): { key: string; rule: T; id: string; second: string } | undefined {
  const parts = path.split('/')
  for (const [key, rule] of Object.entries(table)) {
    const [verb, pattern] = key.split(' ') as [string, string], wanted = pattern.split('/')
    if (verb !== method || wanted.length !== parts.length || !wanted.every((item, at) => item.startsWith(':') || item === parts[at])) continue
    const values = parts.filter((_, at) => wanted[at]!.startsWith(':')).map(decodeURIComponent)
    return { key, rule, id: values[0] ?? '', second: values[1] ?? '' }
  }
}
const LOCKED: Record<Lock, string> = {
  ops: 'Esta máquina não aceita operações pelo painel. Só se destrava no host.json dela.',
  terminal: 'O terminal desta máquina está travado. Só se destrava no host.json dela.',
  desktop: 'A área de trabalho desta máquina está travada. Só se destrava no host.json dela.',
  devices: 'Esta máquina não aceita aparelhos por adb. Só se libera no host.json dela.',
}
/** Quem pode, com que senha e com que trava. As frases são as do servidor; os campos dizem à tela o que oferecer. */
function allow(rule: RouteRule, body: Row, token: string, path: string, pc?: Pc, machine = '') {
  const one: Rule | undefined = 'actions' in rule ? rule.actions[body.action] : rule
  if (!one) throw new Fail(400, 'Ação inválida.')
  const old = pc ? isOld(pc) : world.oldRelay
  if (one.since && old) throw new Fail(pc ? 501 : 404, pc ? 'Esta máquina roda um OTG que ainda não tem isto. Atualize o OTG dela.' : 'Operação desconhecida.', pc ? { outdated: true } : {})
  const account = world.tokens.get(token)!.account
  if (one.account && !account) throw new Fail(403, 'Este aparelho só alcança a máquina em que foi criado. Entre com a senha do console para fazer isto.')
  const op = path === 'ops' && body.action === 'plan' ? OPERATIONS[body.op as OpId] : undefined
  const needs = op?.can ?? one.can
  // Numa rota do relay que é de uma máquina vale o que a pessoa pode nela; fora do alcance, ela não existe.
  const there = one.machine ? world.pcs.has(machine) ? capsOn(machine, !account) : [] : undefined
  if (there && !there.length) throw new Fail(404, 'Máquina indisponível.')
  if (there ? needs && !there.includes(needs) : needs && !(pc ? capsOn(pc.id, !account) : account ? shared() : ['cards.view', 'cards.comment', 'cards.create', 'cards.manage']).includes(needs)
    // O que é do relay e fala de máquina (machines.manage) vale para quem administra; o resto sai do papel.
    && !(needs === 'machines.manage' && !pc && capsOn('*', !account).includes(needs))) throw new Fail(403, 'Seu acesso não permite isto. Peça a um administrador.', { capability: needs })
  // A dos aparelhos por adb nasce fechada.
  if (one.lock && (one.lock === 'devices' || (pc?.data.locks ?? []).includes(one.lock))) throw new Fail(403, LOCKED[one.lock], { lock: one.lock })
  const at = world.elevated.get(token) ?? 0, age = Date.now() - at
  if (old) {
    // O 0.3.1 só pede a senha para o terminal e os aparelhos, com a frase dele e sem dizer elevate.
    if (at && age < 3_600_000) return
    if (path === 'terminal') throw new Fail(403, 'O terminal não está liberado para este aparelho. Confirme a senha do console para usar.')
    if (path === 'devices') throw new Fail(403, 'Confirme a senha do console para continuar.')
  } else if (one.elevate === 'fresh' ? age > 5 * 60_000 : one.elevate === 'hour' && age > 3_600_000) throw new Fail(403, one.lock === 'terminal' ? 'O terminal não está liberado para este aparelho. Confirme a senha do console para usar.' : 'Confirme a senha do console para continuar.', { elevate: true, ...(one.elevate === 'fresh' ? { fresh: true } : {}) })
}

const COOKIE = '__Host-otg'
const json = (body: Row, status = 200, keep?: string) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...(keep === undefined ? {} : { 'Set-Cookie': `${COOKIE}=${keep}; Path=/; Secure; HttpOnly; SameSite=Strict${keep ? '' : '; Max-Age=0'}` }) } })
const server = Bun.serve({
  port: PORT, hostname: '127.0.0.1', idleTimeout: 0,
  async fetch(request) {
    const url = new URL(request.url)
    const { pathname } = url, { method } = request
    const token = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
    const body: Row = ['POST', 'PATCH'].includes(method) ? await request.json().catch(() => ({})) as Row : {}
    try {
      if (pathname.startsWith('/__mock/')) return control(pathname.slice(8), body)
      const route = /^\/(?:pc\/([^/]+)\/)?v1\/(.+)$/.exec(pathname)
      if (!route) return DIST ? statics(pathname) : json({ error: 'Use o Vite para abrir o console.' }, 404)
      const path = route[2]!, wanted = route[1] ? decodeURIComponent(route[1]) : undefined
      const onRelay = wanted === undefined ? find<Rule>(RELAY_TABLE, method, path) : undefined
      if (!onRelay?.rule.open && !world.tokens.has(token)) throw new Fail(401, 'Dispositivo não pareado.')
      if (method !== 'GET' && !onRelay?.rule.open) world.log.push({ method, path: pathname, body: path.endsWith('/part') ? { index: body.index } : body })
      if (path === 'kanban/events' && wanted === undefined) { if (world.kanbanOff) throw new Fail(503, 'O Kanban ainda não foi configurado no intermediador.'); return world.boardHub.stream(url, request.signal) }
      const pc = wanted === undefined ? undefined : world.pcs.get(wanted)
      if (wanted !== undefined && pc && !capsOn(pc.id, !world.tokens.get(token)!.account).length) throw new Fail(404, 'Máquina indisponível.')
      if (wanted !== undefined && (!pc || !pc.online) && !(path === 'github' && !body.project)) throw new Fail(503, 'Máquina sem conexão.', { offline: true, since: null })
      if (pc && path === 'events') {
        const v3 = url.searchParams.get('v') === '3' && !isOld(pc)
        return pc.hub.stream(url, request.signal, item => (v3 || !EVENT_RULES[item.type]?.since) && (!item.type.startsWith('terminal') || world.elevated.has(token)))
      }
      // Entrar e sair não repetem nada: não precisam da chave. O resto que muda alguma coisa precisa.
      const key = request.headers.get('idempotency-key')
      if (method !== 'GET' && !key && !['login', 'logout', 'session', 'elevate'].includes(path) && !/^hosts\//.test(path)) throw new Fail(400, 'Falta Idempotency-Key.')
      const known = key ? world.replies.get(key) : undefined
      if (known) return json(known.body, known.status)
      let result: Row | Reply
      if (wanted !== undefined) {
        const found = find(HOST_ROUTES, method, path), handler = found && hostRoutes[found.key]
        if (!found || !handler) throw new Fail(404, 'Operação inexistente.')
        const target = pc ?? [...world.pcs.values()].find(item => item.online)!
        allow(found.rule, body, token, path, target)
        result = await handler({ pc: target, id: found.id, second: found.second, body, url, token })
      } else if (path.startsWith('kanban/')) {
        const found = find(KANBAN_ROUTES, method, path.slice(7))
        if (found && !found.rule.elevate) allow(found.rule, body, token, path)
        const answer = kanban(method, path.slice(7), body, url, token)
        result = new Reply(answer.status ?? 200, answer.body)
      } else {
        const handler = onRelay && relayRoutes[onRelay.key]
        if (!onRelay || !handler || (world.oldRelay && !/^(access|login|logout|elevate|push|hosts\/.*)$/.test(path))) throw new Fail(404, 'Operação desconhecida.')
        if (!onRelay.rule.open && !world.oldRelay) allow(onRelay.rule, body, token, path, undefined, onRelay.id)
        result = await handler({ pc: undefined as never, id: onRelay.id, second: onRelay.second, body, url, token, kept: new RegExp(COOKIE + '=([^;]+)').exec(request.headers.get('cookie') ?? '')?.[1] })
      }
      const reply = result instanceof Reply ? { status: result.status, body: result.body, keep: result.keep } : { status: 200, body: result }
      if (key) world.replies.set(key, reply)
      return json(reply.body, reply.status, 'keep' in reply ? reply.keep : undefined)
    } catch (error) {
      if (error instanceof Fail) return json({ error: error.message, ...error.extra }, error.status)
      console.error(error)
      return json({ error: 'Falha no simulador.' }, 500)
    }
  },
})
/** Os comandos dos testes, em POST /__mock/<nome>. Os daqui valem para o simulador inteiro; os outros estão na parte de cada área. */
function control(action: string, body: Row): Response {
  const pc = world.pcs.get(body.pc ?? 'casa')!
  if (action === 'reset') reset()
  else if (action === 'drop') { for (const p of world.pcs.values()) p.hub.drop(); world.boardHub.drop() }
  else if (action === 'epoch') { const old = pc.hub; pc.hub = new Hub(); old.drop() }
  else if (action === 'log') return json({ items: world.log })
  else if (controls[action]) return json(controls[action](body, pc) ?? { ok: true })
  else return json({ error: 'Controle desconhecido.' }, 404)
  return json({ ok: true })
}
async function statics(pathname: string): Promise<Response> {
  const path = normalize(pathname === '/' ? '/index.html' : decodeURIComponent(pathname))
  const file = Bun.file(join(process.env.OTG_MOCK_DIST ?? join(import.meta.dir, '..', 'dist'), path))
  if (path.includes('..') || !await file.exists()) return new Response('Não encontrado', { status: 404 })
  return new Response(file, { headers: { 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' } })
}
console.log('Simulador em ' + server.url + (DIST ? ' servindo dist com a CSP do servidor' : ''))
