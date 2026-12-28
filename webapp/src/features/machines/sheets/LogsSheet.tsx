import { Copy, Sparkles } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Problem } from '@/components/Problem'
import { Hint, Input, Toggle } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { PROVIDER } from '@/features/cloud/data'
import { ProviderLog } from '@/features/cloud/ProviderLog'
import { copy } from '@/features/shell/feedback'
import { Sheet } from '@/features/shell/Sheet'
import type { SheetProps } from '@/features/shell/sheets'
import { askAi, mayAsk } from '@/features/tasks/ask'
import { Output } from '@/features/tasks/Output'
import { number } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { clock, when } from '@/lib/time'
import { useMachine } from '@/live/machines'
import { useUnits } from '@/live/reads'
import { useLogs, type LogLine } from '../logs'
import { Trouble, Waiting } from '../state'

const seconds = (at: number) => clock(at) + ':' + String(new Date(at).getSeconds()).padStart(2, '0')
const written = (lines: LogLine[]) => lines.map(line => (line.at ? when(line.at) + ' ' : '') + line.text).join('\n')

/** lado=logs:<máquina>/<unidade>: as últimas 500 linhas e as que chegam, com busca e quebra de linha. Com "provedor" no lugar da unidade, o que o provedor guarda. */
export default function LogsSheet(props: SheetProps) { return props.item === PROVIDER ? <ProviderLog pc={props.pc} /> : <UnitLogs {...props} /> }
function UnitLogs({ pc, item }: SheetProps) {
  const t = useT()
  const machine = useMachine(pc)
  const [follow, setFollow] = useState(true), [wrap, setWrap] = useState(true), [term, setTerm] = useState('')
  const name = useUnits(pc).data?.items.find(unit => unit.id === item)?.name ?? item.replace(/^[a-z]+:/, '')
  const reach = machine.state === 'online' && !machine.outdated
  const { lines, error, retry } = useLogs(pc, item, reach, follow)
  const wanted = term.trim().toLocaleLowerCase()
  const shown = useMemo(() => !lines || !wanted ? lines ?? [] : lines.filter(line => line.text.toLocaleLowerCase().includes(wanted)), [lines, wanted])
  const footer = lines?.length ? <>
    {mayAsk(machine) ? <Button icon={Sparkles} onClick={() => askAi(pc, t('Leia estes logs de {{name}} e diga se há algum problema e como resolver. Não mude nada sem perguntar.', { name }), written(shown))}>{t('Perguntar a uma IA')}</Button> : null}
    <Button icon={Copy} disabled={!shown.length} onClick={() => void copy(written(shown))}>{t('Copiar')}</Button>
  </> : null
  return (
    <Sheet title={t('Logs de {{name}}', { name })} pc={pc} footer={footer}>
      {!reach && !lines ? <Problem error={undefined} pc={pc} /> : !lines ? error ? <Trouble error={error} pc={pc} what={t('Não deu para ler os logs.')} retry={retry} /> : <Waiting count={1} className="h-72" /> : <>
        <div className="grid gap-1">
          <Input type="search" value={term} onChange={event => setTerm(event.target.value)} aria-label={t('Buscar nos logs')} placeholder={t('Buscar nos logs')} />
          <div className="flex flex-wrap gap-x-6"><Toggle label={t('Seguir')} checked={follow} onChange={setFollow} /><Toggle label={t('Quebrar linha')} checked={wrap} onChange={setWrap} /></div>
        </div>
        {error ? <Trouble error={error} pc={pc} what={t('Não deu para ler os logs.')} retry={retry} /> : null}
        {shown.length ? <Output stamp={shown} wrap={wrap} className="max-h-[60dvh]">{shown.map((line, index) => <span key={index} className="block">{line.at ? <span className="select-none text-muted">{seconds(line.at)} </span> : null}{line.text}</span>)}</Output>
          : <Hint role="status">{wanted ? t('Nenhuma linha com esse texto.') : t('Sem saída até agora.')}</Hint>}
        {shown.length ? <Hint role="status" className="text-xs">{wanted ? t('{{found}} de {{total}} linhas', { found: number(shown.length), total: number(lines.length) }) : t('{{count}} linhas', { count: lines.length })}</Hint> : null}
      </>}
    </Sheet>
  )
}
