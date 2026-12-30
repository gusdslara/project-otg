import { useQuery } from '@tanstack/react-query'
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { access, liveFor } from '@/features/auth/access'
import { ApiError, rootRequest } from '@/lib/api'
import { CAPABILITIES, ROLES, type Capability, type Machine, type MachineRole, type Me, type Metrics, type ProjectUsage, type RelayReply, type Role } from '@/lib/contract'
import { createStore, useStore, type Store } from '@/lib/store'
import type { Device, Inventory } from '@/lib/types'
import { inventoryQuery, useDevices, useFleet, usePcStatus } from './hooks'
import { GONE, type PcStatus } from './live'

/**
 * As máquinas como a tela as mostra. Junta o que o relay conta (GET machines: também as desligadas e as que esperam o OTG),
 * o que cada host diz no inventário e se a conexão está de pé. Um relay 0.3.1 não tem GET machines: fica o inventário, com o dono podendo tudo.
 */
export interface MachineView extends Machine {
  /** O host é anterior à v3: não mede nem opera; a tela oferece atualizar. */
  outdated: boolean
}
export type Usage = Pick<ProjectUsage, 'cpu' | 'ram' | 'net'>
/** O último machine.live de cada máquina. */
export interface LiveMetrics { metrics: Metrics; projects?: Record<string, Usage> }

const legacy = (error: unknown) => error instanceof ApiError && [404, 405, 501].includes(error.status)
/** Uma credencial de login vale para todas as máquinas; aparelho pareado tem uma por máquina. */
export const credentials = (devices: Device[]) => [...new Map(devices.map(device => [device.token, device])).values()]

export const machinesKey = ['machines'] as const
export function machinesQuery(devices: Device[]) {
  return {
    queryKey: [...machinesKey, devices.map(device => device.id).join()],
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<Machine[] | null> => {
      const lists = await Promise.all(credentials(devices).map(async device => {
        // 401 aqui não derruba o login: quem decide isso é o fluxo de eventos.
        const found = await rootRequest<RelayReply['GET machines']>(device, 'machines', undefined, { signal, keepSession: true }).catch((error: unknown) => { if (legacy(error)) return null; throw error })
        for (const item of found?.items ?? []) if (item.state === 'offline') liveFor(item.id)?.doubt()
        // No acesso direto o aparelho se chama "local" e a máquina tem o nome dela.
        return found && (device.prefix === '' && found.items.length === 1 ? [{ ...found.items[0]!, id: device.id }] : found.items)
      }))
      return lists.every(list => list === null) ? null : lists.flatMap(list => list ?? [])
    },
    staleTime: 15_000, retry: false,
  }
}

const order: Record<MachineRole, number> = { dev: 0, deploy: 1, other: 2, phone: 3 }
export const byRole = (a: Pick<Machine, 'role' | 'name'>, b: Pick<Machine, 'role' | 'name'>) => (order[a.role] ?? 2) - (order[b.role] ?? 2) || a.name.localeCompare(b.name)

/** As conectadas primeiro, para ficarem juntas no topo; entre iguais, a ordem dos papéis. */
export const byReach = (a: Pick<MachineView, 'role' | 'name' | 'state'>, b: Pick<MachineView, 'role' | 'name' | 'state'>) => Number(a.state !== 'online') - Number(b.state !== 'online') || byRole(a, b)

export function machineView(id: string, sources: { /** A lista inteira do relay; null quando ele é anterior à v3. */ all?: Machine[] | null; device?: Device; inventory?: Inventory; status?: PcStatus }): MachineView {
  const { all, device, inventory, status } = sources
  const listed = all?.find(item => item.id === id)
  const own = inventory?.machine
  // Só o relay 0.3.1 não diz o que a pessoa pode. Numa lista que veio sem esta máquina, a resposta é: nada.
  const can = listed?.can ?? (all ? [] : CAPABILITIES.slice())
  // O fluxo de eventos fica de pé no relay mesmo com a máquina fora: vale a leitura que voltou sem ela.
  const alive = status?.error !== GONE && (status?.link === 'live' || (Boolean(inventory) && !status?.error))
  const down = Boolean(status?.error) || status?.link === 'offline'
  // A conexão daqui vale mais que o que o relay contou por último.
  const state = listed?.state === 'waiting' && !alive ? 'waiting' : alive ? 'online' : down ? 'offline' : listed?.state ?? (device?.online === false ? 'offline' : 'online')
  const seen = can.includes('machines.view')
  return {
    ...listed, id, can, state, name: listed?.name ?? own?.name ?? device?.name ?? id, role: listed?.role ?? own?.role ?? 'other', icon: listed?.icon ?? own?.icon, seenAt: listed?.seenAt ?? null,
    user: seen ? listed?.user ?? own?.user : undefined, address: seen ? listed?.address ?? own?.address : undefined,
    os: listed?.os ?? own?.os, limits: listed?.limits ?? own?.limits, features: own?.features ?? listed?.features, otg: listed?.otg ?? own?.otg, cores: listed?.cores ?? own?.cores, bootedAt: listed?.bootedAt ?? own?.bootedAt,
    outdated: Boolean(inventory) && (inventory!.protocol ?? 0) < 3,
  }
}

/** Uma máquina, para um cartão: só lê o que já está em memória, sem abrir consulta nova por cartão. */
export function useMachine(id: string): MachineView {
  const devices = useDevices()
  const device = devices.find(item => item.id === id)
  const { data: listed } = useQuery({ ...machinesQuery(devices), enabled: false })
  const { data: inventory } = useQuery({ ...inventoryQuery(device ?? { id, name: id, prefix: '', token: '' }), enabled: false, refetchInterval: false as const })
  const status = usePcStatus(id)
  return useMemo(() => machineView(id, { all: listed, device, inventory, status: device ? status : undefined }), [id, listed, device, inventory, status])
}

/** O estado da conexão de várias máquinas de uma vez; o texto muda só quando alguma muda. */
function useLinks(devices: Device[]): string {
  const subscribe = useCallback((listener: () => void) => {
    const stops = devices.map(device => liveFor(device.id)?.status.subscribe(listener))
    return () => { for (const stop of stops) stop?.() }
  }, [devices])
  return useSyncExternalStore(subscribe, () => JSON.stringify(devices.map(device => { const status = liveFor(device.id)?.status.get(); return status ? [status.link, status.error ?? ''] : null })))
}
export interface Machines {
  /** As conectadas primeiro; depois Desenvolvimento, Deploy, Outras, Celular; dentro do papel, por nome. */
  machines: MachineView[]
  /** Ainda sem a lista do relay e sem nenhum inventário. */
  loading: boolean
  /** O que o relay respondeu; null quando ele é anterior à v3. */
  listed?: Machine[] | null
}
/** Todas as máquinas: as que este navegador alcança e as que o relay cadastrou e ainda não têm conexão. */
export function useMachines(): Machines {
  const devices = useDevices()
  const { inventories, loading } = useFleet(true)
  const { data: listed, isPending } = useQuery({ ...machinesQuery(devices), enabled: devices.length > 0, refetchInterval: 30_000 })
  const links = useLinks(devices)
  return useMemo(() => {
    const known = JSON.parse(links) as ([PcStatus['link'], string] | null)[]
    const ids = [...new Set([...devices.map(device => device.id), ...(listed ?? []).map(item => item.id)])]
    const machines = ids.map(id => {
      const index = devices.findIndex(device => device.id === id), link = known[index]
      return machineView(id, { all: listed, device: devices[index], inventory: inventories.get(id), status: link ? { link: link[0], error: link[1] || undefined, lastSync: 0 } : undefined })
    }).sort(byReach)
    return { machines, listed, loading: isPending && loading && !inventories.size }
  }, [devices, inventories, listed, links, isPending, loading])
}

const quiet: Store<LiveMetrics | undefined> = createStore<LiveMetrics | undefined>(undefined)
/** As medidas do momento; sem elas, as últimas que o relay guardou. */
export function useMetrics(machine: Pick<Machine, 'id' | 'metrics'>): Metrics | undefined {
  const live = useStore(liveFor(machine.id)?.live ?? quiet)
  return live?.metrics ?? machine.metrics
}
export const useProjectUsage = (pc: string) => useStore(liveFor(pc)?.live ?? quiet)?.projects

// ---------- quem está usando ----------

/** O que a pessoa pode fora das máquinas, ou numa delas. Só esconde e desliga botões: quem decide é o servidor, a cada pedido. */
export interface Person {
  /** Falta com um relay 0.3.1 ou no acesso sem conta: é o dono. */
  me?: Me
  name?: string; role?: Role
  /** Na máquina dada; sem máquina, no quadro, nas pessoas e no registro. */
  can(capability: Capability, machine?: string): boolean
  /** O papel dela pode chegar a ter isto, em alguma máquina ou por concessão. Falso: o item nem aparece no menu. */
  may(capability: Capability): boolean
}
export function personOf(me: Me | null | undefined, known?: { name: string; role: Role }): Person {
  const role = me?.user.role ?? known?.role
  if (!role) return { can: () => true, may: () => true }
  const rule = ROLES[role]
  const reach = new Set<Capability>([...rule.can, ...rule.grantable, ...(me?.can ?? []), ...(me?.machines.flatMap(machine => machine.can) ?? [])])
  return {
    me: me ?? undefined, name: me?.user.name ?? known?.name, role, may: capability => reach.has(capability),
    can: (capability, machine) => me ? machine ? Boolean((me.machines.find(item => item.id === machine) ?? (machine === 'local' ? me.machines[0] : undefined))?.can.includes(capability)) : me.can.includes(capability) : rule.can.includes(capability),
  }
}
export function meQuery(device: Device | undefined) {
  return {
    queryKey: ['me', device?.id ?? '-'], enabled: Boolean(device), staleTime: 60_000, retry: false,
    queryFn: ({ signal }: { signal: AbortSignal }) => rootRequest<Me>(device!, 'me', undefined, { signal, keepSession: true }).then(me => me.user ? me : null).catch((error: unknown) => { if (legacy(error)) return null; throw error }),
  }
}
export function usePerson(): Person {
  const state = useStore(access)
  const { data } = useQuery(meQuery(state.devices[0]))
  return useMemo(() => personOf(data, state.user), [data, state.user])
}
