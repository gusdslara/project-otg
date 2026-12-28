import { ArrowUpCircle, CircleAlert, KeyRound, Lock, PowerOff, ShieldX, Unplug, type LucideIcon } from 'lucide-react'
import { Empty } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { elevate } from '@/features/auth/elevate'
import { isResting } from '@/features/cloud/moment'
import { attempt } from '@/features/shell/feedback'
import { requestAccess } from '@/features/shell/request-access'
import { openSheet } from '@/features/shell/sheets'
import { ApiError, errorText, problemOf, type Problem as Kind } from '@/lib/api'
import { msg, useT } from '@/lib/i18n'
import { useDevice } from '@/live/hooks'
import { useMachine } from '@/live/machines'

const looks: Record<Kind, { icon: LucideIcon; title: string }> = {
  password: { icon: KeyRound, title: msg('Confirme a senha para ver') },
  capability: { icon: ShieldX, title: msg('Seu perfil não abre isto') },
  lock: { icon: Lock, title: msg('Travado nesta máquina') },
  outdated: { icon: ArrowUpCircle, title: msg('Atualize o OTG desta máquina') },
  offline: { icon: Unplug, title: msg('Sem conexão') },
  missing: { icon: CircleAlert, title: msg('Não encontrado') },
  other: { icon: CircleAlert, title: msg('Não deu para ler') },
}
/**
 * O lugar de um conteúdo que o servidor recusou, sempre com o próximo passo: confirmar a senha, pedir acesso, atualizar, reconectar ou tentar de novo.
 *
 *   if (query.error || !query.data) return <Problem error={query.error} pc={pc} retry={query.refetch} />
 *
 * Sem erro, o conteúdo não veio porque a máquina nem foi consultada (useRead): sem conexão ou com um OTG antigo. É isso que ele diz.
 */
export function Problem({ error, pc, retry }: { error: unknown; pc?: string; retry?(): unknown }) {
  const t = useT()
  const device = useDevice(pc)
  const machine = useMachine(pc ?? '')
  const gap = !error && pc ? machine.state !== 'online' ? 'offline' : machine.outdated ? 'outdated' : undefined : undefined
  const kind = gap ?? problemOf(error)
  // Parada pelo provedor não há o que reconectar: na página dela está o botão de ligar.
  if (gap === 'offline' && isResting(machine.power)) return <Empty icon={PowerOff} title={machine.power?.state === 'suspended' ? t('Suspensa') : t('Máquina parada')}>{t('O que ela mostra aqui volta quando ela ligar.')}</Empty>
  const { icon, title } = looks[kind]
  const capability = error instanceof ApiError ? error.body.capability : undefined
  const again = retry ? <Button onClick={() => void retry()}>{t('Tentar de novo')}</Button> : null
  const action = kind === 'password' && device ? <Button variant="primary" onClick={() => void attempt(async () => { if (await elevate(device)) await retry?.() })}>{t('Confirmar senha')}</Button>
    : kind === 'capability' && capability && pc ? <Button onClick={() => void requestAccess(pc, capability)}>{t('Pedir acesso')}</Button>
    : kind === 'outdated' && pc ? <Button onClick={() => openSheet('conectar', pc)}>{t('Como atualizar')}</Button>
    : kind === 'offline' && pc ? <Button onClick={() => openSheet('conectar', pc)}>{t('Como reconectar')}</Button>
    : kind === 'lock' ? null : again
  return <Empty icon={icon} title={t(title)} action={action}>{gap === 'offline' ? t('O que ela mostra aqui volta quando ela conectar.') : gap ? t('O OTG desta máquina é anterior à versão 3: ele não mede nem administra.') : errorText(error)}</Empty>
}
