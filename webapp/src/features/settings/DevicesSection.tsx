import { useQuery } from '@tanstack/react-query'
import { KeyRound, Smartphone } from 'lucide-react'
import { Badge, Hint, Section, Skeletons, Toggle } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { PAIRED_ACCESS } from '@/features/auth/AuthPage'
import { canElevate, elevate, refused, withElevation } from '@/features/auth/elevate'
import { attempt, confirmDialog, toast } from '@/features/shell/feedback'
import { request } from '@/lib/api'
import type { Device } from '@/lib/types'

interface Paired { id: string; name: string; terminal: boolean }

/** Navegadores, celulares e relógios pareados com um PC: liberar o terminal ou tirar o acesso. */
export function DevicesSection({ device }: { device: Device }) {
  const allowed = canElevate()
  const list = useQuery({ queryKey: ['devices', device.id], enabled: allowed, retry: false, queryFn: ({ signal }) => request<{ items: Paired[] }>(device, 'devices', undefined, { signal }) })
  const change = (body: object, done: string) => attempt(async () => { await withElevation(() => request(device, 'devices', body)); toast(done); await list.refetch() })
  const locked = refused(list.error)
  return (
    <Section title="Aparelhos" icon={Smartphone} count={locked ? undefined : list.data?.items.length}>
      <Hint>{PAIRED_ACCESS}</Hint>
      {!allowed ? <Hint>Para ver, revogar ou liberar aparelhos, entre no console pelo navegador com a senha do site.</Hint>
        : locked ? <div className="flex flex-wrap items-center justify-between gap-3"><Hint>Confirme a senha para ver quem tem acesso a este PC.</Hint><Button icon={KeyRound} onClick={() => void attempt(async () => { if (await elevate()) await list.refetch() })}>Confirmar senha</Button></div>
        : list.isPending ? <Skeletons count={2} />
        : list.error ? <Hint>{list.error.message}</Hint>
        : list.data.items.length ? <ul className="divide-y border-y">{list.data.items.map(item => (
          <li key={item.id} className="grid gap-x-4 py-2 sm:grid-cols-[1fr_auto_auto] sm:items-center">
            <span className="flex min-w-0 items-center gap-2 font-medium"><span className="truncate">{item.name}</span>{item.terminal ? <Badge tone="warn">Terminal liberado</Badge> : null}</span>
            <Toggle label="Terminal" checked={item.terminal} onChange={next => void attempt(async () => {
              if (next && !await confirmDialog('Liberar o terminal para ' + item.name + '?', 'Esse aparelho passa a ter controle total deste PC, sem pedir a senha.', 'Liberar')) return
              await change({ action: 'terminal', device: item.id, allowed: next }, next ? 'Terminal liberado para ' + item.name + '.' : 'Terminal bloqueado para ' + item.name + '.')
            })} />
            <Button size="sm" variant="danger" className="justify-self-start" onClick={() => void attempt(async () => { if (await confirmDialog('Revogar ' + item.name + '?', 'O aparelho perde o acesso na hora e precisa ser pareado de novo.', 'Revogar', true)) await change({ action: 'revoke', device: item.id }, item.name + ' foi revogado.') })}>Revogar</Button>
          </li>))}</ul>
        : <Hint>Nenhum aparelho pareado com este PC.</Hint>}
    </Section>
  )
}
