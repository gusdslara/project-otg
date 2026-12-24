import { QueryClient } from '@tanstack/react-query'
import { unsubscribePush } from '@/features/shell/push'
import { onUnauthorized, request } from '@/lib/api'
import { native, nativeSession, tell } from '@/lib/native'
import { createStore, drafts } from '@/lib/store'
import type { Device } from '@/lib/types'
import { HostLive, KanbanLive } from '@/live/live'
import { clearVault, hasVault, saveVault, unlockVault } from './vault'

export const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: true, networkMode: 'always' }, mutations: { networkMode: 'always' } },
})

export interface Access { ready: boolean; passwordLogin: boolean; devices: Device[]; adding: boolean; locked: boolean; notice?: string }
export const access = createStore<Access>({ ready: false, passwordLogin: false, devices: [], adding: false, locked: false })

const lives = new Map<string, HostLive>()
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
  for (const device of devices) if (!lives.has(device.id)) lives.set(device.id, new HostLive(device, queryClient))
  const first = devices[0]
  // A credencial do quadro é a do primeiro PC: se ela muda (o app trocou o token em uso), a conexão é refeita.
  if (!first || first.token !== kanbanToken) { kanban?.close(); kanban = first && new KanbanLive(first, queryClient); kanbanToken = first?.token ?? '' }
  access.set(current => ({ ...current, devices, adding: false, notice: undefined }))
}

/** No app Android as credenciais vêm da ponte. */
function fromApp() {
  const pcs = nativeSession()?.pcs ?? []
  if (pcs.length || access.get().devices.length) setDevices(pcs.map(pc => ({ ...pc, name: pc.name || pc.id })))
  access.set(current => ({ ...current, ready: true, notice: pcs.length ? undefined : 'Nenhum PC pareado neste celular. Pareie um PC nos ajustes do app.' }))
}

export async function loadAccess() {
  if (native()) {
    fromApp()
    // Quando um PC é pareado, removido ou ganha token novo, o app chama isto e o console troca em uso, sem recarregar a página.
    window.otgSession = fromApp
    return
  }
  const response = await fetch('/v1/access').catch(() => undefined)
  const body = response?.ok ? await response.json().catch(() => ({})) as { passwordLogin?: boolean } : {}
  access.set(current => ({ ...current, ready: true, passwordLogin: body.passwordLogin === true, locked: hasVault(), notice: response ? undefined : 'Sem conexão com o OTG. Verifique a rede e tente de novo.' }))
}

export async function login(password: string) {
  const response = await fetch('/v1/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) })
    .catch(() => { throw new Error('Sem conexão com o OTG.') })
  const result = await response.json().catch(() => ({})) as { token?: string; error?: string; machines?: { id: string; name?: string; online: boolean }[] }
  if (!response.ok || !result.token) throw new Error(result.error || 'Falha ao entrar')
  const token = result.token
  const devices = (result.machines ?? []).map(m => ({ id: m.id, name: m.name ?? m.id, prefix: '/pc/' + encodeURIComponent(m.id), token, online: m.online }))
  if (!devices.length) throw new Error('Nenhum PC cadastrado na VPS.')
  setDevices(devices)
}

export async function unlock(password: string) {
  const devices = await unlockVault(password)
  setDevices(devices.map(d => ({ ...d, id: deviceId(d.prefix) })))
}

export async function pair(input: { direct: boolean; machine: string; code: string; password: string }) {
  const devices = access.get().devices
  const prefix = input.direct ? '' : '/pc/' + encodeURIComponent(input.machine)
  if (devices.some(d => d.prefix === prefix)) throw new Error('Este PC já está pareado.')
  const result = await request<{ token: string; machine: { name: string } }>({ prefix, token: '' }, 'pair', { code: input.code, name: 'Navegador' })
  const next = [...devices, { id: deviceId(prefix), prefix, token: result.token, name: result.machine.name }]
  await saveVault(next, input.password)
  setDevices(next)
}

export async function unpair(device: Device) {
  await request(device, 'revoke', {})
  const next = access.get().devices.filter(d => d.id !== device.id)
  // Sem nenhum PC este navegador saiu da conta: os rascunhos das conversas vão junto.
  if (!next.length) { clearVault(); drafts.clear(); location.reload(); return }
  await saveVault(next)
  setDevices(next)
}

export async function logout() {
  const token = access.get().devices[0]?.token
  // Quem saiu não recebe mais avisos neste navegador.
  await unsubscribePush(access.get().devices[0])
  if (token) await fetch('/v1/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }).catch(() => {})
  drafts.clear()
  location.reload()
}

onUnauthorized(device => {
  if (native()) { const id = access.get().devices.find(d => d.token === device.token)?.id; if (id) tell('expired', id); return }
  const current = access.get()
  if (!current.passwordLogin || !current.devices.some(d => d.token === device.token)) return
  setDevices([])
  queryClient.clear()
  access.set(state => ({ ...state, notice: 'Sessão expirada. Entre novamente.' }))
})

function nudge() { for (const live of lives.values()) live.nudge(); kanban?.nudge() }
window.addEventListener('online', nudge)
document.addEventListener('visibilitychange', () => { if (!document.hidden) nudge() })
