import { Origin } from '@/components/Origin'
import { Problem } from '@/components/Problem'
import { Facts, Hint, Skeletons } from '@/components/ui/basics'
import { Sheet } from '@/features/shell/Sheet'
import type { SheetProps } from '@/features/shell/sheets'
import { useT } from '@/lib/i18n'
import { when } from '@/lib/time'
import { useAuditEntry } from './api'
import { actionLabel, results } from './labels'

/** lado=registro:<id>: quem fez, onde, de que endereço, com que resultado e com que dados. */
export default function AuditSheet({ item }: SheetProps) {
  const t = useT()
  const { entry, isLoading, error } = useAuditEntry(item)
  if (!entry) return <Sheet title={t('Registro')}>{isLoading ? <Skeletons /> : error ? <Problem error={error} /> : <Hint>{t('Esta linha é antiga. Abra pelo Registro, em Ajustes.')}</Hint>}</Sheet>
  const known = actionLabel(entry.action)
  return (
    <Sheet title={known ? t(known) : entry.action} origin={entry.machine ? <Origin pc={entry.machine} /> : undefined}>
      <Facts items={[[t('Quem'), entry.user?.name ?? t('Sem conta')], [t('Quando'), when(entry.at)], [t('De onde'), entry.ip], [t('Alvo'), entry.target], [t('Resultado'), t(results[entry.result].label)], [t('Detalhe'), entry.detail ? t(entry.detail) : ''], [t('Ação'), known ? <code key="action" className="font-mono text-[0.8rem]">{entry.action}</code> : '']]} />
      {entry.params ? <pre tabIndex={0} aria-label={t('Dados do pedido')} className="overflow-x-auto rounded-xl bg-bg p-3 font-mono text-[0.78rem]">{JSON.stringify(entry.params, null, 2)}</pre> : null}
    </Sheet>
  )
}
