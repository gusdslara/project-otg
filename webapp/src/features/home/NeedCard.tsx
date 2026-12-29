import { RotateCcw } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Plate } from '@/components/Brand'
import { cardPath } from '@/components/CardLink'
import { ItemCard, Whence } from '@/components/ItemCard'
import { Origin } from '@/components/Origin'
import { SituationIcon } from '@/components/Situation'
import { Expires } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { liveFor } from '@/features/auth/access'
import { AddressRequest, useAddressRequest } from '@/features/dev/AddressRequest'
import { isDeny, optionVariant, useDecide, type Option } from '@/features/inbox/decide'
import type { InboxItem } from '@/features/inbox/model'
import { cardMachine, useCardState } from '@/features/kanban/away'
import { CardFacts, CardPlate } from '@/features/kanban/CardItem'
import { useKanban } from '@/features/kanban/api'
import { StopActions } from '@/features/sessions/StopActions'
import { SessionFacts, SessionWhence } from '@/features/sessions/SessionCard'
import { attempt } from '@/features/shell/feedback'
import { chatPath } from '@/features/shell/nav'
import { heard } from '@/lib/heard'
import { useT } from '@/lib/i18n'
import { situationInfo } from '@/lib/situations'
import { safeUrl } from '@/lib/utils'
import { useMachine } from '@/live/machines'

/**
 * O que espera a pessoa, no tamanho do Painel: o tipo, de onde é, uma linha do que se pede e até 3 respostas. O pedido completo
 * (PendingCard) fica na conversa e em Sessões; responder usa a mesma regra. Só o que expira tem borda âmbar.
 */
export function NeedCard({ item }: { item: InboxItem }) {
  return item.kind === 'pending' ? <Ask item={item} /> : item.kind === 'session' ? <Stopped item={item} /> : <Waiting item={item} />
}
const Kind = ({ item, text }: { item: InboxItem; text?: string }) => {
  const t = useT()
  return <span className="flex min-w-0 items-center gap-1.5 text-[0.8rem] font-semibold"><SituationIcon value={item.situation} decorative /><span className="truncate">{text ?? t(situationInfo(item.situation).label)}</span></span>
}
/** O cartão do item dentro da moldura do pedido: sem borda, e com a folga de cima contando para o toque no título. */
const inside = 'rounded-none border-0 bg-transparent p-0 pt-2.5'
const Top = ({ children }: { children: React.ReactNode }) => <div className="flex items-center justify-between gap-2">{children}</div>
const Actions = ({ children }: { children: React.ReactNode }) => <div className="relative z-1 mt-1 flex flex-wrap items-center gap-2">{children}</div>

function Ask({ item }: { item: Extract<InboxItem, { kind: 'pending' }> }) {
  const t = useT()
  const { pending } = item
  const { row, pc } = pending
  const machine = useMachine(pc)
  const { sending, decide, choose } = useDecide(pending, pc)
  const path = chatPath(pc, pending.session)
  const can = machine.can.includes('sessions.write')
  const question = pending.questions?.[0]
  const short = pending.kind === 'question' && pending.questions?.length === 1 && !question!.multiSelect && question!.options?.length && question!.options.length <= 3 && question!.options.every(option => option.label.length <= 24)
  return (
    <div className="grid content-start rounded-xl border border-warn/60 bg-surface p-3" data-need={pending.kind} aria-busy={sending}>
      <Top><Kind item={item} />{pending.expiry ? <Expires until={pending.expiry} skew={liveFor(pc)?.skew} /> : null}</Top>
      <ItemCard to={path} title={row?.title ?? pending.title ?? t('Conversa')} plate={<Plate id={row?.agent ?? 'terminal'} title={row ? '' : undefined} />} className={inside}>
        {row ? <SessionFacts row={row} /> : null}
        <Origin pc={pc} />
      </ItemCard>
      <fieldset disabled={sending} className="mt-2 grid min-w-0 gap-2 disabled:opacity-60">
        {pending.kind === 'permission' ? <Permission text={pending.summary ?? ''} detail={pending.detail} options={can ? pending.options ?? [] : []} deploy={machine.role === 'deploy' ? machine.name : undefined} choose={choose} deny={can ? () => void decide({ cancelled: true }) : undefined} path={path} />
          : <>
            <p className="line-clamp-3 text-sm [overflow-wrap:anywhere]">{question?.question ?? pending.title ?? t('A IA mandou um formulário.')}</p>
            <Actions>
              {short && can ? question!.options!.map(option => <Button key={option.label} size="sm" variant="tonal" title={option.description} onClick={() => void decide({ answers: { [question!.question]: option.label } })}>{option.label}</Button>) : null}
              <LinkButton size="sm" variant={short && can ? 'ghost' : 'primary'} href={'#' + path}>{short && can ? t('Outra resposta') : can ? t('Responder') : t('Abrir conversa')}</LinkButton>
            </Actions>
          </>}
      </fieldset>
    </div>
  )
}

/** O comando em uma linha. Quando ele não cabe, ou há mais para ver, o botão de permitir só aparece depois de abrir: ninguém aprova o que não leu. */
function Permission({ text, detail, options, deploy, choose, deny, path }: { text: string; detail?: string; options: Option[]; deploy?: string; choose(option: Option): void; deny?(): void; path: string }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [cut, setCut] = useState(false)
  const line = useRef<HTMLPreElement>(null)
  const more = Boolean(detail && detail !== text) || text.includes('\n')
  useLayoutEffect(() => {
    const element = line.current
    if (!element || open) return
    const measure = () => setCut(element.scrollWidth > element.clientWidth + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [open, text])
  const hidden = !open && (more || cut)
  // Permitir em destaque, negar, e o que sobra (na sessão, sempre) como texto: três respostas no máximo.
  const allow = options.find(option => option.kind === 'once') ?? options.find(option => !isDeny(option))
  const refuse = options.find(isDeny)
  const other = options.find(option => option !== allow && !isDeny(option) && option.kind === 'session') ?? options.find(option => option !== allow && !isDeny(option))
  return (
    <>
      {text ? <pre ref={line} data-command className={open ? 'max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-bg px-2.5 py-1.5 font-mono text-[0.78rem] [overflow-wrap:anywhere]' : 'truncate rounded-lg bg-bg px-2.5 py-1.5 font-mono text-[0.78rem]'} tabIndex={open ? 0 : undefined}>{open && detail && detail !== text ? text + '\n\n' + detail : open ? text : text.split('\n')[0]}</pre> : null}
      <Actions>
        {hidden ? <Button size="sm" variant="primary" onClick={() => setOpen(true)}>{t('Ver o comando')}</Button>
          : allow ? <Button size="sm" variant="primary" onClick={() => choose(allow)}>{deploy ? t('Permitir em {{machine}}', { machine: deploy }) : heard(allow.label)}</Button> : null}
        {refuse ? <Button size="sm" variant={optionVariant(refuse)} onClick={() => choose(refuse)}>{heard(refuse.label)}</Button> : deny ? <Button size="sm" variant="danger" onClick={deny}>{t('Negar')}</Button> : null}
        {!hidden && other ? <Button size="sm" variant="ghost" onClick={() => choose(other)}>{heard(other.label)}</Button> : null}
        {options.length || deny ? null : <LinkButton size="sm" href={'#' + path}>{t('Abrir conversa')}</LinkButton>}
      </Actions>
    </>
  )
}

function Stopped({ item }: { item: Extract<InboxItem, { kind: 'session' }> }) {
  const t = useT()
  const { row, view, card } = item
  const machine = useMachine(row.pc)
  const pr = safeUrl(card?.pr?.url)
  const review = item.situation === 'review' || item.situation === 'publish'
  const again = !review && machine.can.includes('sessions.write') && machine.state === 'online'
  return (
    <div className="grid content-start rounded-xl border bg-surface p-3" data-need={item.situation}>
      <Top><Kind item={item} /></Top>
      <ItemCard to={chatPath(row.pc, row.id)} title={row.title} plate={<Plate id={row.agent} />} className={inside}><SessionFacts row={row} /><SessionWhence row={row} /></ItemCard>
      <div className="mt-2 grid gap-2">
        {view.text ? <p className="line-clamp-2 text-sm [overflow-wrap:anywhere]">{view.text}</p> : null}
        <Actions>
          {again ? <StopActions pc={row.pc} id={row.id} situation={item.situation} waits={Boolean(row.retry)} card={card?.origin === 'session' ? card : undefined} /> : null}
          {review && card ? <LinkButton size="sm" variant="primary" href={'#' + cardPath(card.id)}>{t('Abrir o card')}</LinkButton> : null}
          {review && pr ? <LinkButton size="sm" variant="ghost" href={pr} target="_blank" rel="noopener noreferrer">{t('Abrir o PR')}</LinkButton> : null}
          <LinkButton size="sm" variant={again || review ? 'ghost' : 'primary'} href={'#' + chatPath(row.pc, row.id)}>{t('Abrir conversa')}</LinkButton>
        </Actions>
      </div>
    </div>
  )
}

function Waiting({ item }: { item: Extract<InboxItem, { kind: 'card' }> }) {
  const t = useT()
  const navigate = useNavigate()
  const { card } = item
  const machine = cardMachine(card)
  const pr = safeUrl(card.pr?.url)
  const address = useAddressRequest(card), { text } = useCardState(card)
  // O card de uma conversa segue ou se encerra daqui mesmo; o que falhou no quadro volta para a fila.
  const talk = card.origin === 'session' && !address && item.situation !== 'question' && item.situation !== 'permission' ? card.session : undefined
  const { action } = useKanban(), [busy, setBusy] = useState(false), failed = card.origin === 'board' && card.flag === 'failed'
  return (
    <div className="grid content-start rounded-xl border bg-surface p-3" data-need={item.situation}>
      <Top><Kind item={item} text={address && t('A IA pediu um endereço')} /></Top>
      <ItemCard to={cardPath(card.id)} title={card.title} plate={<CardPlate />} className={inside}><CardFacts card={card} />{machine ? <Whence pc={machine} pr={card.pr} /> : null}</ItemCard>
      <div className="mt-2 grid gap-2">
        {address ? <AddressRequest card={card} request={address} /> : text ? <p className="line-clamp-2 text-sm [overflow-wrap:anywhere]">{text}</p> : null}
        <Actions>
          {talk ? <StopActions pc={talk.host} id={talk.id} situation={item.situation} card={card} /> : failed ? <Button size="sm" variant="primary" icon={RotateCcw} busy={busy} onClick={() => { setBusy(true); void attempt(() => action(card, 'retry')).finally(() => setBusy(false)) }}>{t('Tentar de novo')}</Button> : null}
          <Button size="sm" variant={address || talk || failed ? 'ghost' : 'primary'} onClick={() => void navigate(cardPath(card.id))}>{t('Abrir o card')}</Button>
          {pr ? <LinkButton size="sm" variant="ghost" href={pr} target="_blank" rel="noopener noreferrer">{t('Abrir o PR')}</LinkButton> : null}
          {card.session ? <LinkButton size="sm" variant="ghost" href={'#' + chatPath(card.session.host, card.session.id)}>{t('Abrir conversa')}</LinkButton> : null}
        </Actions>
      </div>
    </div>
  )
}
