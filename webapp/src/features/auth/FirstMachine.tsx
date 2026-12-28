import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Expires, Field, Hint, Input } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { copy } from '@/features/shell/feedback'
import { rootRequest } from '@/lib/api'
import type { Enrollment, RelayReply } from '@/lib/contract'
import { useT } from '@/lib/i18n'
import { arrive, logout, type Access } from './access'
import { AuthForm, text } from './AuthForm'

const slug = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
/**
 * Quem entrou e ainda não alcança máquina nenhuma. O console inteiro fala com uma máquina: até haver uma, esta tela espera por ela.
 * O administrador cadastra; os outros esperam alguém dar acesso.
 */
export function FirstMachine({ waiting }: { waiting: NonNullable<Access['waiting']> }) {
  const t = useT()
  const { device, user } = waiting
  const [enrollment, setEnrollment] = useState<Enrollment>()
  const { data } = useQuery({ queryKey: ['first-machine', device.token], refetchInterval: 3000, retry: false, queryFn: ({ signal }) => rootRequest<RelayReply['GET machines']>(device, 'machines', undefined, { signal }) })
  const ready = data?.items.some(machine => machine.state === 'online') ?? false
  useEffect(() => { if (ready && data) arrive(data.items) }, [ready, data])
  const out = <Button variant="ghost" onClick={() => void logout()}>{t('Sair')}</Button>
  const known = data?.items ?? []
  if (user.role !== 'admin') return (
    <div className="grid gap-4"><h1>{t('Falta liberar uma máquina')}</h1>
      <p className="text-sm text-muted">{known.length ? t('As máquinas que você alcança estão sem conexão. Esta tela abre sozinha quando uma voltar.') : t('A sua conta está pronta, mas ainda não alcança nenhuma máquina. Peça a um administrador. Esta tela abre sozinha.')}</p>
      {known.length ? <Button onClick={() => arrive(known)}>{t('Abrir assim mesmo')}</Button> : null}{out}</div>
  )
  if (enrollment || known.length) return (
    <div className="grid gap-4"><h1>{t('Esperando a máquina')}</h1>
      {enrollment ? <>
        <p className="text-sm text-muted">{t('Rode este comando no terminal da máquina. Ele instala o OTG e a conecta.')}</p>
        <pre tabIndex={0} aria-label={t('Comando de instalação')} className="overflow-x-auto rounded-xl bg-surface-2 p-3 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{enrollment.command || enrollment.code}</pre>
        <Button className="justify-self-start" onClick={() => void copy(enrollment.command || enrollment.code)}>{t('Copiar')}</Button>
        {/* O código fica fora do comando para não parar no histórico do terminal: o instalador o pede. */}
        {enrollment.command ? <div className="grid gap-1.5">
          <p className="text-sm text-muted">{t('Quando o instalador pedir, digite este código. Ele vale uma vez.')}</p>
          <div className="flex flex-wrap items-center gap-3"><output aria-label={t('Código da máquina')} className="font-mono text-base font-semibold select-all [overflow-wrap:anywhere]">{enrollment.code}</output><Button onClick={() => void copy(enrollment.code)}>{t('Copiar código')}</Button></div>
        </div> : null}
        <Expires until={enrollment.expiresAt} />
      </> : <p className="text-sm text-muted">{t('{{count}} máquinas cadastradas, todas sem conexão.', { count: known.length })}</p>}
      <Hint role="status">{t('Esta tela abre sozinha quando ela conectar.')}</Hint>
      <div className="flex flex-wrap gap-2">{known.length ? <Button onClick={() => arrive(known)}>{t('Abrir assim mesmo')}</Button> : null}{out}</div>
    </div>
  )
  return (
    <AuthForm title={t('Conecte a primeira máquina')} lead={t('Pode ser este servidor, o seu computador ou uma VPS. As outras entram depois, em Máquinas.')} action={t('Gerar o comando')} extra={out}
      submit={async data => { const name = text(data, 'name').trim(); setEnrollment(await rootRequest<Enrollment>(device, 'machines', { id: slug(name) || 'maquina', name, role: 'dev' })) }}>
      <Field label={t('Nome da máquina')} hint={t('Como ela aparece no console. Dá para trocar depois.')}><Input name="name" required maxLength={60} autoComplete="off" autoFocus /></Field>
    </AuthForm>
  )
}
