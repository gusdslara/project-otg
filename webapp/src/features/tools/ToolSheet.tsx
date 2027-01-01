import { ArrowUpCircle, CircleAlert, CircleCheck, Download, KeyRound, Lock, LogOut, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation } from 'react-router'
import { Plate } from '@/components/Brand'
import { Problem } from '@/components/Problem'
import { Badge, Facts, Field, Hint, Input, Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { runOp } from '@/features/ops/run'
import { Sheet } from '@/features/shell/Sheet'
import { sheetLink, type SheetProps } from '@/features/shell/sheets'
import type { Tool } from '@/lib/contract'
import { bytes } from '@/lib/format'
import { isServer } from '../../../../shared/forge'
import { msg, tr, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { useMachine, type MachineView } from '@/live/machines'
import { useTools } from '@/live/reads'
import { Reach } from './Reach'
import { canUpdate, forMe, fromText, hasVersions, heldBy, isManaged, isOld, keyText, loginText, serversText, useElsewhere, type AgentId } from './tools'

/** lado=ferramenta:<máquina>/<ferramenta>: a versão, a conta, as versões lado a lado, quem usa e o que dá para fazer. */
export default function ToolSheet({ pc, item }: SheetProps) {
  const t = useT()
  const machine = useMachine(pc)
  const tools = useTools(pc)
  const elsewhere = useElsewhere(pc)
  const found = tools.data?.items.find(entry => entry.id === item), tool = found && machine ? forMe(found, machine) : undefined
  if (!tool) return <Sheet title={t('Ferramenta')} pc={pc}>{tools.isLoading ? <Skeletons /> : tools.data ? <Hint>{t('Esta máquina não conhece esta ferramenta.')}</Hint> : <Problem error={tools.error} pc={pc} retry={tools.refetch} />}</Sheet>
  const can = (op: Tool['actions'][number]) => tool.actions.includes(op)
  const lock = heldBy(machine), off = Boolean(lock)
  const many = hasVersions(tool), news = isOld(tool)
  const install = can('tool.install') && !tool.installed, update = canUpdate(tool), remove = can('tool.remove') && !many
  return (
    <Sheet title={tool.name} pc={pc} footer={install || update || remove ? <>
      {remove ? <Button variant="danger" icon={Trash2} disabled={off} title={lock} onClick={() => void runOp(machine, 'tool.remove', { tool: tool.id })}>{t('Remover')}</Button> : null}
      {update ? <Button variant="primary" icon={ArrowUpCircle} disabled={off} title={lock} onClick={() => void runOp(machine, 'tool.update', { tools: [tool.id] })}>{t('Atualizar para {{version}}', { version: tool.latest })}</Button> : null}
      {install ? <Button variant="primary" icon={Download} disabled={off} title={lock} onClick={() => void runOp(machine, 'tool.install', { tool: tool.id })}>{t('Instalar')}</Button> : null}
    </> : null}>
      <div className="flex min-w-0 items-center gap-3"><Plate id={tool.id} name={tool.name} title="" /><Badge tone={tool.installed ? 'done' : 'idle'}>{tool.installed ? t('instalada') : t('não instalada')}</Badge>{tool.installed && tool.latest && !news ? <span className="text-sm text-muted">{t('é a mais nova')}</span> : null}</div>
      <Reach machine={machine} needs="tools.manage" lock={lock} />
      <Facts items={[
        [t('Versão'), tool.version ? <span className="font-mono">{tool.version}</span> : ''], [t('Mais nova'), news ? <span className="font-mono text-accent">{tool.latest}</span> : ''],
        [t('Veio de'), tool.from ? fromText(tool.from) : ''], [t('Tamanho'), tool.sizeBytes ? bytes(tool.sizeBytes) : ''], [t('Usada por'), tool.usedBy.join(', ')],
      ]} />
      {tool.locked ? <p className="flex items-start gap-2 text-sm text-muted"><Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />{tr(tool.locked)}</p> : null}
      {tool.login && tool.installed ? <Account machine={machine} tool={tool} login={tool.login} lock={lock} /> : null}
      {many ? <Versions machine={machine} tool={tool} lock={lock} /> : null}
      <Others tool={tool} others={elsewhere(tool.id)} />
    </Sheet>
  )
}

/** Quem está conectado. Só o começo e o fim passam pela tela: a senha é digitada no site de cada serviço. */
function Account({ machine, tool, login, lock }: { machine: MachineView; tool: Tool; login: NonNullable<Tool['login']>; lock?: string }) {
  const t = useT()
  const agent = tool.id as AgentId, ok = login.state === 'ok', saved = keyText(login)
  const connect = tool.actions.includes('agent.connect')
  if (agent === 'gitlab') return <Servers machine={machine} tool={tool} login={login} lock={lock} />
  return (
    <section className="grid gap-3" aria-label={t('Conta')}>
      <h3>{t('Conta')}</h3>
      <p className="flex min-w-0 items-center gap-2 text-sm">{ok ? <CircleCheck className="size-4 shrink-0 text-accent" aria-hidden /> : <CircleAlert className="size-4 shrink-0 text-warn" aria-hidden />}<span className="min-w-0 [overflow-wrap:anywhere]">{loginText(login)}{saved ? <span className="text-muted"> · {saved}</span> : null}</span></p>
      {connect && login.methods.includes('account') ? <div className="grid justify-items-start gap-1.5"><Button variant="tonal" disabled={Boolean(lock)} title={lock} onClick={() => void runOp(machine, 'agent.connect', { agent, method: 'account' })}>{t('Entrar com a conta')}</Button><Hint className="text-xs">{t('Abre um endereço para você entrar em qualquer aparelho. A senha não passa pelo OTG.')}</Hint></div> : null}
      {connect && login.methods.includes('key') ? <KeyForm label={keyLabel[agent] ?? msg('Chave de acesso')} lock={lock} send={key => void runOp(machine, 'agent.connect', { agent, method: 'key', key })} /> : null}
      {tool.actions.includes('agent.disconnect') ? <Button className="justify-self-start" variant="danger" size="sm" icon={LogOut} disabled={Boolean(lock)} title={lock} onClick={() => void runOp(machine, 'agent.disconnect', { agent })}>{t('Sair da conta')}</Button> : null}
    </section>
  )
}
/** No GitLab cabe uma conta em cada servidor: o gitlab.com e os próprios. A entrada é uma só, com o servidor escrito nela. */
function Servers({ machine, tool, login, lock }: { machine: MachineView; tool: Tool; login: NonNullable<Tool['login']>; lock?: string }) {
  const t = useT()
  const [typed, setTyped] = useState('gitlab.com')
  const servers = login.servers ?? [], host = serverOf(typed), held = Boolean(lock) || !host
  const connect = (more: { method: 'account' } | { method: 'key'; key: string }) => void runOp(machine, 'agent.connect', { agent: 'gitlab', host: host!, ...more })
  return (
    <section className="grid gap-3" aria-label={t('Contas')}>
      <h3>{t('Contas')}</h3>
      {servers.length ? <ul className="divide-y border-y text-sm">{servers.map(item => {
        const ok = item.state === 'ok', Icon = ok ? CircleCheck : CircleAlert
        return (
          <li key={item.host} data-server={item.host} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5">
            <div className="grid min-w-0 flex-1 basis-44 gap-0.5"><p className="flex min-w-0 items-center gap-2"><Icon className={cn('size-4 shrink-0', ok ? 'text-accent' : 'text-warn')} aria-hidden /><span className="min-w-0 font-medium [overflow-wrap:anywhere]">{item.host}</span></p>
              <p className="pl-6 text-[0.8rem] text-muted [overflow-wrap:anywhere]">{[loginText(item), keyText(item)].filter(Boolean).join(' · ')}</p></div>
            {tool.actions.includes('agent.disconnect') ? <Button variant="danger" size="sm" icon={LogOut} disabled={Boolean(lock)} title={lock} aria-label={t('Sair da conta em {{host}}', { host: item.host })} onClick={() => void runOp(machine, 'agent.disconnect', { agent: 'gitlab', host: item.host })}>{t('Sair')}</Button> : null}
          </li>
        )
      })}</ul> : <p className="flex items-center gap-2 text-sm"><CircleAlert className="size-4 shrink-0 text-warn" aria-hidden />{loginText(login)}</p>}
      {tool.actions.includes('agent.connect') ? <>
        <Field label={t('Servidor')} hint={host ? t('O gitlab.com ou o endereço do seu GitLab. A conta e o token só vão para ele.') : t('Escreva só o nome do servidor, como gitlab.exemplo.com.')}><Input inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} aria-invalid={!host} value={typed} onChange={event => setTyped(event.target.value)} /></Field>
        <div className="grid justify-items-start gap-1.5"><Button variant="tonal" disabled={held} title={lock} onClick={() => connect({ method: 'account' })}>{t('Entrar com a conta')}</Button><Hint className="text-xs">{t('Abre um endereço para você entrar em qualquer aparelho. A senha não passa pelo OTG.')}</Hint></div>
        <KeyForm label={keyLabel.gitlab!} hint={t('Crie com os escopos api e write_repository. Fica salvo nesta máquina, e não dá para ver de novo depois.')} held={held} lock={lock} send={key => connect({ method: 'key', key })} />
      </> : null}
    </section>
  )
}
/** O nome do servidor, também quando a pessoa cola o endereço dele. Com caminho, usuário ou http não serve. */
const serverOf = (typed: string) => { const host = typed.trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/$/, '').replace(/:443$/, ''); return isServer(host) && host !== 'github.com' ? host : undefined }
const keyLabel: Partial<Record<AgentId, string>> = { claude: msg('Chave de API da Anthropic'), codex: msg('Chave de API da OpenAI'), github: msg('Token do GitHub'), gitlab: msg('Token do GitLab') }

/** A chave sai do campo no momento do envio, antes da prévia, e nada a traz de volta: nem uma recusa. */
function KeyForm({ label, hint, held, lock, send }: { label: string; hint?: string; held?: boolean; lock?: string; send(key: string): void }) {
  const t = useT()
  const [key, setKey] = useState('')
  return (
    <form className="grid gap-2" onSubmit={event => { event.preventDefault(); if (lock || held) return; const typed = key.trim(); setKey(''); if (typed) send(typed) }}>
      <Field label={t(label)} hint={hint ?? t('Fica salva nesta máquina. Não dá para ver de novo depois.')}><Input type="password" name="key" autoComplete="off" autoCapitalize="none" spellCheck={false} value={key} onChange={event => setKey(event.target.value)} /></Field>
      <Button type="submit" className="justify-self-start" icon={KeyRound} disabled={!key.trim() || held || Boolean(lock)} title={lock}>{t('Entrar com a chave')}</Button>
    </form>
  )
}

/** As versões lado a lado: qual é a padrão, que projetos usam cada uma, e trazer mais uma sem tirar as outras. */
function Versions({ machine, tool, lock }: { machine: MachineView; tool: Tool; lock?: string }) {
  const t = useT()
  const [wanted, setWanted] = useState('')
  const off = Boolean(lock), versions = tool.versions ?? []
  return (
    <section className="grid gap-3" aria-label={t('Versões instaladas')}>
      {versions.length ? <><h3>{t('Versões instaladas')}</h3>
        <ul className="divide-y border-y text-sm">{versions.map(version => {
          const mine = isManaged(version), use = mine && !version.active && tool.actions.includes('tool.default'), drop = mine && tool.actions.includes('tool.remove')
          return (
            <li key={version.version + version.from} data-version={version.version} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5">
              <div className="grid min-w-0 flex-1 basis-44 gap-0.5"><p className="flex flex-wrap items-center gap-2"><span className="font-mono">{version.version}</span>{version.active ? <Badge tone="done">{t('padrão')}</Badge> : null}{version.from ? <span className="text-[0.8rem] text-muted">{fromText(version.from)}</span> : null}</p>
                <p className="text-[0.8rem] text-muted">{version.usedBy.length ? t('Usada por') + ' ' + version.usedBy.join(', ') : t('Nenhum projeto pede esta versão')}</p></div>
              <div className="flex gap-1.5 empty:hidden">
                {use ? <Button size="sm" disabled={off} title={lock} aria-label={t('Usar a {{version}} como padrão', { version: version.version })} onClick={() => void runOp(machine, 'tool.default', { tool: tool.id, version: version.version })}>{t('Usar como padrão')}</Button> : null}
                {drop ? <Button size="sm" variant="danger" disabled={off} title={lock} aria-label={t('Remover a {{version}}', { version: version.version })} onClick={() => void runOp(machine, 'tool.remove', { tool: tool.id, version: version.version })}>{t('Remover')}</Button> : null}
              </div>
            </li>
          )
        })}</ul></> : null}
      {tool.actions.includes('tool.install') ? <form className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2" onSubmit={event => { event.preventDefault(); if (wanted.trim() && !lock) void runOp(machine, 'tool.install', { tool: tool.id, version: wanted.trim() }) }}>
        <Field label={versions.length ? t('Instalar outra versão') : t('Instalar uma versão específica')}><Input required autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={tool.id === 'java' ? '21' : tool.latest ?? ''} value={wanted} onChange={event => setWanted(event.target.value)} /></Field>
        <Button type="submit" disabled={off || !wanted.trim()} title={lock}>{t('Instalar')}</Button>
      </form> : null}
    </section>
  )
}

/** A mesma ferramenta nas outras máquinas: a versão de lá e, num agente, se falta entrar na conta. */
function Others({ tool, others }: { tool: Tool; others: ReturnType<ReturnType<typeof useElsewhere>> }) {
  const t = useT()
  const location = useLocation()
  if (!others.length) return null
  return (
    <section className="grid gap-1" aria-label={t('Nas outras máquinas')}><h3>{t('Nas outras máquinas')}</h3>
      <ul className="divide-y border-y text-sm">{others.map(({ machine, tool: there }) => {
        const gap = there.installed && there.login && there.login.state !== 'ok'
        return <li key={machine.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5"><Link {...sheetLink(location, 'ferramenta', machine.id + '/' + tool.id)} className="tap inline-flex min-w-0 flex-1 basis-32 items-center font-medium hover:underline">{machine.name}</Link>
          <span className={cn('text-muted', there.installed && 'font-mono text-[0.8rem]')}>{there.installed ? there.version ?? t('instalada') : t('não instalada')}</span>{gap ? <span className="text-[0.8rem] text-warn">{serversText(there.login!)}</span> : null}</li>
      })}</ul>
    </section>
  )
}
