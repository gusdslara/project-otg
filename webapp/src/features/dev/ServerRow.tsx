import { Ellipsis, Play, RotateCw, ScrollText, SlidersHorizontal, Square, UsersRound } from 'lucide-react'
import { useState } from 'react'
import { CardLink } from '@/components/CardLink'
import { Copy } from '@/components/Copy'
import { Badge, Dot, Field, Select, type Tone } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Menu, MenuItem } from '@/components/ui/menu'
import { useBoard } from '@/features/kanban/api'
import { opsLock } from '@/features/machines/UnitRow'
import { attempt, openDialog, toast } from '@/features/shell/feedback'
import { said } from '@/lib/api'
import { msg, tr, useT } from '@/lib/i18n'
import { clock, isToday, when } from '@/lib/time'
import type { MachineView } from '@/live/machines'
import { bare, isOn, policyName, useDevAct, type DevInput, type DevPolicy, type DevServer } from './data'
import { OpenAddress } from './OpenAddress'
import { AccessDialog, LogDialog, SettingsDialog } from './ServerDialogs'

export const stateLook: Record<DevServer['state'], { tone: Tone; label: string }> = {
  running: { tone: 'live', label: msg('Ligado') }, starting: { tone: 'busy', label: msg('Abrindo') }, stopped: { tone: 'idle', label: msg('Parado') }, failed: { tone: 'error', label: msg('Não abriu') },
}
/** O estado escrito e o selo de quem alcança o endereço: aberto a qualquer um nunca fica só no menu. */
export function ServerState({ server }: { server: DevServer }) {
  const t = useT()
  const { tone, label } = stateLook[server.state]
  return (
    <>
      <span className="inline-flex items-center gap-1.5 text-sm"><Dot tone={tone} />{t(label)}</span>
      {server.access === 'public' ? <Badge tone="warn">{t('Aberto para qualquer pessoa')}</Badge>
        : server.access === 'link' ? <Badge tone="busy">{server.accessUntil ? t('Quem tem o link, até {{time}}', { time: isToday(server.accessUntil) ? clock(server.accessUntil) : when(server.accessUntil) }) : t('Quem tem o link')}</Badge> : null}
    </>
  )
}

/** Ligar e parar, com a resposta no próprio botão. */
export function useSwitch(pc: string) {
  const act = useDevAct(pc)
  const [busy, setBusy] = useState('')
  const run = (id: string, body: DevInput) => attempt(async () => { setBusy(id); try { return await act(body) } finally { setBusy('') } })
  return { busy, run, act }
}
export function SwitchButton({ pc, server, lock }: { pc: string; server: DevServer; lock?: string }) {
  const t = useT()
  const { busy, run } = useSwitch(pc)
  const on = isOn(server)
  return <Button size="sm" variant={on ? 'outline' : 'tonal'} icon={on ? Square : Play} busy={Boolean(busy)} disabled={Boolean(lock)} title={lock} aria-label={on ? t('Parar o servidor {{name}}', { name: server.name }) : t('Ligar o servidor {{name}}', { name: server.name })} onClick={() => void run(server.id, on ? { action: 'down', id: server.id } : { action: 'up', project: server.project, id: server.id })}>{on ? t('Parar') : t('Ligar')}</Button>
}

/** O Next mostra a página, mas não a atualiza por um endereço que a configuração dele não cita. Quem decide é a pessoa: o OTG não escreve no projeto. */
function NextLine({ line, busy, lock, onLocal }: { line: string; busy: boolean; lock?: string; onLocal?(): void }) {
  const t = useT()
  return (
    <div data-next className="grid gap-1.5 rounded-lg bg-warn-soft p-2.5 text-sm">
      <p>{t('A página abre, mas o Next não a atualiza sozinho por este endereço. Ponha esta linha no next.config do projeto e reinicie o servidor:')}</p>
      <Copy value={line} className="justify-self-start py-1 font-mono text-[0.8rem]"><span className="min-w-0 [overflow-wrap:anywhere]">{line}</span></Copy>
      {onLocal ? <Button size="sm" className="justify-self-start" busy={busy} disabled={Boolean(lock)} title={lock} onClick={onLocal}>{t('Apresentar como localhost')}</Button> : null}
      {onLocal ? <p className="text-[0.8rem] text-muted">{t('Assim funciona sem mexer no projeto.')}</p> : null}
    </div>
  )
}

/** Um servidor de dev do projeto: como está, onde abre, quando liga sozinho e quem alcança. */
export function ServerRow({ server, machine }: { server: DevServer; machine: MachineView }) {
  const t = useT()
  const pc = machine.id
  const { busy, run } = useSwitch(pc)
  const card = useBoard().data?.cards.find(item => item.id === server.card)
  const runs = machine.can.includes('runtime.run'), manage = machine.can.includes('projects.manage'), lock = opsLock(machine)
  const label = t('Ações do servidor {{name}}', { name: server.name })
  const choose = async (policy: DevPolicy) => { if (await run('policy', { action: 'configure', id: server.id, project: server.project, name: server.name, policy })) toast(tr('Salvo.')) }
  const open = (kind: 'log' | 'access' | 'settings') => void openDialog(null, (_finish, cancel) => kind === 'log' ? <LogDialog pc={pc} server={server} onClose={cancel} /> : kind === 'access' ? <AccessDialog pc={pc} server={server} onClose={cancel} /> : <SettingsDialog pc={pc} project={server.project} server={server} onClose={cancel} />)
  return (
    <li data-server={server.id} data-state={server.state} className="@container grid gap-2.5 rounded-xl border bg-surface p-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <strong className="min-w-0 truncate font-medium">{server.name}</strong><ServerState server={server} />
        <span className="ml-auto flex items-center gap-1">
          {runs ? <SwitchButton pc={pc} server={server} lock={lock} /> : null}
          {runs || manage ? <Menu label={label} trigger={<IconButton icon={Ellipsis} label={label} />}>
            {runs ? <><MenuItem icon={ScrollText} onSelect={() => open('log')}>{t('Ver o log')}</MenuItem>
              {isOn(server) ? <MenuItem icon={RotateCw} disabled={Boolean(lock) || busy === 'restart'} hint={lock} onSelect={() => void run('restart', { action: 'restart', id: server.id })}>{t('Reiniciar')}</MenuItem> : null}</> : null}
            {manage ? <><MenuItem icon={UsersRound} disabled={!server.url} hint={server.url ? undefined : t('Falta o endereço desta máquina.')} onSelect={() => open('access')}>{t('Quem pode abrir')}</MenuItem>
              {server.card ? null : <MenuItem icon={SlidersHorizontal} disabled={Boolean(lock)} hint={lock} onSelect={() => open('settings')}>{t('Comando e ajustes')}</MenuItem>}</> : null}
          </Menu> : null}
        </span>
      </div>
      {server.url ? <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5"><Copy value={server.url} className="flex-1 basis-40 py-1 font-mono text-[0.8rem]"><span className="min-w-0 [overflow-wrap:anywhere]">{bare(server.url)}</span></Copy>{isOn(server) ? <OpenAddress pc={pc} server={server} /> : null}</div>
        : server.port ? <p className="flex flex-wrap items-center gap-x-2 text-[0.8rem] text-muted"><Copy value={'http://localhost:' + server.port} className="font-mono">{'localhost:' + server.port}</Copy>{t('Só abre dentro desta máquina.')}</p> : null}
      {server.needs ? <NextLine line={server.needs} busy={busy === 'local'} lock={lock} onLocal={manage && !server.card ? () => void run('local', { action: 'configure', id: server.id, project: server.project, name: server.name, local: true }).then(done => { if (done) toast(tr('Salvo. Recarregue a página aberta.')) }) : undefined} /> : null}
      {server.error ? <p className="flex flex-wrap items-center gap-x-2 text-sm text-danger [overflow-wrap:anywhere]">{said(server.error)}{runs ? <Button size="sm" variant="link" className="justify-start px-0 pointer-coarse:px-0" onClick={() => open('log')}>{t('Ver o log')}</Button> : null}</p> : null}
      {server.card ? <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-[0.8rem] text-muted">{t('É de um card e sai com ele.')}{card ? <CardLink card={card} compact /> : null}</p>
        : manage ? <Field label={t('Quando liga')} hint={t(policyName[server.policy].hint)}><Select value={server.policy} disabled={Boolean(lock) || busy === 'policy'} onChange={event => void choose(event.target.value as DevPolicy)}>{Object.entries(policyName).map(([id, item]) => <option key={id} value={id}>{t(item.label)}</option>)}</Select></Field>
        : <p className="text-[0.8rem] text-muted">{t('Quando liga')}: {t(policyName[server.policy].label)}</p>}
    </li>
  )
}
