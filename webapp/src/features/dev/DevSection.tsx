import { Globe, Play, Plus } from 'lucide-react'
import { Hint } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { offText } from '@/features/cloud/moment'
import { opsLock } from '@/features/machines/UnitRow'
import { Trouble, Waiting } from '@/features/machines/state'
import type { ProjectView } from '@/features/projects/ProjectRow'
import { openDialog } from '@/features/shell/feedback'
import { said } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { useMachine } from '@/live/machines'
import { AddressByAi } from './AddressByAi'
import { serversOf, useDev, written } from './data'
import { NoZone, useNewAddress } from './NewAddress'
import { SettingsDialog } from './ServerDialogs'
import { ServerRow, useSwitch } from './ServerRow'

/** Os servidores de desenvolvimento do projeto: estado, endereço, ligar, parar, log e política. */
export function DevSection({ project }: { project: ProjectView }) {
  const t = useT()
  const pc = project.machine
  const machine = useMachine(pc)
  const { data, error, refetch } = useDev(pc)
  const { busy, run } = useSwitch(pc)
  const newAddress = useNewAddress()
  if (machine.outdated) return null
  const servers = serversOf(data?.items, project.id), found = data?.found?.find(item => item.project === project.id)
  const runs = machine.can.includes('runtime.run'), manage = machine.can.includes('projects.manage'), lock = opsLock(machine)
  const configure = () => void openDialog(null, (_finish, cancel) => <SettingsDialog pc={pc} project={project.id} command={found?.command} onClose={cancel} />)
  return (
    <section aria-label={t('Servidor de dev')} className="grid gap-3 border-t pt-4">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2"><h3>{t('Servidor de dev')}</h3>{runs ? <Button size="sm" variant="ghost" icon={Globe} onClick={() => void newAddress(pc, project.id)}>{t('Criar endereço')}</Button> : null}</div>
      {machine.state !== 'online' ? <Hint>{offText(machine)} {t('Os servidores aparecem quando ela voltar.')}</Hint>
        : error && !data ? <Trouble error={error} pc={pc} what={t('Não deu para ler os servidores de dev.')} retry={refetch} /> : !data ? <Waiting count={1} className="h-24" /> : <>
          {servers.length && !data.zone ? <NoZone pc={pc} /> : null}
          {data.zone && !data.zone.ready ? <p role="status" className="rounded-lg bg-warn-soft px-3 py-2 text-sm">{data.zone.reason ? said(data.zone.reason) : t('Os endereços desta máquina ainda não respondem.')}</p> : null}
          {servers.length ? <ul className="grid gap-2">{servers.map(server => <ServerRow key={server.id} server={server} machine={machine} />)}</ul> : null}
          {servers.some(server => !server.card) ? null : found ? (
            <div data-found className="grid gap-2.5 rounded-xl border border-dashed p-3 text-sm">
              <p className="text-muted">{t('O OTG achou este comando no projeto. Ele roda na sua máquina quando você ligar.')}</p>
              <code className="rounded-lg bg-bg px-2.5 py-1.5 font-mono text-[0.8rem] [overflow-wrap:anywhere]">{written(found.command)}</code>
              <div className="flex flex-wrap gap-2">{runs ? <Button size="sm" variant="primary" icon={Play} busy={busy === 'up'} disabled={Boolean(lock)} title={lock} onClick={() => void run('up', { action: 'up', project: project.id, name: found.name })}>{t('Ligar')}</Button> : null}{manage ? <Button size="sm" disabled={Boolean(lock)} title={lock} onClick={configure}>{t('Mudar o comando')}</Button> : null}</div>
            </div>
          ) : <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><Hint className="min-w-0 flex-1 basis-52">{t('Nenhum comando de desenvolvimento achado na pasta do projeto.')}</Hint>{manage ? <Button size="sm" icon={Plus} disabled={Boolean(lock)} title={lock} onClick={configure}>{t('Informar o comando')}</Button> : null}</div>}
        </>}
      <AddressByAi project={project} />
    </section>
  )
}
