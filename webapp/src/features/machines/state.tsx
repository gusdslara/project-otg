import { CircleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Problem } from '@/components/Problem'
import { Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { errorText, problemOf, said } from '@/lib/api'
import type { Metrics } from '@/lib/contract'
import { tr, useT } from '@/lib/i18n'
import { MEASURES, measureLabel, type Measure } from '@/lib/measures'

/** O lugar de um conteúdo que ainda vem. O desenho só aparece depois de 300 ms: o que chega antes disso não pisca. */
export function Waiting({ count = 2, className = 'h-16' }: { count?: number; className?: string }) {
  const [late, setLate] = useState(false)
  useEffect(() => { const timer = setTimeout(() => setLate(true), 300); return () => clearTimeout(timer) }, [])
  return <div aria-busy="true" className={late ? undefined : 'invisible'}><Skeletons count={count} className={className} /></div>
}

/**
 * Uma parte da máquina que não deu para ler, numa linha: o resto da tela continua. O que tem outro próximo passo (senha, acesso,
 * conexão) é do <Problem>. Uma máquina v3 que responde "não faço isto" não é OTG antigo: a parte não está ativa nela.
 */
export function Trouble({ error, pc, what, retry }: { error: unknown; pc?: string; /** "Não deu para ler os contêineres." */ what: string; retry(): unknown }) {
  const t = useT()
  const kind = problemOf(error)
  if (kind !== 'other' && kind !== 'missing' && kind !== 'outdated') return <Problem error={error} pc={pc} retry={retry} />
  const absent = kind === 'outdated'
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg bg-surface-2 px-3 py-2 text-sm">
      <CircleAlert className="size-4 shrink-0 text-muted" aria-hidden /><p className="min-w-0 flex-1 basis-48">{what} <span className="text-muted">{absent ? t('Esta parte do OTG não está ativa nesta máquina.') : errorText(error)}</span></p>
      {absent ? null : <Button size="sm" onClick={() => void retry()}>{t('Tentar de novo')}</Button>}
    </div>
  )
}

const field: Record<Measure, Exclude<keyof Metrics, 'at'>> = { load: 'load', cpu: 'cpu', ram: 'ram', swap: 'swap', disk: 'disks', net: 'net' }
/** Por que uma medida está com traço: o motivo da máquina ou, sem ele, o do tipo da falta. */
export function whyUnknown(item: { unknown: 'unsupported' | 'denied' | 'error' | 'pending'; why?: { text: string } }): string {
  return item.why ? said(item.why) : item.unknown === 'unsupported' ? tr('Este sistema não informa.') : item.unknown === 'denied' ? tr('O sistema não deixa o OTG ler.') : item.unknown === 'pending' ? tr('Medindo pela primeira vez.') : tr('A última leitura falhou.')
}
/** As medidas que faltam, juntas pelo motivo: "Carga, Rede: O Android não deixa ler." */
export function missingReasons(metrics: Partial<Metrics>): string[] {
  const groups = new Map<string, string[]>()
  for (const kind of MEASURES) { const item = metrics[field[kind]]; if (item && 'unknown' in item) { const why = whyUnknown(item); groups.set(why, [...groups.get(why) ?? [], tr(measureLabel[kind])]) } }
  return [...groups].map(([why, names]) => names.join(', ') + ': ' + why)
}
