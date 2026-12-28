import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Box, Globe, Link2, Play, RotateCw, Server, Square, SquareTerminal, X } from 'lucide-react'
import { useState } from 'react'
import { Badge, Field, Hint, Input, Mono, Section, Select } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { confirmLight } from '@/features/ops/confirm'
import { attempt, copy, toast } from '@/features/shell/feedback'
import { ApiError, errorText, request } from '@/lib/api'
import type { Capability } from '@/lib/contract'
import { msg, tr, useT } from '@/lib/i18n'
import type { Device, Project } from '@/lib/types'
import { Trouble, Waiting } from '../state'
import { askTunnel } from './NetworkAsk'
import { DnsSection } from './NetworkDns'
import { Item, UrlActions, validPort } from './NetworkItem'

interface Tunnel { id: string; status: string; localPort: number; remotePort?: number; target?: string; url?: string; lastError?: string }
interface Managed { id: string; project?: string; projectName: string; running: boolean; exitCode?: number; pid?: number; command: string }
interface Listening { port: number; kind: string; address: string; process: string; projectName?: string; projectId?: string; command: string; pid?: number; managed?: boolean }
interface Container { id: string; name?: string; image: string; state?: string; status?: string; ports?: string }
interface Runtime { servers?: Listening[]; containers?: Container[]; tunnels?: Tunnel[]; managed?: Managed[]; tunnelConfigured?: boolean; /** A máquina não conseguiu ler as portas em uso. */ unread?: boolean; devProxy?: { available?: boolean } }
interface Logs { title: string; kind: 'managed' | 'container'; id: string }
/** O que a máquina responde (409) ao abrir túnel sem destino; dito antes do clique quando ela já avisa que não tem (tunnelConfigured false). */
const NO_TARGET = msg('Esta máquina não tem destino de túnel. Defina "tunnel.target" no host.json e reinicie o serviço.')
const kindLabel: Record<string, string> = { frontend: msg('Frontend'), backend: msg('Backend'), database: msg('Banco'), service: msg('Serviço') }
const suggestSlug = (name: string, port: number) => name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 41) || 'app-' + port

interface Props {
  device: Device; projects: Project[]; can: readonly Capability[]
  /** Por que a máquina não aceita operações agora. */
  lock?: string
  /** Os contêineres ficam na Visão geral; uma máquina 0.3.1 só os tem aqui. */
  containers?: boolean
}
/** O que roda e escuta nesta máquina, os túneis e os nomes. Vale também para uma 0.3.1. */
export function NetworkRuntime({ device, projects, can, lock, containers: withContainers }: Props) {
  const t = useT()
  const queries = useQueryClient()
  const key = ['runtime', device.id]
  const { data, error, refetch, isFetching } = useQuery({ queryKey: key, retry: false, refetchInterval: 6000, queryFn: ({ signal }) => request<Runtime>(device, 'runtime', undefined, { signal }) })
  const [logs, setLogs] = useState<Logs | null>(null)
  const [port, setPort] = useState(''), [remote, setRemote] = useState('')
  // O destino do túnel não é campo da tela: vem do host.json da máquina. Sem ele ela responde 409 com a instrução, que fica à vista.
  const [refused, setRefused] = useState('')
  const [project, setProject] = useState('')
  const [busy, setBusy] = useState('')
  const [exposed, setExposed] = useState<{ localPort: number; url?: string; output?: string }[]>([])
  const [local, setLocal] = useState({ slug: '', port: '', nonce: 0 })
  const act = (id: string, body: object, done: string) => attempt(async () => {
    setBusy(id)
    try { const result = await request<Record<string, unknown>>(device, 'runtime', body); toast(done); await queries.invalidateQueries({ queryKey: key }); return result } finally { setBusy('') }
  })
  if (!data) return error ? <Trouble error={error} pc={device.id} what={t('Não deu para ler o que roda aqui.')} retry={refetch} /> : <Waiting count={3} />
  const { servers = [], containers = [], tunnels = [], managed = [] } = data
  const runs = can.includes('runtime.run'), names = can.includes('settings.manage'), off = Boolean(lock)
  const sorted = [...projects].sort((a, b) => a.name.localeCompare(b.name))
  const openTunnel = (mode: 'ssh' | 'dev-proxy', localPort = Number(port)) => attempt(async () => {
    if (!validPort(localPort)) throw new Error(tr('Informe uma porta de 1 a 65535.'))
    const body: Record<string, unknown> = { action: 'tunnel-open', mode, localPort }
    if (mode === 'ssh' && remote.trim()) body.remotePort = Number(remote)
    const server = servers.find(item => item.port === localPort), container = containers.find(item => item.ports?.includes(':' + localPort + '->'))
    if (!await askTunnel({ pc: device.id, mode, port: localPort, program: container?.name || server?.process, image: container?.image, kind: server?.kind })) return
    setBusy(mode); setRefused('')
    try {
      const result = await request<{ url?: string; output?: string; remotePort?: number }>(device, 'runtime', body)
      if (mode === 'dev-proxy') setExposed(list => [{ localPort, url: result.url, output: result.output }, ...list])
      toast(mode === 'dev-proxy' ? tr('Porta exposta pelo dev-proxy.') : result.url ? tr('Túnel aberto: {{url}}', { url: result.url }) : tr('Túnel aberto.'))
      await queries.invalidateQueries({ queryKey: key })
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 409) throw error
      setRefused(errorText(error))
    } finally { setBusy('') }
  })
  const stop = (id: string, title: string, what: string, body: object) => attempt(async () => {
    if (await confirmLight({ title, verb: tr('Parar'), pc: device.id, message: what })) await act(id, { action: 'stop-process', ...body }, tr('Processo encerrado.'))
  })
  // Sem destino a máquina recusaria: o botão nem liga, e diz por quê. O dev-proxy não usa o túnel e continua valendo.
  const closed = off || data.tunnelConfigured === false, why = lock ?? (closed ? t(NO_TARGET) : undefined)
  const noTarget = refused || (data.tunnelConfigured === false ? t(NO_TARGET) : '')
  return (
    <>
      <Section title={t('Escutando nesta máquina')} icon={Server} count={servers.length} action={<Button size="sm" variant="ghost" icon={RotateCw} busy={isFetching && busy === 'refresh'} onClick={() => { setBusy('refresh'); void refetch().finally(() => setBusy('')) }}>{t('Reler')}</Button>}>
        {runs && sorted.length ? <div className="flex flex-wrap gap-2"><Select aria-label={t('Projeto para subir dev')} className="w-auto min-w-0 flex-1 sm:max-w-72" value={project || sorted[0]!.id} onChange={event => setProject(event.target.value)}>{sorted.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
          <Button variant="tonal" icon={Play} busy={busy === 'dev'} disabled={off} title={lock} onClick={() => void act('dev', { action: 'start-dev', project: project || sorted[0]!.id }, tr('Servidor de dev iniciado.'))}>{t('Subir dev')}</Button></div> : null}
        {managed.length ? <div><h3 className="text-sm text-muted">{t('Iniciados pelo OTG')}</h3><ul className="divide-y">{managed.map(m => <Item key={m.id} pc={device.id} tone={m.running ? 'live' : 'idle'} title={<strong className="font-medium">{m.projectName}</strong>} badges={<><Badge tone={m.running ? 'done' : 'idle'}>{m.running ? t('rodando') : m.exitCode === undefined || m.exitCode === null ? t('parado') : t('saiu ({{code}})', { code: m.exitCode })}</Badge>{m.pid ? <Mono className="text-xs">PID {m.pid}</Mono> : null}</>} lines={[m.command]}
          actions={<><Button size="sm" icon={SquareTerminal} onClick={() => setLogs({ title: m.projectName, kind: 'managed', id: m.id })}>{t('Logs')}</Button>{m.running && runs ? <Button size="sm" variant="danger" icon={Square} busy={busy === m.id} disabled={off} title={lock} onClick={() => void stop(m.id, tr('Parar {{title}}?', { title: m.projectName }), m.command, { id: m.id })}>{t('Parar')}</Button> : null}</>} />)}</ul></div> : null}
        {servers.length ? <ul className="divide-y border-y">{servers.map(s => {
          const name = s.projectName || s.process
          const match = managed.find(m => m.pid === s.pid) ?? (s.managed ? managed.find(m => m.running && m.project === s.projectId) : undefined)
          return <Item key={s.address + s.port} pc={device.id} tone="live" title={<><Mono className="text-ink">:{s.port}</Mono><strong className="min-w-0 truncate font-medium">{name}</strong></>} badges={<><Badge>{kindLabel[s.kind] ? t(kindLabel[s.kind]!) : s.kind}</Badge>{s.managed ? <Badge tone="busy">OTG</Badge> : null}<Mono className="text-xs">{s.address}</Mono></>} lines={[s.command]}
            actions={<>{runs ? <Button size="sm" icon={Globe} disabled={closed} title={why} onClick={() => { setPort(String(s.port)); void openTunnel('ssh', s.port) }}>{t('Túnel')}</Button> : null}{names ? <Button size="sm" variant="ghost" icon={Link2} onClick={() => setLocal(v => ({ slug: suggestSlug(name, s.port), port: String(s.port), nonce: v.nonce + 1 }))}>{t('Domínio local')}</Button> : null}
              {match ? <Button size="sm" variant="ghost" onClick={() => setLogs({ title: name, kind: 'managed', id: match.id })}>{t('Logs')}</Button> : null}
              {runs && (s.managed || s.projectId) ? <Button size="sm" variant="danger" busy={busy === 's' + s.port} disabled={off} title={lock} onClick={() => void stop('s' + s.port, tr('Parar o que escuta na porta {{port}}?', { port: s.port }), name + (s.pid ? ' (PID ' + s.pid + ')' : ''), match ? { id: match.id } : { pid: s.pid })}>{t('Parar')}</Button> : null}</>} />
        })}</ul> : <Hint>{data.unread ? t('Não deu para conferir as portas em uso: falta o programa ss, do pacote iproute2, ou ele falhou.') : t('Nenhuma porta em escuta ao alcance deste usuário.')}</Hint>}
      </Section>

      {runs || tunnels.length ? <Section title={t('Túneis')} icon={Globe} count={tunnels.length + exposed.length || undefined}>
        {runs ? <form className="grid items-end gap-3 sm:grid-cols-[8rem_10rem_auto] sm:justify-start" onSubmit={event => { event.preventDefault(); void openTunnel('ssh') }}>
          <Field label={t('Porta local')}><Input type="number" min={1} max={65535} required placeholder="5173" value={port} onChange={event => setPort(event.target.value)} /></Field>
          <Field label={t('Porta remota')}><Input type="number" min={1024} max={65535} placeholder={t('Opcional')} value={remote} onChange={event => setRemote(event.target.value)} /></Field>
          <div className="flex gap-2"><Button type="submit" variant="primary" busy={busy === 'ssh'} disabled={closed} title={why}>{t('Abrir túnel')}</Button>{data.devProxy?.available ? <Button variant="tonal" busy={busy === 'dev-proxy'} disabled={off} title={lock} onClick={() => void openTunnel('dev-proxy')}>{'dev-proxy'}</Button> : null}</div>
        </form> : null}
        {noTarget ? <p role={refused ? 'alert' : 'status'} className="rounded-lg bg-warn-soft px-3 py-2 text-sm">{noTarget}</p> : null}
        {tunnels.length || exposed.length ? <ul className="divide-y border-y">
          {tunnels.map(item => <Item key={item.id} pc={device.id} tone={item.status === 'active' ? 'live' : item.status === 'error' ? 'error' : 'idle'} title={<Mono className="min-w-0 break-all text-ink">127.0.0.1:{item.localPort} → {item.target}:{item.remotePort}</Mono>} badges={<Badge tone={item.status === 'active' ? 'done' : 'warn'}>{item.status === 'active' ? t('ativo') : item.status === 'error' ? t('erro') : t('fechado')}</Badge>} error={item.lastError}
            actions={<><UrlActions url={item.url} label={t('Testar URL')} />{runs ? <Button size="sm" variant="danger" icon={X} onClick={() => void act(item.id, { action: 'tunnel-close', id: item.id }, tr('Túnel fechado.'))}>{t('Fechar')}</Button> : null}</>} />)}
          {exposed.map(item => <Item key={'x' + item.localPort} pc={device.id} tone="live" title={<Mono className="text-ink">{'dev-proxy · :' + item.localPort}</Mono>} badges={<Badge tone="done">{t('exposta')}</Badge>} lines={[item.url ? undefined : item.output]} actions={<UrlActions url={item.url} label={t('Testar URL')} />} />)}
        </ul> : <Hint>{t('Nenhum túnel aberto. Um túnel leva uma porta daqui para um endereço público.')}</Hint>}
      </Section> : null}

      {names ? <DnsSection device={device} prefill={local} lock={lock} /> : null}

      {withContainers ? <Section title={t('Contêineres')} icon={Box} count={containers.length || undefined}>
        {containers.length ? <ul className="divide-y border-y">{containers.map(c => {
          const up = c.state === 'running', name = c.name || c.id
          const op = async (verb: 'start' | 'stop' | 'restart') => {
            const [title, label, done] = verb === 'stop' ? [tr('Parar {{title}}?', { title: name }), tr('Parar'), tr('{{name}} parado.', { name })] : verb === 'restart' ? [tr('Reiniciar {{title}}?', { title: name }), tr('Reiniciar'), tr('{{name}} reiniciado.', { name })] : ['', '', tr('{{name}} iniciado.', { name })]
            if (!title || await confirmLight({ title, verb: label!, pc: device.id })) await act(c.id + verb, { action: 'container', id: c.id, op: verb }, done!)
          }
          return <Item key={c.id} pc={device.id} tone={up ? 'live' : 'idle'} title={<strong className="min-w-0 truncate font-medium">{name}</strong>} badges={<Badge tone={up ? 'done' : 'idle'}>{up ? t('rodando') : c.state === 'exited' ? t('parado') : c.state || '?'}</Badge>} lines={[c.image, [c.status, c.ports].filter(Boolean).join(' · ')]}
            actions={<>{!can.includes('services.control') ? null : up ? <><Button size="sm" variant="ghost" busy={busy === c.id + 'restart'} onClick={() => void op('restart')}>{t('Reiniciar')}</Button><Button size="sm" variant="danger" busy={busy === c.id + 'stop'} onClick={() => void op('stop')}>{t('Parar')}</Button></> : <Button size="sm" variant="tonal" busy={busy === c.id + 'start'} onClick={() => void op('start')}>{t('Iniciar')}</Button>}<Button size="sm" onClick={() => setLogs({ title: name, kind: 'container', id: c.id })}>{t('Logs')}</Button></>} />
        })}</ul> : <Hint>{t('Nenhum contêiner, ou o Docker não responde.')}</Hint>}
      </Section> : null}
      {logs ? <LogsDialog device={device} logs={logs} onClose={() => setLogs(null)} /> : null}
    </>
  )
}

function LogsDialog({ device, logs, onClose }: { device: Device; logs: Logs; onClose(): void }) {
  const t = useT()
  const { data, error, refetch, isFetching } = useQuery({ queryKey: ['logs', device.id, logs.kind, logs.id], retry: false, staleTime: 0, queryFn: () => request<{ logs?: string }>(device, 'runtime', { action: 'logs', kind: logs.kind, id: logs.id }) })
  const text = error ? errorText(error) : data ? data.logs || t('Sem saída até agora.') : t('Carregando')
  return (
    <Dialog wide title={t('Logs de {{title}}', { title: logs.title })} onClose={onClose} footer={<><Button variant="ghost" onClick={() => void copy(text)}>{t('Copiar')}</Button><Button variant="tonal" busy={isFetching} onClick={() => void refetch()}>{t('Reler')}</Button><Button variant="primary" onClick={onClose}>{t('Fechar')}</Button></>}>
      <pre key={text} ref={node => { if (node) node.scrollTop = node.scrollHeight }} tabIndex={0} className="max-h-[55dvh] overflow-auto whitespace-pre-wrap rounded-xl bg-bg p-3 font-mono text-[0.78rem]">{text}</pre>
    </Dialog>
  )
}
