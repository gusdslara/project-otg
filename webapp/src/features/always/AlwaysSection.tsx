import { ChevronRight, CircleCheck, CircleHelp, CircleX, Eye, PlugZap, TriangleAlert, type LucideIcon } from 'lucide-react'
import { Hint, Section } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { runOp } from '@/features/ops/run'
import { Trouble, Waiting } from '@/features/machines/state'
import { opsLock } from '@/features/machines/UnitRow'
import { useUnitsNow } from '@/features/machines/trail'
import { said } from '@/lib/api'
import { OPERATIONS, type OpId } from '@/lib/contract'
import { msg, useT } from '@/lib/i18n'
import { dayName, duration } from '@/lib/time'
import { cn } from '@/lib/utils'
import type { MachineView } from '@/live/machines'
import { markedBy, stoppedBy, useAlways, type AlwaysCheck, type AlwaysUnit } from './data'

const looks: Record<AlwaysCheck['state'], { icon: LucideIcon; label: string; tone: string; order: number }> = {
  danger: { icon: CircleX, label: msg('Crítico'), tone: 'danger', order: 0 }, warn: { icon: TriangleAlert, label: msg('Atenção'), tone: 'warn', order: 1 },
  ask: { icon: Eye, label: msg('Confira na máquina'), tone: 'muted', order: 2 }, unknown: { icon: CircleHelp, label: msg('Não conferido'), tone: 'muted', order: 3 }, ok: { icon: CircleCheck, label: msg('Certo'), tone: 'ok', order: 4 },
}
/** Os que só o ajudante com root faz. Sem ele, "Corrigir tudo" os deixa de fora, e cada um mostra o próprio comando. */
const ROOT = new Set(['docker', 'suspend'])
const itemsOf = ({ fix }: AlwaysCheck) => fix && 'op' in fix && fix.op === 'always.fix' ? (fix.params?.items ?? []) as string[] : []

/** O que faz o OTG e os serviços voltarem sozinhos depois de um reinício, a prova de que voltaram e o conserto de cada coisa. */
export function AlwaysSection({ machine }: { machine: MachineView }) {
  const t = useT()
  const { data, error, refetch } = useAlways(machine)
  if (machine.state !== 'online' || machine.outdated || !machine.can.includes('machines.view')) return null
  const may = machine.can.includes(OPERATIONS['always.fix'].can), lock = opsLock(machine)
  const checks = [...data?.checks ?? []].sort((a, b) => looks[a.state].order - looks[b.state].order), open = checks.filter(check => check.state !== 'ok'), fine = checks.filter(check => check.state === 'ok')
  const items = open.flatMap(itemsOf).filter(item => machine.features?.admin.ready !== false || !ROOT.has(item))
  return (
    <Section title={t('Sempre ligado')} icon={PlugZap} action={may && items.length > 1 ? <Button size="sm" variant="tonal" disabled={Boolean(lock)} title={lock} onClick={() => void runOp(machine, 'always.fix', { items })}>{t('Corrigir tudo')}</Button> : undefined}>
      {error ? <Trouble error={error} pc={machine.id} what={t('Não deu para conferir o que volta sozinho.')} retry={refetch} /> : !data ? <Waiting count={3} className="h-10" /> : <>
        <Proof boot={data.boot} />
        {open.length ? <ul className="divide-y border-y">{open.map(check => <Row key={check.id} check={check} fix={may && itemsOf(check).length ? () => void runOp(machine, 'always.fix', { items: itemsOf(check) }) : undefined} lock={lock} />)}</ul> : null}
        {fine.length ? <details className="group text-sm"><summary className="hit flex w-fit list-none items-center gap-1.5 font-medium text-muted hover:text-ink [&::-webkit-details-marker]:hidden"><ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />{t('{{count}} itens certos', { count: fine.length })}</summary><ul className="mt-1.5 divide-y border-y">{fine.map(check => <Row key={check.id} check={check} />)}</ul></details> : null}
        <Marked machine={machine} units={data.units} lock={lock} />
      </>}
    </Section>
  )
}

/** Conferir a instalação não prova nada: só uma partida em que a máquina abriu o OTG prova. Se pode ter sido uma pessoa, a tela diz isso. */
function Proof({ boot }: { boot: NonNullable<ReturnType<typeof useAlways>['data']>['boot'] }) {
  const t = useT()
  if (!boot) return <div className="grid gap-0.5 text-sm"><p className="font-medium">{t('Ainda não comprovado')}</p><Hint className="text-[0.8rem]">{t('A prova vem no próximo reinício da máquina: o OTG anota se subiu sozinho e o que voltou com ele.')}</Hint></div>
  const params = { day: dayName(boot.machineAt), time: duration(boot.otgAt - boot.machineAt) }
  return (
    <div className="grid gap-0.5 text-sm"><p className="font-medium">{boot.alone ? t('Comprovado no reinício de {{day}}: o OTG subiu sozinho, em {{time}}.', params) : t('Ainda não comprovado')}</p>
      {boot.alone ? null : <Hint className="text-[0.8rem]">{t('O OTG voltou no reinício de {{day}}, em {{time}}. Não dá para saber se foi sozinho ou se alguém o abriu.', params)}</Hint>}
      {boot.units ? <Hint className="text-[0.8rem]">{t('{{back}} de {{count}} serviços voltaram com ele.', { back: boot.units.back, count: boot.units.total })}</Hint> : null}
      {boot.units?.missing.map(item => <Hint key={item.unit} className="text-[0.8rem] [overflow-wrap:anywhere]">{item.name}: {item.why ? said(item.why) : t('Não voltou sozinho.')}</Hint>)}</div>
  )
}

function Row({ check, fix, lock }: { check: AlwaysCheck; fix?(): void; lock?: string }) {
  const t = useT()
  const { icon: Icon, label, tone } = looks[check.state], what = said(check.what)
  return (
    <li data-always={check.id} data-tone={tone} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5">
      <Icon className={cn('size-4 shrink-0 text-tone', check.details?.length && 'mt-0.5 self-start')} role="img" aria-label={t(label)} />
      <div className="grid min-w-0 flex-1 basis-52 gap-0.5"><p className="text-sm">{what}</p>{check.details?.map((detail, index) => <Hint key={index} className="text-[0.8rem] [overflow-wrap:anywhere]">{said(detail)}</Hint>)}</div>
      {fix ? <Button size="sm" variant={check.state === 'danger' ? 'primary' : 'outline'} aria-label={t('Corrigir: {{what}}', { what })} disabled={Boolean(lock)} title={lock} onClick={fix}>{t('Corrigir')}</Button> : null}
    </li>
  )
}

/** Os serviços marcados. A marca se põe no menu de cada um; aqui ficam todos juntos, também os que não existem mais. */
function Marked({ machine, units, lock }: { machine: MachineView; units: AlwaysUnit[]; lock?: string }) {
  const t = useT()
  const listed = useUnitsNow(units.length ? machine.id : '').data?.items
  const may = (op: OpId) => machine.can.includes(OPERATIONS[op].can)
  return (
    <div className="grid gap-1.5"><h3 className="text-sm">{t('Serviços sempre no ar')}</h3>
      {units.length ? <ul className="divide-y border-y">{units.map(item => {
        const now = listed?.find(unit => unit.id === item.unit), gone = item.absent === 'gone', dark = item.absent === 'unknown', out = !item.absent && listed && !now
        const [text, op, label] = dark ? [t('Não deu para conferir: a máquina não respondeu por ele.'), undefined, ''] : gone ? [t('Não está mais nesta máquina.'), 'off' as const, t('Tirar')] : out ? [t('Está parado e fora da partida da máquina.'), 'off' as const, t('Tirar')] : item.stopped && now?.state !== 'running' ? [stoppedBy(item.stopped), 'start' as const, t('Iniciar')]
          : item.lost ? [t('O sistema perdeu a marca: ele não volta sozinho.'), 'on' as const, t('Marcar de novo')] : [markedBy(item.on), 'off' as const, t('Tirar')]
        const act = () => void (op === 'start' ? runOp(machine, 'unit.start', { unit: item.unit }) : runOp(machine, 'unit.always', { unit: item.unit, on: op === 'on' }))
        return <li key={item.unit} data-marked={item.unit} data-tone={item.lost && !gone ? 'warn' : 'muted'} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5">
          <div className="min-w-0 flex-1 basis-40"><p className="text-sm font-medium [overflow-wrap:anywhere]">{item.name}</p><p className="text-[0.8rem] text-tone-ink">{text}</p></div>
          {op && may(op === 'start' ? 'unit.start' : 'unit.always') ? <Button size="sm" variant={op === 'off' ? 'ghost' : 'outline'} aria-label={label + ': ' + item.name} disabled={Boolean(lock)} title={lock} onClick={act}>{label}</Button> : null}
        </li>
      })}</ul> : null}
      <Hint className="text-[0.8rem]">{units.length ? t('Depois de cada reinício, o OTG confere cada um, tenta ligar uma vez o que não voltou e avisa. O que uma pessoa parou continua parado.') : t('Nenhum marcado. Marque no menu de cada serviço, em Visão geral, o que precisa voltar com a máquina.')}</Hint>
    </div>
  )
}
