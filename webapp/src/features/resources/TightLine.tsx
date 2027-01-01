import { ChevronRight, Gauge } from 'lucide-react'
import { IconButton } from '@/components/ui/button'
import { openSheet } from '@/features/shell/sheets'
import { msg, useT } from '@/lib/i18n'
import type { Fleet } from '@/live/hooks'

export const resourceNames = { ram: msg('memória'), cpu: msg('processador'), disk: msg('disco') }
/** Só aparece quando a máquina está apertada ou alguém espera a vez: diz o que falta e abre a ordem de quem trabalha. */
export function TightLine({ fleet, only }: { fleet: Pick<Fleet, 'inventories' | 'offline'>; only?: string }) {
  const t = useT()
  const lines = [...fleet.inventories].flatMap(([pc, { machine, resources }]) => resources && !fleet.offline.has(pc) && (!only || only === pc) && (resources.level !== 'ok' || resources.held) ? [{ pc, name: machine.name, ...resources }] : [])
  if (!lines.length) return null
  return <div className="grid gap-2">{lines.map(({ pc, name, level, why, held }) => {
    const short = why.map(item => t(resourceNames[item])).join(', ')
    return (
      <button key={pc} type="button" data-tone={level === 'critical' ? 'danger' : level === 'tight' ? 'warn' : 'muted'} onClick={() => openSheet('recursos', pc)} className="flex min-h-11 w-full items-center gap-2.5 rounded-xl border border-tone bg-tone-soft px-3.5 py-2 text-left text-sm">
        <Gauge className="size-4 shrink-0 text-tone-ink" aria-hidden />
        <span className="min-w-0 flex-1"><span className="font-medium">{level === 'critical' ? t('{{machine}} no limite: {{what}}', { machine: name, what: short }) : level === 'tight' ? t('{{machine}} apertada: {{what}}', { machine: name, what: short }) : name}</span>
          {held ? <span className="text-muted">{level === 'ok' ? ' · ' : '. '}{t('{{count}} conversas esperam a vez', { count: held })}</span> : null}</span>
        <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
      </button>
    )
  })}</div>
}
/** A entrada que está sempre à mão: a máquina do filtro, ou a primeira ligada. */
export function ResourcesButton({ fleet, only }: { fleet: Pick<Fleet, 'inventories' | 'offline'>; only?: string }) {
  const t = useT(), able = [...fleet.inventories].filter(([pc, item]) => item.resources && !fleet.offline.has(pc)).map(([pc]) => pc), pc = able.find(item => item === only) ?? able[0]
  return pc ? <IconButton icon={Gauge} variant="outline" label={t('Vez e recursos')} onClick={() => openSheet('recursos', pc)} /> : null
}
