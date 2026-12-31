import { KeyRound, Plus, SquareTerminal, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Empty, Hint } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { attempt } from '@/features/shell/feedback'
import { confirm } from '@/features/terminal/call'
import { sameTarget, termName, type Term } from '@/features/terminal/model'
import { SameUser } from '@/features/terminal/SameUser'
import { ExitHint, Screen } from '@/features/terminal/Screen'
import { Expiry } from '@/features/terminal/TerminalPage'
import { useTerminals } from '@/features/terminal/useTerminals'
import { errorText } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { saved } from '@/lib/store'
import type { Device } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useMachine } from '@/live/machines'

const WARNED = 'otg.terminal.aviso'

/**
 * O terminal dentro da conversa: o mesmo da página de terminais, só com os que foram abertos na pasta dela.
 * direct: a pessoa tocou no terminal da conversa, e não só passou pela aba. Ele pede a senha, se faltar, e já abre; onDirect diz que o pedido foi atendido.
 */
export default function TerminalPanel({ pc, device, target, direct = false, onDirect }: { pc: string; device: Device; target: object; direct?: boolean; onDirect?(): void }) {
  const t = useT()
  const all = useTerminals(pc, device)
  const machine = useMachine(pc).name
  const [current, setCurrent] = useState<string | null>(null)
  const [opening, setOpening] = useState(false)
  // A máquina 0.3.1 não diz onde cada terminal foi aberto: lá aparecem todos.
  const here = (items: Term[]) => items.filter(item => item.target === undefined || sameTarget(item.target, target))
  const terms = here(all.terms)
  const active = terms.find(item => item.id === current)?.id ?? terms[0]?.id
  const open = async () => { setOpening(true); try { const id = await all.open(target); if (id) setCurrent(id) } finally { setOpening(false) } }
  const [warned, setWarned] = useState(() => saved.get(WARNED) === '1')
  const start = async () => {
    if (all.locked && !await confirm(device)) return
    // Um que já estava aberto, talvez em outro aparelho, volta no lugar de um novo.
    const items = await all.refresh()
    if (items && !here(items).length) await open()
  }
  const begin = useRef(start)
  useEffect(() => { begin.current = start })
  const ready = direct && !all.list.isFetching
  useEffect(() => { if (ready) { onDirect?.(); void attempt(begin.current) } }, [ready, onDirect])
  if (!active && all.locked) return (
    <Empty icon={KeyRound} title={t('Terminal protegido')} action={<Button variant="primary" onClick={() => void attempt(async () => { if (await confirm(device)) await all.refresh() })}>{t('Confirmar senha')}</Button>}>{t('O terminal dá controle total desta máquina, então a senha é pedida de novo. Vale por 1 hora e se renova com o uso.')}</Empty>
  )
  if (!active) return (
    <Empty icon={SquareTerminal} title={all.list.error ? t('Terminal indisponível') : t('Terminal na pasta da conversa')} action={<Button variant="primary" icon={Plus} busy={opening || all.list.isPending} onClick={() => void open()}>{t('Abrir terminal')}</Button>}>
      {all.list.error ? errorText(all.list.error) : <>{t('Roda na máquina e continua aberto quando você sai desta tela.')} <SameUser /></>}
    </Empty>
  )
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Expiry device={device} />
      <div className="flex items-center gap-1 border-b p-1">
        <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto" role="group" aria-label={t('Terminais')}>{terms.map((item, index) => (
          <span key={item.id} className={cn('flex items-center rounded-lg', item.id === active && 'bg-surface-2')}>
            <button type="button" aria-pressed={item.id === active} className="min-h-8 whitespace-nowrap pl-3 font-mono text-xs pointer-coarse:min-h-11" onClick={() => setCurrent(item.id)} onDoubleClick={() => void all.rename(item.id)}>{termName(item, t('terminal'))}</button>
            <IconButton icon={X} label={t('Encerrar terminal {{index}}', { index: index + 1 })} className="size-8" onClick={() => void all.close(item.id)} /></span>))}</div>
        <ExitHint />
        <IconButton icon={Plus} label={t('Abrir outro terminal')} busy={opening} onClick={() => void open()} />
      </div>
      {warned ? null : (
        <div role="note" className="flex items-end gap-2 border-b bg-surface-2 px-3 py-2">
          <Hint className="min-w-0 flex-1 text-xs"><SameUser /></Hint>
          <Button size="sm" className="shrink-0 pointer-coarse:min-h-11" onClick={() => { saved.set(WARNED, '1'); setWarned(true) }}>{t('Entendi')}</Button>
        </div>
      )}
      <div className="min-h-0 flex-1"><Screen key={active} id={active} pc={pc} device={device} machine={machine} onClosed={() => void all.refresh()} /></div>
    </div>
  )
}
