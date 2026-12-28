import { Boxes, Cog, Ellipsis, FolderGit2, Hash, Lock, Play, PlugZap, RotateCw, ScrollText, Square, Terminal, type LucideIcon } from 'lucide-react'
import { Brand } from '@/components/Brand'
import { Copy } from '@/components/Copy'
import { Origin } from '@/components/Origin'
import { Button, IconButton } from '@/components/ui/button'
import { Menu, MenuItem } from '@/components/ui/menu'
import { stoppedBy, useAlways } from '@/features/always/data'
import { runOp } from '@/features/ops/run'
import { copy } from '@/features/shell/feedback'
import { openSheet } from '@/features/shell/sheets'
import type { Unit } from '@/lib/contract'
import { bytes, percent, since } from '@/lib/format'
import { heard } from '@/lib/heard'
import { msg, tr, useT } from '@/lib/i18n'
import { cn, safeUrl } from '@/lib/utils'
import { useMachine, type MachineView } from '@/live/machines'
import { useMachineClock } from './trail'

const kinds: Record<Unit['kind'], { label: string; icon: LucideIcon }> = { container: { label: msg('contêiner'), icon: Boxes }, service: { label: msg('serviço'), icon: Cog }, process: { label: msg('processo'), icon: Terminal }, static: { label: msg('arquivos'), icon: FolderGit2 } }
const states: Record<Unit['state'], { label: string; tone: string }> = { running: { label: msg('no ar'), tone: 'ok' }, starting: { label: msg('subindo'), tone: 'busy' }, stopped: { label: msg('parado'), tone: 'muted' }, failed: { label: msg('caiu'), tone: 'danger' } }
/** O que não dá para deixar sempre no ar, em poucas palavras. O item continua à mão: a prévia explica o que fazer no lugar. */
const never: Partial<Record<Unit['kind'], string>> = { process: msg('Foi aberto à mão: nada o liga de novo.'), static: msg('São arquivos: ficam no ar com o servidor web.') }

/** Por que não dá para controlar as unidades desta máquina, mesmo tendo permissão: a trava do host.json, ou outro motivo dela. */
export const opsLock = (machine: Pick<MachineView, 'features'>) => machine.features?.ops.ready === false ? machine.features.ops.reason ? heard(machine.features.ops.reason) : tr('Travado nesta máquina. Só se libera no terminal dela.') : undefined

/** Um contêiner, serviço ou processo: o que é, de onde, porta, quanto usa, logs e reiniciar. O que o OTG não controla mostra o cadeado e o motivo. Com a máquina fora fica o que não muda: o que é, a porta e o endereço. */
export function UnitRow({ unit, pc, origin = true }: { unit: Unit; pc: string; /** Dentro do cartão do projeto a origem já está em cima. */ origin?: boolean }) {
  const t = useT()
  const machine = useMachine(pc)
  const now = useMachineClock(pc, 60)
  const online = machine.state === 'online'
  const kind = kinds[unit.kind], state = states[unit.state]
  const Icon = kind.icon
  const url = safeUrl(unit.urls[0])
  const facts = [t(kind.label), unit.image, unit.ports.map(port => ':' + port.port.split('/')[0]).join(' '), ...!online ? [] : [unit.state === 'running' && unit.since ? t('há {{time}}', { time: since(unit.since, now) }) : '',
    unit.cpu === null || unit.cpu === undefined ? '' : t('CPU {{value}}', { value: percent(unit.cpu) }), unit.ram === null || unit.ram === undefined ? '' : bytes(unit.ram), unit.volumeBytes ? t('{{size}} em volume', { size: bytes(unit.volumeBytes) }) : '']].filter(Boolean)
  const may = online && machine.can.includes('services.control')
  const lock = opsLock(machine)
  const mark = useAlways(machine).data?.units?.find(item => item.unit === unit.id)
  const does = (action: Unit['actions'][number]) => unit.actions.includes(action)
  const run = (op: 'unit.start' | 'unit.stop' | 'unit.restart') => void runOp(machine, op, { unit: unit.id })
  const main = !may ? null : does('restart') ? <Button size="sm" variant="ghost" icon={RotateCw} disabled={Boolean(lock)} title={lock} onClick={() => run('unit.restart')}>{t('Reiniciar')}</Button>
    : does('start') ? <Button size="sm" variant="ghost" icon={Play} disabled={Boolean(lock)} title={lock} onClick={() => run('unit.start')}>{t('Iniciar')}</Button> : null
  const label = t('Ações de {{title}}', { title: unit.name })
  // Quem pode e a máquina não deixa vê o motivo; quem não pode controlar nada não precisa dele.
  const why = !online ? undefined : unit.locked ? tr(unit.locked) : (may && unit.actions.length > 1 ? lock : undefined)
  return (
    <li data-tone={online ? state.tone : 'muted'} data-unit={unit.id} className="@container py-2.5"><div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pointer-coarse:gap-y-3.5">
      <span className="grid size-8 shrink-0 place-items-center self-start rounded-lg border bg-surface">{unit.brand ? <Brand id={unit.brand} className="size-5" /> : unit.kind === 'container' ? <Brand id="docker" className="size-5" /> : <Icon className="size-4.5 text-muted" aria-hidden />}</span>
      <div className="grid min-w-0 flex-1 basis-52 gap-0.5">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2"><strong className={cn('min-w-0 font-medium [overflow-wrap:anywhere]', !online && 'text-muted')}>{unit.name}</strong>{online ? <span className="inline-flex items-center gap-1.5 text-[0.8rem] text-tone-ink"><span className="size-2 rounded-full bg-tone" aria-hidden />{t(state.label)}</span> : null}
          {online && mark ? <span className="inline-flex items-center gap-1 text-[0.8rem] text-muted"><PlugZap className="size-3.5" aria-hidden />{mark.stopped && unit.state !== 'running' ? stoppedBy(mark.stopped) : t('sempre no ar')}</span> : null}</p>
        <p className="text-[0.8rem] text-muted [overflow-wrap:anywhere]">{facts.join(' · ')}</p>
        {origin && url ? <Copy value={url} className="justify-self-start pointer-coarse:my-1.5 font-mono text-[0.76rem] text-muted"><span className="min-w-0 truncate">{url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</span></Copy> : null}
        {origin ? <Origin pc={pc} /> : null}
        {why ? <p className="flex items-start gap-1.5 text-xs text-muted"><Lock className="mt-0.5 size-3 shrink-0" aria-hidden />{why}</p> : null}
      </div>
      <div className="flex items-center @max-[32rem]:basis-full @max-[32rem]:pl-8.5">
        {online && does('logs') && machine.can.includes('machines.view') ? <Button size="sm" variant="ghost" icon={ScrollText} onClick={() => openSheet('logs', pc + '/' + unit.id)}>{t('Logs')}</Button> : null}
        {main}
        {machine.can.includes('machines.view') ? <Menu label={label} trigger={<IconButton icon={Ellipsis} label={label} />}>
          {may && does('stop') ? <MenuItem icon={Square} danger disabled={Boolean(lock)} hint={lock} onSelect={() => run('unit.stop')}>{t('Parar')}</MenuItem> : null}
          {may && (never[unit.kind] || !unit.locked) ? <MenuItem icon={PlugZap} disabled={Boolean(lock)} hint={lock ?? (never[unit.kind] ? t(never[unit.kind]!) : undefined)} onSelect={() => void runOp(machine, 'unit.always', { unit: unit.id, on: !mark })}>{mark ? t('Tirar do sempre no ar') : t('Deixar sempre no ar')}</MenuItem> : null}
          <MenuItem icon={Hash} onSelect={() => void copy(unit.id)}>{t('Copiar id')}</MenuItem>
        </Menu> : null}
      </div>
    </div></li>
  )
}
