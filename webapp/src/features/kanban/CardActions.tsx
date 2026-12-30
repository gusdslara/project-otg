import { useQueryClient } from '@tanstack/react-query'
import { Check, CircleAlert, CircleHelp, LoaderCircle, MessagesSquare, PackageCheck, Play, ShieldCheck, SquareTerminal, type LucideIcon } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { mayCommand, sessionCommands } from '@/features/commands/commands'
import { CommandsBody } from '@/features/commands/CommandsSheet'
import { attempt, confirmDialog, infoDialog, toast } from '@/features/shell/feedback'
import { liveFor } from '@/features/auth/access'
import { chatPath } from '@/features/shell/nav'
import { errorText } from '@/lib/api'
import { heard, said } from '@/lib/heard'
import { msg, tr, useT } from '@/lib/i18n'
import type { Card, Inventory, SessionDetail } from '@/lib/types'
import { cn, copyText } from '@/lib/utils'
import { keys } from '@/live/live'
import { useMachine } from '@/live/machines'
import { isRunning } from '@/live/reduce'
import { carryOn, goOnText, isStopped, quiet } from '@/features/sessions/over'
import { cardSituation } from '@/lib/situations'
import { needsForce, useKanban } from './api'
import { actionsFor, doubtOf, proofOf } from './model'

/**
 * Concluir, igual no quadro e no card aberto. Sem a prova de que tudo terminou, ou com um pedido da IA em aberto, a pessoa lê o motivo e confirma;
 * se a tela não sabia, a recusa do servidor (409 com force) vira a mesma pergunta.
 */
export function useConclude(card: Card) {
  const actions = useKanban(), [concluding, setBusy] = useState(false)
  const conclude = () => attempt(async () => {
    const sure = (reason: string) => confirmDialog(tr('Concluir mesmo assim?'), reason, tr('Concluir'))
    const doubt = doubtOf(card)
    if (doubt && !await sure(doubt)) return
    setBusy(true)
    const send = async (force: boolean): Promise<boolean> => {
      try { await actions.action(card, 'conclude', force); return true }
      catch (error) {
        if (force || !needsForce(error)) throw error
        return await sure(heard(errorText(error))) && send(true)
      }
    }
    try { if (await send(Boolean(doubt))) { toast(tr('Card concluído.')); quiet(card, cardSituation(card) === 'working') } } finally { setBusy(false) }
  })
  return { conclude, concluding }
}

const cell = 'group/cell flex min-w-0 items-center text-left font-medium text-ink transition-colors hover:bg-surface-2 active:bg-surface-2 focus-visible:-outline-offset-2 [&_svg]:shrink-0'
const size = (roomy?: boolean) => roomy ? 'min-h-14 gap-3 px-3.5 py-2 text-sm [&_svg]:size-5' : 'min-h-9 gap-2 px-2.5 text-[0.8rem] pointer-coarse:min-h-11 [&_svg]:size-4'
function Inside({ icon: Icon, hint, tone, children }: { icon: LucideIcon; hint?: string; tone?: string; children: ReactNode }) {
  return <><Icon aria-hidden className={cn('text-muted transition-colors group-hover/cell:text-ink', tone)} /><span className="grid min-w-0"><span className="truncate">{children}</span>{hint ? <span aria-hidden className="truncate text-xs font-normal text-muted">{hint}</span> : null}</span></>
}

/** Copia, num toque, o ssh que já abre esta conversa. O que a tela não sabe montar se resolve nos comandos, com o motivo. */
function CopySsh({ card, roomy }: { card: Card; roomy?: boolean }) {
  const t = useT(), queries = useQueryClient(), { host, id } = card.session!, machine = useMachine(host), [done, setDone] = useState(false), [busy, setBusy] = useState(false)
  useEffect(() => { if (!done) return; const timer = setTimeout(() => setDone(false), 2000); return () => clearTimeout(timer) }, [done])
  if (!mayCommand(machine)) return null
  const press = async () => {
    const more = () => void infoDialog(tr('Continuar no terminal'), <CommandsBody pc={host} item={'s/' + id} />)
    // Lida só na hora: um observador por card redesenharia o quadro inteiro a cada mudança da máquina. A lista nem sempre traz a pasta: aí se pergunta à máquina.
    let session = queries.getQueryData<Inventory>(keys.inventory(host))?.sessions.find(item => item.id === id), path = session?.cwd
    if (!session || !path) {
      setBusy(true)
      const detail = await queries.fetchQuery<SessionDetail>({ queryKey: keys.session(host, id), staleTime: 5000, retry: false, queryFn: ({ signal }) => liveFor(host)!.fetchSession(id, signal) }).catch(() => undefined).finally(() => setBusy(false))
      session = detail?.session
      path = detail?.cwd ?? session?.cwd
    }
    if (!session || !path) return more()
    const running = isRunning(session), { direct } = sessionCommands(machine, session, path, running)
    if ('why' in direct) { toast(said(direct.why), 'warn'); return more() }
    if (!await copyText(direct.command)) return more()
    setDone(true)
    if (running) toast(tr('Copiado. A IA ainda trabalha nesta conversa pelo OTG: espere ela terminar.'))
  }
  return (
    <button type="button" disabled={busy} aria-busy={busy || undefined} onClick={() => void press()} title={t('Copiar o ssh que já abre a conversa')} className={cn(cell, size(roomy))}>
      <Inside icon={busy ? LoaderCircle : done ? Check : SquareTerminal} tone={busy ? 'animate-spin' : done ? 'text-accent' : undefined} hint={roomy ? t('Cole no seu terminal: já abre nesta conversa') : undefined}>{done ? t('Copiado') : t('Copiar SSH')}</Inside>
      <span role="status" className="sr-only">{done ? t('Copiado') : ''}</span>
    </button>
  )
}

/** As duas portas da conversa, lado a lado e com uma divisória: por aqui ou pelo terminal. Numa coluna estreita, uma embaixo da outra. */
export function SessionBar({ card, roomy }: { card: Card; roomy?: boolean }) {
  const t = useT()
  if (!card.session) return null
  return (
    <div className="@container relative z-1 overflow-hidden rounded-lg border border-line-strong bg-surface">
      <div className={cn('grid divide-y divide-line-strong', roomy ? '@min-[28rem]:auto-cols-fr @min-[28rem]:grid-flow-col @min-[28rem]:grid-cols-none @min-[28rem]:divide-x @min-[28rem]:divide-y-0' : '@min-[16rem]:auto-cols-fr @min-[16rem]:grid-flow-col @min-[16rem]:grid-cols-none @min-[16rem]:divide-x @min-[16rem]:divide-y-0')}>
        <Link to={chatPath(card.session.host, card.session.id)} className={cn(cell, size(roomy))}><Inside icon={MessagesSquare} hint={roomy ? t('Leia e fale com a IA por aqui') : undefined}>{t('Abrir conversa')}</Inside></Link>
        <CopySsh card={card} roomy={roomy} />
      </div>
    </div>
  )
}

const proofs = {
  checking: { tone: 'busy', icon: LoaderCircle, title: msg('Conferindo se terminou mesmo') },
  complete: { tone: 'ok', icon: ShieldCheck, title: msg('Conferido: nada ficou em aberto') },
  pending: { tone: 'blocked', icon: CircleAlert, title: msg('Ainda falta') },
  unsure: { tone: 'warn', icon: CircleHelp, title: msg('Confira antes de concluir') },
} as const

/** O que a conferência achou e, embaixo, Concluir. Só em destaque quando está provado que terminou. */
export function Conclusion({ card, conclude, busy, roomy }: { card: Card; conclude(): void; busy: boolean; roomy?: boolean }) {
  const t = useT(), proof = proofOf(card), info = proof && proofs[proof], items = proof === 'pending' || proof === 'unsure' ? card.check?.items ?? [] : []
  const shown = roomy ? items : items.slice(0, 3), sure = proof === 'complete'
  const machine = useMachine(card.session?.host ?? ''), [going, setGoing] = useState(false)
  // Parou sem terminar, e a conversa está ao alcance: a IA segue daqui, sem abrir nada.
  const goes = card.session && !sure && proof !== 'checking' && (proof || isStopped(cardSituation(card))) && machine.can.includes('sessions.write') && machine.state === 'online'
  const look = { size: roomy ? 'md' as const : 'sm' as const, className: cn('w-full', roomy && 'sm:w-auto sm:min-w-36') }
  const button = <div className={cn('grid gap-2', roomy && 'sm:justify-items-stretch')}>
    {goes ? <Button {...look} variant="primary" icon={Play} busy={going} onClick={() => { setGoing(true); void carryOn(card.session!.host, card.session!.id, goOnText(card)).finally(() => setGoing(false)) }}>{t('Continuar')}</Button> : null}
    <Button {...look} variant={sure ? 'primary' : 'outline'} icon={PackageCheck} busy={busy} onClick={conclude}>{t('Concluir')}</Button>
  </div>
  if (!info) return <div className="relative z-1 grid">{button}</div>
  return (
    <div data-tone={info.tone} data-proof={proof} className={cn('relative z-1 grid rounded-lg border border-tone/45 bg-tone-soft', roomy ? 'gap-3 p-3.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center' : 'gap-2 p-2')}>
      <div className="grid min-w-0 gap-1">
        <p className={cn('flex min-w-0 items-start gap-1.5 font-semibold text-tone-ink', roomy ? 'text-sm' : 'text-xs leading-5')}><info.icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', proof === 'checking' && 'animate-spin motion-reduce:animate-none')} /><span className="min-w-0">{t(info.title)}</span></p>
        {shown.length ? <ul aria-label={t('O que ficou em aberto')} className={cn('grid gap-1 pl-5.5 text-ink', roomy ? 'text-sm' : 'text-xs leading-5')}>{shown.map(item => <li key={item} className={cn('list-disc marker:text-tone [overflow-wrap:anywhere]', !roomy && 'line-clamp-2')}>{heard(item)}</li>)}</ul> : null}
        {shown.length < items.length ? <p className="pl-5.5 text-xs text-muted">{t('e mais {{count}}', { count: items.length - shown.length })}</p> : null}
        {proof === 'unsure' && !items.length ? <p className={cn('pl-5.5 text-muted', roomy ? 'text-sm' : 'text-xs')}>{t('Esta máquina não conferiu se a IA terminou tudo.')}</p> : null}
      </div>
      {button}
    </div>
  )
}

/** O pé do card no quadro. Um card sem conversa não tem nada aqui. */
export function TileActions({ card }: { card: Card }) {
  const { conclude, concluding } = useConclude(card), may = actionsFor(card).main.includes('conclude')
  if (!card.session && !may) return null
  return <div className="grid gap-2 border-t pt-2">{may || concluding || proofOf(card) === 'checking' ? <Conclusion card={card} conclude={conclude} busy={concluding} /> : null}<SessionBar card={card} /></div>
}
