import { QueryClient } from '@tanstack/react-query'
import { unsubscribePush } from '@/features/shell/push'
import { ApiError, deadline, onUnauthorized, request, sessionExpired } from '@/lib/api'
import { native, nativeSession, tell } from '@/lib/native'
import { tr, msg } from '@/lib/i18n'
import { createStore, drafts, saved } from '@/lib/store'
import { uuid } from '@/lib/utils'
import type { Language, LoginReply, Machine, RelayReply, Role } from '@/lib/contract'
import type { Device } from '@/lib/types'
import { HostLive, KanbanLive } from '@/live/live'
import { machinesKey } from '@/live/machines'
import { clearVault, hasVault, saveVault, unlockVault } from './vault'

const newClient = () => new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: true, networkMode: 'always' }, mutations: { networkMode: 'always' } },
})
/** A memória do que foi lido. Quem a usa fora do React lê sempre a de agora: o tutorial empresta outra (lend) enquanto mostra os exemplos. */
export let queryClient = newClient()
/** A memória em uso, para a raiz da tela: quando ela muda, a tela inteira é montada de novo sobre a outra. */
export const memory = createStore({ client: queryClient, turn: 0 })

export interface Access {
  ready: boolean; passwordLogin: boolean; devices: Device[]; adding: boolean; locked: boolean
  /** Aviso da tela de entrada, em português: a tela traduz. lost: foi por falta de conexão, então vale tentar de novo. */
  notice?: string; lost?: boolean
  /** Quem entrou, como o login respondeu: o menu já nasce certo, antes de GET me. */
  user?: { name: string; role: Role }
  /** O relay tem contas. setup: falta ativar a primeira. email: se o login pede o e-mail ou usuário; escondido quando só há o dono que veio da versão sem contas. */
  accounts?: boolean; setup?: boolean; email?: 'hidden' | 'optional' | 'required'
  /** Entrou, e falta um passo antes do console: oferecer o segundo fator na conta que acabou de nascer, ou alcançar a primeira máquina. */
  waiting?: { device: Device; user: { name: string; role: Role }; devices: Device[]; step: 'factor' | 'machine' }
}
const EXPIRED = msg('Sessão expirada. Entre novamente.')
export const access = createStore<Access>({ ready: false, passwordLogin: false, devices: [], adding: false, locked: false })

/** Alguém já abriu o console nesta página, então a memória dela tem coisas dessa pessoa. */
let opened = false
/** Guarda, só enquanto a página recarrega, o login de quem entrou no lugar de outra pessoa. */
const HANDOVER = 'otg-handover'
/** Quem saiu sem conexão: o cookie do login não se apaga daqui, então a próxima abertura encerra em vez de retomar. */
const LEFT = 'otg-left'

let lives = new Map<string, HostLive>()
let kanban: KanbanLive | undefined
let kanbanToken = ''
export const liveFor = (pc: string) => lives.get(pc)
export const kanbanLive = () => kanban
export const kanbanDevice = () => access.get().devices[0]

export const deviceId = (prefix: string) => { const match = /^\/pc\/([^/]+)/.exec(prefix); return match ? decodeURIComponent(match[1]!) : 'local' }

function setDevices(devices: Device[]) {
  for (const [id, live] of lives) {
    if (devices.some(d => d.id === id && d.token === live.device.token)) continue
    live.close(); lives.delete(id)
    queryClient.removeQueries({ queryKey: ['inventory', id] })
    queryClient.removeQueries({ queryKey: ['session', id] })
  }
  if (devices.length) opened = true
  for (const device of devices) if (!lives.has(device.id)) lives.set(device.id, new HostLive(device, queryClient))
  const first = devices[0]
  // A credencial do quadro é a da primeira máquina: se ela muda (o app trocou o token em uso), a conexão é refeita.
  if (!first || first.token !== kanbanToken) { kanban?.close(); kanban = first && new KanbanLive(first, queryClient); kanbanToken = first?.token ?? '' }
  access.set(current => ({ ...current, devices, adding: false, notice: undefined }))
}

/**
 * Empresta a tela ao tutorial: as máquinas dadas entram no lugar das de verdade, com uma memória só delas, e nada do que já foi lido se mistura.
 * As conexões de verdade continuam de pé por trás. Devolve a função que desfaz tudo; o que o exemplo leu some com a memória dele.
 */
let giveBack: (() => void) | undefined
export function lend(devices: Device[]): () => void {
  giveBack?.()
  const real = { client: queryClient, lives, kanban, kanbanToken, devices: access.get().devices }
  const own = queryClient = newClient()
  lives = new Map(); kanban = undefined; kanbanToken = ''
  setDevices(devices)
  memory.set(({ turn }) => ({ client: own, turn: turn + 1 }))
  lent = real.devices
  return giveBack = () => {
    if (queryClient !== own) return
    giveBack = lent = undefined
    for (const live of lives.values()) live.close()
    kanban?.close(); own.clear()
    queryClient = real.client; lives = real.lives; kanban = real.kanban; kanbanToken = real.kanbanToken
    access.set(current => ({ ...current, devices: real.devices }))
    memory.set(({ turn }) => ({ client: real.client, turn: turn + 1 }))
    // Uma credencial que venceu enquanto isso parou de tentar sozinha: a tela de entrada volta agora.
    const ended = [...lives.values()].find(live => live.status.get().link === 'unauthorized')
    if (ended) sessionExpired(ended.device); else nudge()
  }
}
/** As máquinas de verdade, também com as de exemplo na tela. */
let lent: Device[] | undefined
export const ownDevices = () => lent ?? access.get().devices

/** No app Android as credenciais vêm da ponte. */
function fromApp() {
  giveBack?.()
  const pcs = nativeSession()?.pcs ?? []
  if (pcs.length || access.get().devices.length) setDevices(pcs.map(pc => ({ ...pc, name: pc.name || pc.id })))
  access.set(current => ({ ...current, ready: true, notice: pcs.length ? undefined : msg('Nenhuma máquina pareada neste celular. Pareie uma nos ajustes do app.') }))
}

export async function loadAccess() {
  if (native()) {
    fromApp()
    // Quando uma máquina é pareada, removida ou ganha token novo, o app chama isto e o console troca em uso, sem recarregar a página.
    window.otgSession = fromApp
    return
  }
  const next = handedOver()
  const [response, back] = await Promise.all([fetch('/v1/access').catch(() => undefined), next ? undefined : resume()])
  const body = response?.ok ? await response.json().catch(() => ({})) as Partial<RelayReply['GET access']> : {}
  // Junto do resto: a tela de entrada não pisca para quem já tinha entrado.
  if (back?.token) enter(back)
  access.set(current => ({ ...current, ready: true, passwordLogin: body.passwordLogin === true, accounts: body.accounts === true, setup: body.setup === true, email: body.email, locked: hasVault(), lost: !response, notice: !response ? msg('Sem conexão com o OTG. Verifique a rede e tente de novo.') : back?.expired ? EXPIRED : undefined }))
  if (next) enter(next.reply, next.fresh)
}
/** Atualizar a página não pede a senha de novo: o cookie, que nenhum script lê, diz ao servidor quem entrou, e ele responde como no login. */
async function resume(): Promise<RelayReply['POST session'] | undefined> {
  // Quem abre um convite ou a ativação veio criar outra senha, e não continuar de onde este navegador estava.
  if (/^#\/(ativar|convite)\//.test(location.hash)) return
  const end = saved.get(LEFT) !== null, limit = deadline(10_000)
  try {
    const response = await fetch('/v1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(end ? { end } : {}), signal: limit.signal })
    if (!response.ok) return
    if (end) saved.remove(LEFT)
    return await response.json() as RelayReply['POST session']
  } catch { return } finally { limit.release() }
}
function handedOver() {
  try {
    const text = sessionStorage.getItem(HANDOVER)
    sessionStorage.removeItem(HANDOVER)
    return text ? JSON.parse(text) as { reply: Partial<LoginReply>; fresh: boolean } : undefined
  } catch { return undefined }
}

/** Uma máquina cadastrada ou removida depois do login entra e sai da lista sem entrar de novo. Só vale para quem entrou com a senha: a credencial dele é uma só. */
export function syncDevices(machines: Machine[]) {
  const { devices, passwordLogin } = access.get()
  const token = devices[0]?.token
  if (!passwordLogin || !token || devices.some(device => device.token !== token) || !machines.length) return
  const next = machines.map(machine => devices.find(device => device.id === machine.id) ?? { id: machine.id, name: machine.name, prefix: '/pc/' + encodeURIComponent(machine.id), token, online: machine.state === 'online' })
  if (next.length === devices.length && next.every(device => devices.includes(device))) return
  // A consulta das máquinas tem uma chave por conjunto delas. Sem isto, a chave nova traria uma lista guardada de antes, que desfaria esta troca, sem fim.
  queryClient.setQueryData([...machinesKey, next.map(device => device.id).join()], machines)
  setDevices(next)
}

/** As rotas de quem ainda não entrou. Um código de segundo fator pedido volta como ApiError com needsCode. */
async function open<T>(path: string, body: object): Promise<T> {
  const response = await fetch('/v1/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': uuid() }, body: JSON.stringify(body) })
    .catch(() => { throw new Error(tr('Sem conexão com o OTG.')) })
  const result = await response.json().catch(() => ({})) as T & { error?: string }
  if (!response.ok) throw new ApiError(result.error || msg('Falha ao entrar'), response.status, result as Record<string, unknown>)
  return result
}
const toDevice = (token: string, { id, name, online }: { id: string; name?: string; online: boolean }): Device => ({ id, name: name ?? id, prefix: '/pc/' + encodeURIComponent(id), token, online })
/** Com máquina, abre o console. Sem nenhuma, a credencial espera em waiting, e a tela de entrada diz o próximo passo. */
function enter(reply: Partial<LoginReply>, fresh = false) {
  const { token, user } = reply
  if (!token) throw new Error(tr('Falha ao entrar'))
  saved.remove(LEFT)
  const devices = (reply.machines ?? []).map(machine => toDevice(token, machine))
  // Um relay 0.3.1 não tem contas nem cadastro pela tela: sem máquina não há o que abrir.
  if (!user) { if (!devices.length) throw new Error(tr('Nenhuma máquina cadastrada.')); setDevices(devices); return }
  // O que outra pessoa escreveu já foi apagado; o que ela tinha aberto está na memória, e só sai com a página.
  if (drafts.own(user.id) && opened) {
    try {
      sessionStorage.setItem(HANDOVER, JSON.stringify({ reply, fresh }))
      location.hash = '#/'
      location.reload()
      return
    } catch { /* sem armazenamento não há rascunho de aba, e entra assim mesmo */ }
  }
  access.set(current => ({ ...current, user, setup: false, notice: undefined, waiting: fresh || !devices.length ? { device: { id: '', name: '', prefix: '', token }, user, devices, step: fresh ? 'factor' : 'machine' } : undefined }))
  if (!fresh && devices.length) setDevices(devices)
}
/** Depois do segundo fator, ligado ou deixado para depois. */
export function goOn() {
  const { waiting } = access.get()
  if (!waiting) return
  if (!waiting.devices.length) { access.set(current => ({ ...current, waiting: { ...waiting, step: 'machine' } })); return }
  access.set(current => ({ ...current, waiting: undefined }))
  setDevices(waiting.devices)
}
/** A primeira máquina conectou, ou um administrador deu acesso a uma. */
export function arrive(machines: Machine[]) {
  const { waiting } = access.get()
  if (!waiting || !machines.length) return
  access.set(current => ({ ...current, waiting: undefined }))
  setDevices(machines.map(machine => toDevice(waiting.device.token, { id: machine.id, name: machine.name, online: machine.state === 'online' })))
}
export const login = async (password: string, more: { email?: string; code?: string } = {}) => enter(await open<LoginReply>('login', { password, ...more }))
/** A primeira conta: administra tudo, e nasce com o código que o servidor mostrou a quem instalou. */
export const activate = async (input: { code: string; organization: string; name: string; email: string; password: string; language: Language }) => enter(await open<LoginReply>('setup', input), true)
export const readInvite = (token: string) => open<{ name: string; email: string | null }>('invite', { token })
/** Aceita o convite. Falso: a senha mudou, mas a conta tem segundo fator, e quem entra passa pelo login. */
export async function acceptInvite(token: string, password: string, language: Language): Promise<boolean> {
  const reply = await open<Partial<LoginReply>>('invite', { token, password, language })
  if (!reply.token) return false
  enter(reply, true)
  return true
}

export async function unlock(password: string) {
  const devices = await unlockVault(password)
  setDevices(devices.map(d => ({ ...d, id: deviceId(d.prefix) })))
}

export async function pair(input: { direct: boolean; machine: string; code: string; password: string }) {
  const devices = access.get().devices
  const prefix = input.direct ? '' : '/pc/' + encodeURIComponent(input.machine)
  if (devices.some(d => d.prefix === prefix)) throw new Error(tr('Esta máquina já está pareada.'))
  const result = await request<{ token: string; machine: { name: string } }>({ prefix, token: '' }, 'pair', { code: input.code, name: 'Navegador' })
  const next = [...devices, { id: deviceId(prefix), prefix, token: result.token, name: result.machine.name }]
  await saveVault(next, input.password)
  setDevices(next)
}

export async function unpair(device: Device) {
  await request(device, 'revoke', {})
  const next = access.get().devices.filter(d => d.id !== device.id)
  // Sem nenhuma máquina este navegador saiu da conta: os rascunhos das conversas vão junto.
  if (!next.length) { clearVault(); drafts.clear(); location.reload(); return }
  await saveVault(next)
  setDevices(next)
}

export async function logout() {
  const token = (access.get().devices[0] ?? access.get().waiting?.device)?.token
  // Quem saiu não recebe mais avisos neste navegador.
  await unsubscribePush(access.get().devices[0])
  const gone = token && await fetch('/v1/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }).then(response => response.ok, () => false)
  if (token && !gone) saved.set(LEFT, '1')
  drafts.clear()
  location.reload()
}

onUnauthorized(device => {
  if (native()) { const id = access.get().devices.find(d => d.token === device.token)?.id; if (id) tell('expired', id); return }
  const current = access.get()
  if (!current.passwordLogin || ![...current.devices, ...current.waiting ? [current.waiting.device] : []].some(d => d.token === device.token)) return
  setDevices([])
  queryClient.clear()
  access.set(state => ({ ...state, waiting: undefined, notice: EXPIRED }))
})

function nudge() { for (const live of lives.values()) live.nudge(); kanban?.nudge() }
window.addEventListener('online', nudge)
document.addEventListener('visibilitychange', () => { if (!document.hidden) nudge() })
