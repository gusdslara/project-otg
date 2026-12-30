import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, ExternalLink, Globe, Link2, Link2Off, Lock } from 'lucide-react'
import { useState } from 'react'
import type { ShareState } from '../../../../shared/share'
import { Hint, Input } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { copy } from '@/features/shell/feedback'
import { errorText, rootRequest } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { when } from '@/lib/time'
import type { Device } from '@/lib/types'

/** O endereço que se manda a alguém. O segredo vai depois do "#": o navegador não o envia ao servidor ao abrir a página, nem a outros sites. */
export const sharedUrl = (token: string) => location.origin + '/#/compartilhado/' + token
const pathOf = (pc: string, session: string) => 'machines/' + encodeURIComponent(pc) + '/shares/' + encodeURIComponent(session)

/**
 * Os arquivos gerados são privados. Aqui quem pode escrever na conversa liga um link: quem tiver o endereço vê e baixa esses arquivos, sem
 * conta, e nada mais da conversa. Desligar apaga o endereço na hora; ligar de novo faz outro.
 */
export function ShareLinkButton({ pc, device, session }: { pc: string; device: Device; session: string }) {
  const t = useT(), client = useQueryClient(), [open, setOpen] = useState(false), key = ['share', pc, session]
  const state = useQuery({ queryKey: key, retry: false, staleTime: 30_000, queryFn: ({ signal }) => rootRequest<ShareState>(device, pathOf(pc, session), undefined, { signal }) })
  const change = useMutation({
    mutationFn: (on: boolean) => rootRequest<ShareState>(device, pathOf(pc, session), on ? {} : undefined, { method: on ? 'POST' : 'DELETE' }),
    onSuccess: data => client.setQueryData(key, data),
  })
  const link = state.data?.link ?? null, url = link ? sharedUrl(link.token) : '', failed = change.error ?? state.error
  return (
    <>
      <Button size="sm" icon={link ? Globe : Link2} data-shared={link ? 'on' : 'off'} onClick={() => { change.reset(); setOpen(true) }}>{link ? t('Link ligado') : t('Compartilhar')}</Button>
      {open ? <Dialog title={t('Compartilhar os arquivos gerados')} onClose={() => setOpen(false)}
        footer={link
          ? <div className="flex w-full flex-wrap items-center gap-2"><Button variant="danger" icon={Link2Off} busy={change.isPending} onClick={() => change.mutate(false)}>{t('Desligar o link')}</Button><span className="flex-1" /><Button onClick={() => setOpen(false)}>{t('Fechar')}</Button></div>
          : <div className="flex w-full flex-wrap items-center justify-end gap-2"><Button onClick={() => setOpen(false)}>{t('Fechar')}</Button><Button variant="primary" icon={Link2} busy={change.isPending} disabled={state.isPending || Boolean(state.error)} onClick={() => change.mutate(true)}>{t('Criar link público')}</Button></div>}>
        <div className="grid min-w-0 gap-3">
          {link ? <>
            <p className="flex items-start gap-2 text-sm"><Globe className="mt-0.5 size-4 shrink-0 text-busy" aria-hidden /><span>{t('Qualquer pessoa com este link vê e baixa os arquivos gerados nesta conversa, sem conta. As mensagens e o resto da pasta não aparecem.')}</span></p>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Input readOnly aria-label={t('Link público')} value={url} className="min-w-0 flex-1 font-mono text-xs" onFocus={event => event.currentTarget.select()} />
              <Button variant="primary" icon={Copy} onClick={() => void copy(url, t('Link copiado.'))}>{t('Copiar')}</Button>
              <LinkButton icon={ExternalLink} href={url} target="_blank" rel="noopener">{t('Abrir')}</LinkButton>
            </div>
            <Hint>{t('Ligado por {{name}}, {{when}}. O link responde enquanto a máquina estiver ligada e {{name}} tiver acesso à conversa.', { name: link.by, when: when(link.at) })}</Hint>
          </> : <>
            <p className="flex items-start gap-2 text-sm"><Lock className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden /><span>{t('Privado: só quem entra no Project OTG e alcança esta conversa vê estes arquivos.')}</span></p>
            <Hint>{t('Com um link público, quem tiver o endereço vê e baixa os arquivos gerados, sem conta. Você desliga quando quiser.')}</Hint>
          </>}
          {failed ? <p role="alert" className="text-sm text-danger">{errorText(failed)}</p> : null}
        </div>
      </Dialog> : null}
    </>
  )
}
