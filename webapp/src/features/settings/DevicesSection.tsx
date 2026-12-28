import { useQuery } from '@tanstack/react-query'
import { KeyRound, Smartphone } from 'lucide-react'
import { Badge, Hint, Mono, Section, Skeletons, Toggle } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { PAIRED_ACCESS } from '@/features/auth/AuthPage'
import { elevate } from '@/features/auth/elevate'
import { deviceCode } from '@/features/auth/WaitingApproval'
import { attempt, confirmDialog, toast } from '@/features/shell/feedback'
import { errorText, needsPassword, request } from '@/lib/api'
import type { PairedDevice } from '@/lib/contract'
import { msg, tr, useT } from '@/lib/i18n'
import type { Device } from '@/lib/types'
import { useMachine } from '@/live/machines'

const WHY = msg('A lista de aparelhos diz quem tem acesso à máquina.')
/** Navegadores, celulares e relógios pareados com uma máquina: aprovar e liberar o terminal são de quem administra pessoas; tirar o acesso, de quem vê a lista. */
export function DevicesSection({ device }: { device: Device }) {
  const t = useT()
  const list = useQuery({ queryKey: ['devices', device.id], retry: false, queryFn: ({ signal }) => request<{ items: PairedDevice[] }>(device, 'devices', undefined, { signal }) })
  const change = (body: object, done: string) => attempt(async () => { await request(device, 'devices', body, { password: WHY }); toast(done); await list.refetch() })
  const manages = useMachine(device.id).can.includes('users.manage')
  const locked = needsPassword(list.error)
  return (
    <Section title={t('Aparelhos')} icon={Smartphone} count={locked ? undefined : list.data?.items.length}>
      <Hint>{t(PAIRED_ACCESS)}</Hint>
      {locked ? <div className="flex flex-wrap items-center justify-between gap-3"><Hint>{t('Confirme a senha para ver quem tem acesso a esta máquina.')}</Hint><Button icon={KeyRound} onClick={() => void attempt(async () => { if (await elevate(device, WHY)) await list.refetch() })}>{t('Confirmar senha')}</Button></div>
        : list.isPending ? <Skeletons count={2} />
        : list.error ? <Hint>{errorText(list.error)}</Hint>
        : list.data.items.length ? <ul className="divide-y border-y">{list.data.items.map(item => (
          <li key={item.id} className="grid gap-x-4 gap-y-1 py-2 sm:grid-cols-[1fr_auto_auto] sm:items-center">
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 font-medium"><span className="min-w-0 truncate">{item.name}</span><Mono className="text-xs font-normal text-muted" title={t('Código do aparelho')}>{deviceCode(item.id)}</Mono>{item.terminal ? <Badge tone="warn">{t('Terminal liberado')}</Badge> : null}{item.pending ? <Badge tone="warn">{t('Espera aprovação')}</Badge> : null}</span>
            {!manages ? <span className="hidden sm:block" /> : item.pending ? <Button size="sm" variant="primary" className="justify-self-start" onClick={() => void attempt(async () => {
              if (await confirmDialog(tr('Aprovar {{name}}?', { name: item.name }), tr('Código {{code}}. Confira se é o mesmo que o aparelho mostra ao abrir o console: o nome quem escolheu foi ele. Aprovado, ele age em seu nome nesta máquina e abre todos os projetos e as suas conversas gerais.', { code: deviceCode(item.id) }), tr('Aprovar'))) await change({ action: 'approve', device: item.id }, tr('{{name}} foi aprovado.', { name: item.name }))
            })}>{t('Aprovar')}</Button> : <Toggle label={t('Terminal')} checked={item.terminal} onChange={next => void attempt(async () => {
              if (next && !await confirmDialog(tr('Liberar o terminal para {{name}}?', { name: item.name }), tr('Esse aparelho passa a ter controle total desta máquina, sem pedir a senha.'), tr('Liberar'))) return
              await change({ action: 'terminal', device: item.id, allowed: next }, next ? tr('Terminal liberado para {{name}}.', { name: item.name }) : tr('Terminal bloqueado para {{name}}.', { name: item.name }))
            })} />}
            <Button size="sm" variant="danger" className="justify-self-start" onClick={() => void attempt(async () => { if (await confirmDialog(tr('Revogar {{name}}?', { name: item.name }), tr('O aparelho perde o acesso na hora e precisa ser pareado de novo.'), tr('Revogar'), true)) await change({ action: 'revoke', device: item.id }, tr('{{name}} foi revogado.', { name: item.name })) })}>{t('Revogar')}</Button>
          </li>))}</ul>
        : <Hint>{t('Nenhum aparelho pareado com esta máquina.')}</Hint>}
    </Section>
  )
}
