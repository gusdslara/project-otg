import { ChevronDown, FolderGit2, KeyRound, Plus, SquareTerminal, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Empty, Hint, Skeletons } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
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
import { addDoor, doorHint, doorName, useDoors, type Door } from './doors'

const WARNED = 'otg.terminal.aviso'

/** Por onde a pessoa escolheu entrar em cada máquina: HERE ou a chave de um acesso por ssh. */
const VIA = 'otg.terminal.via.', HERE = 'aqui', OTG = 'OTG'

/**
 * O terminal dentro da conversa. Com um acesso por ssh cadastrado para a máquina ele é um login comum, com a conta e a chave da pessoa;
 * sem isso, é o do próprio OTG, na pasta da conversa. A escolha fica à mão e é lembrada.
 * direct: a pessoa tocou no terminal da conversa, e não só passou pela aba. Ele pede a senha, se faltar, e já abre; onDirect diz que o pedido foi atendido.
 */
export default function TerminalPanel({ pc, device, target, direct = false, onDirect }: { pc: string; device: Device; target: object; direct?: boolean; onDirect?(): void }) {
  const t = useT()
  const { machine, doors, keepers, settled } = useDoors(pc)
  // Decidido uma vez, ao abrir: uma máquina que cai ou volta com o terminal na tela não o fecha nem troca a conta de quem digita.
  const [place, setPlace] = useState<Door | typeof HERE | null>(null)
  const [picked, setPicked] = useState(false)
  if (!place) {
    const via = saved.get(VIA + pc)
    if (settled) setPlace(via === HERE ? HERE : doors.find(item => item.key === via) ?? doors[0] ?? HERE)
    return <div className="p-4"><Skeletons /></div>
  }
  const door = place === HERE ? undefined : place
  const name = machine?.name ?? device.name
  const pick = (next: Door | typeof HERE) => {
    const key = next === HERE ? HERE : next.key
    saved.set(VIA + pc, key)
    if (key !== (door?.key ?? HERE)) { setPlace(next); setPicked(true) }
  }
  const add = machine && keepers.length ? () => void attempt(async () => { const made = await addDoor(machine, keepers); if (made) pick(made) }) : undefined
  const user = door ? door.target.user : machine?.user
  const picker = doors.length || add ? (
    <Menu label={t('Com qual conta entrar')} trigger={<Button size="sm" variant="ghost" icon={door ? KeyRound : FolderGit2} aria-label={t('Com qual conta entrar') + ': ' + (user ?? OTG)} title={t('Com qual conta entrar')} className="max-w-36 shrink-0 pointer-coarse:min-h-11"><span className="truncate">{user ?? OTG}</span><ChevronDown aria-hidden /></Button>}>
      {doors.map(item => <MenuItem key={item.key} icon={KeyRound} checked={item.key === door?.key} hint={doorHint(item)} onSelect={() => pick(item)}>{t('{{user}}, por ssh', { user: item.target.user })}</MenuItem>)}
      <MenuItem icon={FolderGit2} checked={!door} hint={t('Conta do OTG, com as travas dela')} onSelect={() => pick(HERE)}>{t('Na pasta da conversa')}</MenuItem>
      {add ? <><MenuSeparator /><MenuItem icon={Plus} disabled={!machine?.address} hint={machine?.address ? undefined : t('O endereço desta máquina não é conhecido.')} onSelect={add}>{t('Entrar por ssh com outra conta')}</MenuItem></> : null}
    </Menu>
  ) : null
  const where = door ? { pc: door.from.id, device: door.device, target: { ssh: door.target.id }, name: doorName(door, name) } : { pc, device, target }
  return <Terms key={door?.key ?? HERE} {...where} machine={name} picker={picker} direct={direct || picked} onDirect={() => { setPicked(false); onDirect?.() }} />
}

/** Os terminais abertos em um lugar: a pasta da conversa, ou um acesso por ssh. pc é a máquina que os guarda; machine, a que recebe o que se digita. */
function Terms({ pc, device, target, name, machine, picker, direct, onDirect }: { pc: string; device: Device; target: object; name?: string; machine: string; picker: ReactNode; direct: boolean; onDirect(): void }) {
  const t = useT()
  const all = useTerminals(pc, device)
  const from = useMachine(pc).name
  const [current, setCurrent] = useState<string | null>(null)
  const [opening, setOpening] = useState(false)
  // A máquina 0.3.1 não diz onde cada terminal foi aberto: lá aparecem todos.
  const here = (items: Term[]) => items.filter(item => item.target === undefined || sameTarget(item.target, target))
  const terms = here(all.terms)
  const active = terms.find(item => item.id === current)?.id ?? terms[0]?.id
  const open = async () => { setOpening(true); try { const id = await all.open(target, name); if (id) setCurrent(id) } finally { setOpening(false) } }
  const [warned, setWarned] = useState(() => saved.get(WARNED) === '1')
  const start = async () => {
    if (all.locked && !await confirm(device)) return
    // Um que já estava aberto, talvez em outro aparelho, volta no lugar de um novo.
    const items = await all.refresh()
    if (items && !here(items).length) await open()
  }
  const begin = useRef(start), told = useRef(onDirect)
  useEffect(() => { begin.current = start; told.current = onDirect })
  const ready = direct && !all.list.isFetching
  useEffect(() => { if (ready) { told.current(); void attempt(begin.current) } }, [ready])
  if (!active && all.locked) return (
    <Empty icon={KeyRound} title={t('Terminal protegido')} action={<Button variant="primary" onClick={() => void attempt(async () => { if (await confirm(device)) await all.refresh() })}>{t('Confirmar senha')}</Button>}>{t('O terminal dá controle total desta máquina, então a senha é pedida de novo. Vale por 1 hora e se renova com o uso.')}</Empty>
  )
  if (!active) return (
    <Empty icon={SquareTerminal} title={all.list.error ? t('Terminal indisponível') : name ? t('Entrar em {{machine}} por ssh', { machine }) : t('Terminal na pasta da conversa')} action={<span className="flex flex-wrap items-center justify-center gap-2"><Button variant="primary" icon={Plus} busy={opening || all.list.isPending} onClick={() => void open()}>{t('Abrir terminal')}</Button>{picker}</span>}>
      {all.list.error ? errorText(all.list.error) : <>{name ? t('Um login comum como {{name}}, com a chave de {{from}}. Continua aberto quando você sai desta tela.', { name, from }) : t('Roda na máquina e continua aberto quando você sai desta tela.')} <SameUser /></>}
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
        {picker}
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
