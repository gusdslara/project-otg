import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'
import { access, liveFor } from '@/features/auth/access'
import { missingLists, pcCapability, voicePc } from '@/lib/agents'
import { request } from '@/lib/api'
import { tr } from '@/lib/i18n'
import { commonNames } from '@/lib/sameProject'
import { createStore, useStore, type Store } from '@/lib/store'
import type { Device, Inventory, Pending, Project, Session, SessionDetail } from '@/lib/types'
import { GENERAL_PROJECT, keys, type PcStatus } from './live'
import { normalizeDetail, prependOlder } from './reduce'

export const useDevices = () => useStore(access).devices
export const useDevice = (pc: string | undefined) => useDevices().find(device => device.id === pc)

const none: Store<PcStatus> = createStore<PcStatus>({ link: 'offline', lastSync: 0 })
export const usePcStatus = (pc: string | undefined) => useStore((pc && liveFor(pc)?.status) || none)

export interface Row extends Session { pc: string; pcName: string }
export interface PendingRow extends Pending { pc: string; row?: Row }
export interface ProjectRow extends Project { pc: string; pcName: string }
export interface Fleet {
  devices: Device[]; inventories: Map<string, Inventory>; offline: Set<string>
  sessions: Row[]; pending: PendingRow[]; projects: ProjectRow[]; loading: boolean
  /** Sessões que existem nas máquinas mas ficaram fora da lista (limite de 500 por máquina). */
  hidden: number
}

export function inventoryQuery(device: Device) {
  return {
    queryKey: keys.inventory(device.id),
    queryFn: ({ signal }: { signal: AbortSignal }) => liveFor(device.id)!.fetchInventory(signal),
    // Quem lê de novo uma máquina que não respondeu é o intervalo abaixo. Se cada parte da tela que aparece lesse outra vez, uma máquina desligada viraria um pedido atrás do outro.
    staleTime: 10_000, retry: false, retryOnMount: false,
    refetchInterval: (query: { state: { data?: Inventory; error: unknown } }) => {
      if (query.state.error) return 5000
      const data = query.state.data
      // A lista de modelos que a máquina está buscando aparece assim que chega, sem esperar a leitura de um minuto.
      const lists = missingLists(data)
      if (lists && !document.hidden) return lists === 'asking' ? 3000 : 20_000
      if (liveFor(device.id)?.status.get().link === 'live') return 60_000
      const active = data && (data.pending.length > 0 || data.sessions.some(s => s.activity || s.status === 'em execução' || s.live === 'busy'))
      return document.hidden ? 15_000 : active ? 2500 : 5000
    },
  }
}

export const pcFilter = createStore<string>('')

/** Todas as máquinas juntas, já com o filtro escolhido na barra lateral. */
export function useFleet(all = false): Fleet {
  const devices = useDevices()
  const chosen = useStore(pcFilter)
  const filter = all ? '' : chosen
  const combine = useCallback((results: { data?: Inventory; error: unknown; isPending: boolean; errorUpdateCount: number }[]): Fleet => {
    const inventories = new Map<string, Inventory>()
    const offline = new Set<string>()
    const sessions: Row[] = [], pending: PendingRow[] = [], projects: ProjectRow[] = []
    let loading = false
    let hidden = 0
    devices.forEach((device, index) => {
      const result = results[index]
      if (!result) return
      // Sem nada guardado, a leitura seguinte apaga o erro da anterior: enquanto ela não responde, a máquina continua fora, e não "carregando".
      const failed = Boolean(result.error) || (result.isPending && result.errorUpdateCount > 0)
      if (failed) offline.add(device.id)
      if (result.data) inventories.set(device.id, result.data)
      if (filter && filter !== device.id) return
      if (result.isPending && !failed) loading = true
      if (!result.data) return
      const pcName = result.data.machine.name
      const byId = new Map<string, Row>()
      for (const session of result.data.sessions) { const row = { ...session, pc: device.id, pcName }; byId.set(row.id, row); sessions.push(row) }
      for (const item of result.data.pending) pending.push({ ...item, pc: device.id, row: byId.get(item.session) })
      for (const project of result.data.projects) projects.push({ ...project, pc: device.id, pcName })
      hidden += Math.max(0, (result.data.sessionsTotal ?? 0) - result.data.sessions.length)
    })
    const names = commonNames(inventories)
    for (const project of projects) project.name = names[project.pc + '|' + project.id] ?? project.name
    sessions.sort((a, b) => Number(b.updated ?? 0) - Number(a.updated ?? 0))
    return { devices, inventories, offline, sessions, pending, projects, loading, hidden }
  }, [devices, filter])
  return useQueries({ queries: devices.map(inventoryQuery), combine })
}

export function useInventory(pc: string | undefined) {
  const device = useDevice(pc)
  return useQuery({ ...inventoryQuery(device ?? { id: '-', name: '', prefix: '', token: '' }), enabled: Boolean(device) })
}

export function useSessionDetail(pc: string, id: string) {
  const device = useDevice(pc)
  return useQuery<SessionDetail>({
    queryKey: keys.session(pc, id), enabled: Boolean(device), retry: false, staleTime: 5000, gcTime: 120_000,
    queryFn: ({ signal }) => liveFor(pc)!.fetchSession(id, signal),
    refetchInterval: query => {
      const data = query.state.data
      if (!data) return query.state.error ? 5000 : false
      const running = data.running || data.pending.length > 0
      // Sessões abertas no terminal não passam pelo OTG, então só a releitura mostra o que mudou nelas.
      if (data.session.external) return data.session.live === 'busy' ? 3000 : 8000
      if (liveFor(pc)?.status.get().link === 'live') return running ? 30_000 : false
      return running ? 1200 : 5000
    },
  })
}

export function useOlderMessages(pc: string, id: string) {
  const device = useDevice(pc)
  const queries = useQueryClient()
  return useCallback(async () => {
    const before = queries.getQueryData<SessionDetail>(keys.session(pc, id))?.before
    if (!device || before === null || before === undefined) return
    const page = normalizeDetail(await request<SessionDetail>(device, 'sessions/' + encodeURIComponent(id) + '?full=1&before=' + before))
    queries.setQueryData<SessionDetail>(keys.session(pc, id), current => current && prependOlder(current, page))
  }, [device, id, pc, queries])
}

/**
 * Máquina que transcreve um ditado: a da conversa quando ela está ligada; senão (comentário de card, comando) o primeiro
 * ligado com a transcrição pronta. Passe o resultado ao <MicButton>.
 */
export function useVoicePc(preferred?: string) {
  const fleet = useFleet(true)
  return voicePc(fleet.devices.filter(device => fleet.inventories.has(device.id) && !fleet.offline.has(device.id)), id => fleet.inventories.get(id), preferred)
}

/**
 * Quem ouve e quem fala numa conversa por voz: a máquina da conversa quando ela sabe, ou outra ligada. ears ausente vem com o motivo.
 * Só valem as que têm a conversa por voz (settings.effective.speech existe, mesmo nulo): uma antiga não conhece o pedido.
 */
export function useSpokenPcs(preferred: string): { ears?: Device; mouth?: Device; reason: string } {
  const fleet = useFleet(true), of = (id: string) => fleet.inventories.get(id)
  const able = fleet.devices.filter(device => !fleet.offline.has(device.id) && of(device.id)?.settings?.effective?.speech !== undefined).sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred))
  const ears = able.find(device => pcCapability(of(device.id), 'transcription').ready)
  return { ears, mouth: able.find(device => of(device.id)?.settings?.effective?.speech === 'local'), reason: ears ? '' : able.length ? pcCapability(of(able[0]!.id), 'transcription').reason ?? '' : tr('Atualize o OTG nesta máquina para conversar por voz.') }
}

/** De qual conversa esta saiu, para as listas dizerem o parentesco. Nada quando a mãe não está mais entre as conversas da máquina. */
export function useParentTitle(pc: string, parent: string | null | undefined): string | undefined {
  const { data } = useInventory(pc)
  return parent ? data?.sessions.find(item => item.id === parent)?.title : undefined
}
/** Só o que muda de nome, e em objeto simples: quem mostra um projeto não é redesenhado a cada leitura de uma máquina. */
const namesOf = (results: { data?: Inventory }[], devices: Device[]) => commonNames(results.flatMap(({ data }, index) => data ? [[devices[index]!.id, data] as const] : []))
export function useProjectName(pc: string) {
  const devices = useDevices()
  const { data } = useInventory(pc)
  const combine = useCallback((results: { data?: Inventory }[]) => namesOf(results, devices), [devices])
  const common = useQueries({ queries: devices.map(device => ({ ...inventoryQuery(device), enabled: false, refetchInterval: false as const })), combine })
  const projects = data?.projects
  return useMemo(() => { const names = new Map(projects?.map(p => [p.id, common[pc + '|' + p.id] ?? p.name])); return (id: string) => names.get(id) ?? (id === GENERAL_PROJECT ? tr('Conversa geral') : id) }, [projects, common, pc])
}
