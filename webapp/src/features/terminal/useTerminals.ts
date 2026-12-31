import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { liveFor } from '@/features/auth/access'
import { attempt, confirmDialog, textDialog, toast } from '@/features/shell/feedback'
import { ApiError, errorText, needsPassword } from '@/lib/api'
import type { TerminalLayout, TerminalTarget } from '@/lib/contract'
import { tr } from '@/lib/i18n'
import type { Device } from '@/lib/types'
import { keys } from '@/live/live'
import { usePerson } from '@/live/machines'
import { term } from './call'
import { areaOf, EMPTY, merge, prune, reconcile, same, termName, type Term } from './model'

const SAVE_MS = 400
/** Um terminal aberto em outro aparelho espera este tempo pelo lugar que lá lhe deram, antes de entrar na área em uso daqui. */
const GRACE_MS = 5000
/** O arranjo e o que está aberto, lidos juntos e nesta ordem: todo terminal que o arranjo cita já aparece na lista, se ainda existe. */
export interface Reading { layout: TerminalLayout; items: Term[] }
/**
 * O arranjo em uso nesta tela e a gravação dele na máquina. Dois aparelhos não se sobrescrevem: quem grava com a versão antiga recebe
 * a atual, passa a usá-la e põe de volta o que só ele tinha mudado.
 */
function createKeeper(device: Pick<Device, 'prefix' | 'token'>) {
  let layout = EMPTY, base = EMPTY, version = -1, saving = false, dirty = false, missed = false, timer: ReturnType<typeof setTimeout> | undefined, alive: string[] = []
  let waiting: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<() => void>(), own = new Set<string>(), since = new Map<string, number>()
  const hooks = { again: async () => {}, mine: (items: Term[]) => items.map(item => item.id) }
  const show = (next: TerminalLayout) => { layout = next; for (const listener of [...listeners]) listener() }
  const later = () => { clearTimeout(timer); timer = setTimeout(() => void save(), SAVE_MS) }
  async function save() {
    if (saving || version < 0) return
    saving = true; dirty = false
    const sent = layout
    try { version = (await term<{ layout: TerminalLayout }>(device, { action: 'save-layout', layout: { ...sent, version } }, { ask: false })).layout.version; base = sent }
    catch (error) {
      const theirs = error instanceof ApiError && error.status === 409 ? error.body.layout as TerminalLayout | undefined : undefined
      if (theirs) {
        // O de lá pode citar um terminal que esta tela ainda não conhece.
        const items = await term<{ items: Term[] }>(device, { action: 'list' }, { ask: false }).then(answer => answer.items, () => undefined)
        if (items) alive = hooks.mine(items)
        const seen = items ? alive : [...alive, ...theirs.areas.flatMap(item => item.terminals)]
        // Só volta a ter lugar o que esta tela já mostrava: o que outra acabou de abrir ainda vai dizer onde fica.
        const mine = layout, joined = merge(base, mine, theirs), merged = reconcile(joined, seen.filter(id => areaOf(joined, id) || areaOf(mine, id) || own.has(id)), tr('Geral'))
        version = theirs.version; base = theirs
        dirty = !same(merged, prune(theirs, seen))
        show(merged)
        if (!same(merged, mine)) toast(tr('O arranjo mudou em outro aparelho. Esta tela passou a usar o de lá.'))
      } else if (!needsPassword(error)) toast(errorText(error), 'error')
    } finally {
      saving = false
      if (dirty) later()
      else if (missed) { missed = false; void hooks.again() }
    }
  }
  /** Terminal encerrado sai do arranjo, e o que não tem lugar entra na área em uso: na hora o que foi aberto aqui, e o dos outros depois do prazo. */
  function fit(from: TerminalLayout, first: boolean) {
    const placed = new Set(from.areas.flatMap(item => item.terminals)), lost = alive.filter(id => !placed.has(id)), now = Date.now()
    for (const id of since.keys()) if (!lost.includes(id)) since.delete(id)
    for (const id of lost) if (!since.has(id)) since.set(id, now)
    const late = new Set(lost.filter(id => !first && !own.has(id) && now - since.get(id)! < GRACE_MS))
    const next = reconcile(from, alive.filter(id => !late.has(id)), tr('Geral'))
    if (lost.length > late.size) { dirty = true; later() }
    if (layout === EMPTY || !same(next, layout)) show(next)
    clearTimeout(waiting)
    if (late.size) waiting = setTimeout(() => void hooks.again(), GRACE_MS)
  }
  return {
    /** Quais terminais da lista são desta pessoa, e como ler tudo de novo. */
    connect(mine: typeof hooks.mine, again: typeof hooks.again) { hooks.mine = mine; hooks.again = again },
    get: () => layout,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    update(change: (layout: TerminalLayout) => TerminalLayout) {
      const next = change(layout)
      if (next === layout || same(next, layout)) return
      dirty = true
      show(next)
      later()
    },
    /** O que veio da máquina vale quando é mais novo e não há nada daqui esperando para ser gravado. */
    read(got: Reading) {
      const first = version < 0, ahead = got.layout.version > version, newer = ahead && !saving && !dirty
      if (ahead && !newer) missed = true
      alive = hooks.mine(got.items)
      if (newer) { version = got.layout.version; base = got.layout }
      fit(newer ? got.layout : layout, first)
    },
    /** Um terminal aberto por esta tela: é ela que diz onde ele fica. */
    opened(id: string) { own.add(id) },
    leave() { clearTimeout(timer); clearTimeout(waiting); if (dirty) void save() },
  }
}

/** Os terminais de uma máquina e, com arranged, o arranjo das áreas, que é guardado na máquina por pessoa. */
export function useTerminals(pc: string, device: Device, arranged = false) {
  const queries = useQueryClient()
  const me = usePerson().me?.user.id
  const rows = (signal?: AbortSignal) => term<{ items: Term[] }>(device, { action: 'list' }, { ask: false, signal })
  const plain = useQuery({ queryKey: ['terminals', pc], enabled: !arranged, retry: false, queryFn: ({ signal }) => rows(signal) })
  // A chave é a que o aviso de arranjo novo manda reler (live.ts).
  const stored = useQuery({ queryKey: keys.machine(pc, 'layout'), enabled: arranged, retry: false, queryFn: async ({ signal }): Promise<Reading> => {
    const { layout } = await term<{ layout: TerminalLayout }>(device, { action: 'layout' }, { ask: false, signal })
    return { layout, items: (await rows(signal)).items }
  } })
  const list = arranged ? stored : plain, items = list.data?.items
  // O administrador também recebe os terminais dos outros, para poder fechar: eles não entram no arranjo dele.
  const mine = (all: Term[]) => all.filter(item => !item.owner || !me || item.owner === me)
  const terms = useMemo(() => (items ?? []).filter(item => !item.owner || !me || item.owner === me), [items, me])
  const others = useMemo(() => (items ?? []).filter(item => item.owner && me && item.owner !== me), [items, me])
  const keeper = useMemo(() => createKeeper(device), [device])
  const layout = useSyncExternalStore(keeper.subscribe, keeper.get)
  const ready = arranged && stored.isSuccess && layout !== EMPTY
  const reread = stored.refetch
  useEffect(() => {
    keeper.connect(all => all.filter(item => !item.owner || !me || item.owner === me).map(item => item.id), async () => { const { data } = await reread(); if (data) keeper.read(data) })
    if (stored.data) keeper.read(stored.data)
  }, [keeper, stored.data, me, reread])
  useEffect(() => () => keeper.leave(), [keeper])
  // Abrir, fechar e dar nome em outro aparelho chegam como aviso de que o arranjo mudou.
  useEffect(() => liveFor(pc)?.on(event => {
    if (event.type === 'terminal.closed') void queries.invalidateQueries({ queryKey: arranged ? keys.machine(pc, 'layout') : ['terminals', pc] })
    else if (event.type === 'terminal.layout' && !arranged) void queries.invalidateQueries({ queryKey: ['terminals', pc] })
  }), [pc, queries, arranged])

  const update = keeper.update.bind(keeper)
  /** Relê a lista e devolve os terminais desta pessoa; nada, se a leitura falhou. */
  const refresh = async () => { const { data, isSuccess } = await list.refetch(); return isSuccess ? mine(data.items) : undefined }
  /** placed diz onde o terminal entra, antes de ele aparecer na lista. */
  const open = (target: TerminalTarget | object, name?: string, placed?: (id: string) => void) => attempt(async () => {
    const { id } = await term<{ id: string }>(device, { action: 'open', target, cols: 80, rows: 24, ...(name ? { name } : {}) })
    keeper.opened(id); placed?.(id)
    await list.refetch()
    return id
  })
  const close = (id: string, ask = true) => attempt(async () => {
    if (ask && !await confirmDialog(tr('Encerrar este terminal?'), tr('O que estiver rodando nele para.'), tr('Encerrar'), true)) return
    await term(device, { action: 'close', id })
    await list.refetch()
  })
  const rename = (id: string) => attempt(async () => {
    const name = await textDialog({ title: tr('Nome do terminal'), label: tr('Nome'), value: termName(items?.find(item => item.id === id), ''), confirm: tr('Salvar') })
    if (!name) return
    await term(device, { action: 'rename', id, name: name.slice(0, 60) })
    await list.refetch()
  })
  return { list, terms, others, layout, ready, update, refresh, open, close, rename, locked: needsPassword(list.error) }
}
export type Terminals = ReturnType<typeof useTerminals>
