import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Box, Globe, Link2, Play, RotateCw, Server, Square, SquareTerminal, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Badge, Dot, Empty, Field, Hint, Input, Mono, PageHead, Section, Select, Skeletons, type Tone } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { attempt, confirmDialog, copy, toast } from '@/features/shell/feedback'
import { Page } from '@/features/shell/Shell'
import { ApiError, request } from '@/lib/api'
import type { Device, Project } from '@/lib/types'
import { safeUrl } from '@/lib/utils'
import { pcFilter, useFleet } from '@/live/hooks'
import { DnsSection } from './DnsSection'

interface Tunnel { id: string; status: string; localPort: number; remotePort?: number; target?: string; url?: string; lastError?: string }
interface Managed { id: string; project?: string; projectName: string; running: boolean; exitCode?: number; pid?: number; command: string }
interface Listening { port: number; kind: string; address: string; process: string; projectName?: string; projectId?: string; command: string; pid?: number; managed?: boolean }
interface Container { id: string; name?: string; image: string; state?: string; status?: string; ports?: string }
interface Runtime { servers?: Listening[]; containers?: Container[]; tunnels?: Tunnel[]; managed?: Managed[]; tunnelConfigured?: boolean; devProxy?: { available?: boolean } }
interface Logs { title: string; kind: 'managed' | 'container'; id: string }
/** O que o PC responde (409) ao abrir túnel sem destino; dito antes do clique quando ele já avisa que não tem (tunnelConfigured false). */
const NO_TARGET = 'Este PC não tem destino de túnel. Defina "tunnel.target" no host.json e reinicie o serviço.'
const kindLabel: Record<string, string> = { frontend: 'Frontend', backend: 'Backend', database: 'Banco', service: 'Serviço' }

export const suggestSlug = (name: string, port: number) => name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 41) || 'app-' + port
export const validPort = (value: number) => Number.isSafeInteger(value) && value >= 1 && value <= 65535

export function UrlActions({ url, label = 'Abrir' }: { url?: string; label?: string }) {
  const safe = safeUrl(url)
  return safe ? <><LinkButton size="sm" variant="tonal" icon={Globe} href={safe} target="_blank" rel="noopener noreferrer">{label}</LinkButton><Button size="sm" variant="ghost" onClick={() => void copy(safe, 'URL copiada.')}>Copiar</Button></> : null
}
export function Item({ tone, title, badges, lines, error, actions }: { tone: Tone; title: ReactNode; badges?: ReactNode; lines?: (string | undefined)[]; error?: string; actions?: ReactNode }) {
  return (
    <li className="grid min-w-0 gap-x-4 gap-y-2 py-3 md:grid-cols-[1fr_auto] md:items-center">
      <div className="min-w-0"><div className="flex min-w-0 flex-wrap items-center gap-2"><Dot tone={tone} />{title}{badges}</div>
        {lines?.filter(Boolean).map(line => <Mono key={line} className="block truncate pl-4 text-xs" title={line}>{line}</Mono>)}{error ? <p className="pl-4 text-sm text-danger">{error}</p> : null}</div>
      <div className="flex flex-wrap gap-1.5 pl-4 md:justify-end md:pl-0">{actions}</div>
    </li>
  )
}

export default function ServersPage() {
  const fleet = useFleet(true)
  // Escolha desta tela: o filtro do menu não muda, para os pedidos dos outros PCs continuarem à vista.
  const [chosen, setChosen] = useState(() => pcFilter.get())
  const online = fleet.devices.filter(d => !fleet.offline.has(d.id))
  const device = online.find(d => d.id === chosen) ?? online[0]
  const name = (id: string) => fleet.inventories.get(id)?.machine.name ?? fleet.devices.find(d => d.id === id)?.name ?? id
  return (
    <Page width="max-w-5xl">
      <PageHead title="Servidores" subtitle="Portas, containers, túneis e endereços de cada PC">
        {fleet.devices.length > 1 ? <Select aria-label="PC" className="w-auto" value={device?.id ?? ''} onChange={event => setChosen(event.target.value)}>{fleet.devices.map(d => <option key={d.id} value={d.id} disabled={fleet.offline.has(d.id)}>{name(d.id)}{fleet.offline.has(d.id) ? ' (offline)' : ''}</option>)}</Select> : null}
      </PageHead>
      {device ? <PcServers key={device.id} device={device} projects={fleet.inventories.get(device.id)?.projects ?? []} /> : fleet.loading ? <Skeletons /> : <Empty icon={Server} title="Nenhum PC conectado">Os servidores aparecem quando um PC voltar.</Empty>}
    </Page>
  )
}

function PcServers({ device, projects }: { device: Device; projects: Project[] }) {
  const queries = useQueryClient()
  const key = ['runtime', device.id]
  const { data, error, isPending, refetch, isFetching } = useQuery({ queryKey: key, retry: false, refetchInterval: 6000, queryFn: ({ signal }) => request<Runtime>(device, 'runtime', undefined, { signal }) })
  const [logs, setLogs] = useState<Logs | null>(null)
  const [port, setPort] = useState(''), [remote, setRemote] = useState('')
  // O destino do túnel não é campo da tela: vem do host.json do PC. Sem ele o PC responde 409 com a instrução, que fica à vista.
  const [refused, setRefused] = useState('')
  const [project, setProject] = useState('')
  const [busy, setBusy] = useState('')
  const [exposed, setExposed] = useState<{ localPort: number; url?: string; output?: string }[]>([])
  const [local, setLocal] = useState({ slug: '', port: '', nonce: 0 })
  const act = (id: string, body: object, done: string) => attempt(async () => {
    setBusy(id)
    try { const result = await request<Record<string, unknown>>(device, 'runtime', body); toast(done); await queries.invalidateQueries({ queryKey: key }); return result } finally { setBusy('') }
  })
  if (isPending) return <Skeletons />
  if (!data) return <Empty icon={Server} title="Não foi possível consultar os servidores" action={<Button variant="primary" onClick={() => void refetch()}>Tentar de novo</Button>}>{error?.message}</Empty>
  const { servers = [], containers = [], tunnels = [], managed = [] } = data
  const sorted = [...projects].sort((a, b) => a.name.localeCompare(b.name))
  const openTunnel = (mode: 'ssh' | 'dev-proxy', localPort = Number(port)) => attempt(async () => {
    if (!validPort(localPort)) throw new Error('Informe uma porta local válida (1 a 65535).')
    const body: Record<string, unknown> = { action: 'tunnel-open', mode, localPort }
    if (mode === 'ssh' && remote.trim()) body.remotePort = Number(remote)
    setBusy(mode); setRefused('')
    try {
      const result = await request<{ url?: string; output?: string; remotePort?: number }>(device, 'runtime', body)
      if (mode === 'dev-proxy') setExposed(list => [{ localPort, url: result.url, output: result.output }, ...list])
      toast(mode === 'dev-proxy' ? 'Porta exposta via dev-proxy.' : 'Túnel aberto' + (result.url ? ': ' + result.url : '.'))
      await queries.invalidateQueries({ queryKey: key })
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 409) throw error
      setRefused(error.message)
    } finally { setBusy('') }
  })
  const noTarget = refused || (data.tunnelConfigured === false ? NO_TARGET : '')
  return (
    <>
      <Section title="Rodando agora" icon={Server} count={servers.length} action={<Button size="sm" variant="ghost" icon={RotateCw} busy={isFetching && busy === 'refresh'} onClick={() => { setBusy('refresh'); void refetch().finally(() => setBusy('')) }}>Atualizar</Button>}>
        <div className="flex flex-wrap gap-2"><Select aria-label="Projeto para subir dev" className="w-auto min-w-0 flex-1 sm:max-w-72" value={project || sorted[0]?.id || ''} onChange={event => setProject(event.target.value)}>{sorted.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
          <Button variant="tonal" icon={Play} busy={busy === 'dev'} disabled={!sorted.length} onClick={() => void act('dev', { action: 'start-dev', project: project || sorted[0]?.id }, 'Servidor de dev iniciado.')}>Subir dev</Button></div>
        {managed.length ? <div><h3 className="text-sm text-muted">Iniciados pelo OTG</h3><ul className="divide-y">{managed.map(m => <Item key={m.id} tone={m.running ? 'live' : 'idle'} title={<strong className="font-medium">{m.projectName}</strong>} badges={<><Badge tone={m.running ? 'done' : 'idle'}>{m.running ? 'rodando' : 'saiu (' + (m.exitCode ?? '?') + ')'}</Badge>{m.pid ? <Mono className="text-xs">PID {m.pid}</Mono> : null}</>} lines={[m.command]}
          actions={<><Button size="sm" icon={SquareTerminal} onClick={() => setLogs({ title: m.projectName, kind: 'managed', id: m.id })}>Logs</Button>{m.running ? <Button size="sm" variant="danger" icon={Square} busy={busy === m.id} onClick={() => void attempt(async () => { if (await confirmDialog('Parar servidor de dev?', 'Encerrar ' + m.projectName + ' (PID ' + (m.pid ?? '?') + ')?', 'Parar', true)) await act(m.id, { action: 'stop-process', id: m.id }, 'Processo encerrado.') })}>Parar</Button> : null}</>} />)}</ul></div> : null}
        {servers.length ? <ul className="divide-y border-y">{servers.map(s => {
          const match = managed.find(m => m.pid === s.pid) ?? (s.managed ? managed.find(m => m.running && m.project === s.projectId) : undefined)
          return <Item key={s.address + s.port} tone="live" title={<><Mono className="text-ink">:{s.port}</Mono><strong className="min-w-0 truncate font-medium">{s.projectName || s.process}</strong></>} badges={<><Badge>{kindLabel[s.kind] ?? s.kind}</Badge>{s.managed ? <Badge tone="busy">OTG</Badge> : null}<Mono className="text-xs">{s.address}</Mono></>} lines={[s.command]}
            actions={<><Button size="sm" icon={Globe} onClick={() => { setPort(String(s.port)); void openTunnel('ssh', s.port) }}>Túnel</Button><Button size="sm" variant="ghost" icon={Link2} onClick={() => setLocal(v => ({ slug: suggestSlug(s.projectName || s.process, s.port), port: String(s.port), nonce: v.nonce + 1 }))}>Domínio local</Button>
              {match ? <Button size="sm" variant="ghost" onClick={() => setLogs({ title: s.projectName || s.process, kind: 'managed', id: match.id })}>Logs</Button> : null}
              {s.managed || s.projectId ? <Button size="sm" variant="danger" onClick={() => void attempt(async () => { if (await confirmDialog('Parar processo na porta :' + s.port + '?', (s.projectName || s.process) + ' (PID ' + s.pid + ')', 'Parar', true)) await act('s' + s.port, { action: 'stop-process', ...(match ? { id: match.id } : { pid: s.pid }) }, 'Sinal de parada enviado.') })}>Parar</Button> : null}</>} />
        })}</ul> : <Hint>Nenhuma porta TCP em escuta acessível encontrada.</Hint>}
      </Section>

      <Section title="Túneis e preview" icon={Globe} count={tunnels.length + exposed.length || undefined}>
        <form className="grid items-end gap-3 sm:grid-cols-[8rem_10rem_auto] sm:justify-start" onSubmit={event => { event.preventDefault(); void openTunnel('ssh') }}>
          <Field label="Porta local"><Input type="number" min={1} max={65535} required placeholder="5173" value={port} onChange={event => setPort(event.target.value)} /></Field>
          <Field label="Porta remota"><Input type="number" min={1024} max={65535} placeholder="Opcional" value={remote} onChange={event => setRemote(event.target.value)} /></Field>
          <div className="flex gap-2"><Button type="submit" variant="primary" busy={busy === 'ssh'}>Abrir túnel</Button>{data.devProxy?.available ? <Button variant="tonal" busy={busy === 'dev-proxy'} onClick={() => void openTunnel('dev-proxy')}>dev-proxy</Button> : null}</div>
        </form>
        {noTarget ? <p role={refused ? 'alert' : 'status'} className="rounded-lg bg-warn-soft px-3 py-2 text-sm">{noTarget}</p> : null}
        {tunnels.length || exposed.length ? <ul className="divide-y border-y">
          {tunnels.map(t => <Item key={t.id} tone={t.status === 'active' ? 'live' : t.status === 'error' ? 'error' : 'idle'} title={<Mono className="min-w-0 break-all text-ink">127.0.0.1:{t.localPort} → {t.target}:{t.remotePort}</Mono>} badges={<Badge tone={t.status === 'active' ? 'done' : 'warn'}>{t.status === 'active' ? 'ativo' : t.status === 'error' ? 'erro' : t.status}</Badge>} error={t.lastError}
            actions={<><UrlActions url={t.url} label="Testar URL" /><Button size="sm" variant="danger" icon={X} onClick={() => void act(t.id, { action: 'tunnel-close', id: t.id }, 'Túnel fechado.')}>Fechar</Button></>} />)}
          {exposed.map(e => <Item key={'x' + e.localPort} tone="live" title={<Mono className="text-ink">dev-proxy · :{e.localPort}</Mono>} badges={<Badge tone="done">exposto</Badge>} lines={[e.url ? undefined : e.output]} actions={<UrlActions url={e.url} label="Testar URL" />} />)}
        </ul> : <Hint>Nenhum túnel ativo. Informe a porta local para expor um servidor.</Hint>}
      </Section>

      <DnsSection device={device} prefill={local} />

      <Section title="Containers Docker" icon={Box} count={containers.length || undefined}>
        {containers.length ? <ul className="divide-y border-y">{containers.map(c => {
          const up = c.state === 'running'
          const op = (verb: string, done: string) => void act(c.id + verb, { action: 'container', id: c.id, op: verb }, 'Container ' + c.name + ' ' + done + '.')
          return <Item key={c.id} tone={up ? 'live' : 'idle'} title={<strong className="min-w-0 truncate font-medium">{c.name || c.id}</strong>} badges={<Badge tone={up ? 'done' : 'idle'}>{up ? 'rodando' : c.state === 'exited' ? 'parado' : c.state || 'desconhecido'}</Badge>} lines={[c.image, [c.status, c.ports].filter(Boolean).join(' · ')]}
            actions={<>{up ? <><Button size="sm" variant="ghost" busy={busy === c.id + 'restart'} onClick={() => op('restart', 'reiniciado')}>Reiniciar</Button><Button size="sm" variant="danger" busy={busy === c.id + 'stop'} onClick={() => op('stop', 'parado')}>Parar</Button></> : <Button size="sm" variant="tonal" busy={busy === c.id + 'start'} onClick={() => op('start', 'iniciado')}>Iniciar</Button>}<Button size="sm" onClick={() => setLogs({ title: c.name || c.id, kind: 'container', id: c.id })}>Logs</Button></>} />
        })}</ul> : <Hint>Nenhum container Docker encontrado (ou Docker indisponível).</Hint>}
      </Section>
      {logs ? <LogsDialog device={device} logs={logs} onClose={() => setLogs(null)} /> : null}
    </>
  )
}

function LogsDialog({ device, logs, onClose }: { device: Device; logs: Logs; onClose(): void }) {
  const { data, error, refetch, isFetching } = useQuery({ queryKey: ['logs', device.id, logs.kind, logs.id], retry: false, staleTime: 0, queryFn: () => request<{ logs?: string }>(device, 'runtime', { action: 'logs', kind: logs.kind, id: logs.id }) })
  const text = error ? 'Erro ao carregar logs: ' + error.message : data ? data.logs || '(sem saída até o momento)' : 'Carregando logs…'
  return (
    <Dialog wide title={'Logs · ' + logs.title} onClose={onClose} footer={<><Button variant="ghost" onClick={() => void copy(text, 'Logs copiados.')}>Copiar</Button><Button variant="tonal" busy={isFetching} onClick={() => void refetch()}>Atualizar</Button><Button variant="primary" onClick={onClose}>Fechar</Button></>}>
      <pre key={text} ref={node => { if (node) node.scrollTop = node.scrollHeight }} tabIndex={0} className="max-h-[55dvh] overflow-auto whitespace-pre-wrap rounded-xl bg-bg p-3 font-mono text-[0.78rem]">{text}</pre>
    </Dialog>
  )
}
