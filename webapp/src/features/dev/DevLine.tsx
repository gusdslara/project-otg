import { Play } from 'lucide-react'
import { Copy } from '@/components/Copy'
import { Button } from '@/components/ui/button'
import { opsLock } from '@/features/machines/UnitRow'
import type { ProjectView } from '@/features/projects/ProjectRow'
import { openDialog } from '@/features/shell/feedback'
import { said } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { useMachine } from '@/live/machines'
import { bare, isOn, serversOf, useDev, written } from './data'
import { OpenAddress } from './OpenAddress'
import { LogDialog } from './ServerDialogs'
import { ServerState, SwitchButton, useSwitch } from './ServerRow'

/** O servidor de dev, na linha do projeto aberto: estado, endereço, Ligar e Parar. O resto fica na aba Serviços do painel. */
export function DevLine({ project }: { project: ProjectView }) {
  const t = useT()
  const pc = project.machine
  const machine = useMachine(pc)
  const { data } = useDev(pc)
  const { busy, run } = useSwitch(pc)
  const servers = serversOf(data?.items, project.id), found = data?.found?.find(item => item.project === project.id)
  if (machine.state !== 'online' || !servers.length && !found) return null
  const runs = machine.can.includes('runtime.run'), lock = opsLock(machine)
  return (
    <div data-dev className="grid gap-x-4 gap-y-1 border-t pt-3 text-sm @min-[30rem]:grid-cols-[7rem_minmax(0,1fr)]">
      <span className="text-[0.8rem] text-muted @min-[30rem]:py-1.5">{t('Servidor de dev')}</span>
      <div className="grid min-w-0 gap-2">
        {servers.map(server => (
          <div key={server.id} data-server={server.id} data-state={server.state} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            {servers.length > 1 ? <strong className="font-medium">{server.name}</strong> : null}<ServerState server={server} />
            {server.url ? <Copy value={server.url} className="font-mono text-[0.8rem]"><span className="min-w-0 [overflow-wrap:anywhere]">{bare(server.url)}</span></Copy> : null}
            <span className="ml-auto flex items-center gap-1.5">{isOn(server) ? <OpenAddress pc={pc} server={server} /> : null}{runs ? <SwitchButton pc={pc} server={server} lock={lock} /> : null}</span>
            {server.error ? <p className="flex basis-full flex-wrap items-center gap-x-2 text-[0.8rem] text-danger [overflow-wrap:anywhere]">{said(server.error)}{runs ? <Button size="sm" variant="link" className="justify-start px-0 pointer-coarse:px-0" onClick={() => void openDialog(null, (_finish, cancel) => <LogDialog pc={pc} server={server} onClose={cancel} />)}>{t('Ver o log')}</Button> : null}</p> : null}
          </div>
        ))}
        {!servers.length && found ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5"><code className="min-w-0 flex-1 basis-32 font-mono text-[0.8rem] [overflow-wrap:anywhere]">{written(found.command)}</code>
            {runs ? <Button size="sm" variant="tonal" icon={Play} busy={busy === 'up'} disabled={Boolean(lock)} title={lock} onClick={() => void run('up', { action: 'up', project: project.id, name: found.name })}>{t('Ligar')}</Button> : null}</div>
        ) : null}
      </div>
    </div>
  )
}
