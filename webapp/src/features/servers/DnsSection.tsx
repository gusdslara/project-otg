import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, Link2, ShieldCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Badge, Field, Hint, Input, Mono, Section, Select } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { attempt, confirmDialog, copy, toast } from '@/features/shell/feedback'
import { request } from '@/lib/api'
import type { Device } from '@/lib/types'
import { Item, UrlActions, validPort } from './ServersPage'

interface Dns {
  lanIp?: string; devProxyAvailable?: boolean; avahiAvailable?: boolean; configured?: string[]; defaultTargetIp?: string
  localRoutes?: { slug: string; port: number; url?: string }[]; mdnsRoutes?: { slug: string; hostname: string; port: number; url?: string; avahiActive?: boolean; caddySnippet?: string }[]
}
interface Published { manual?: boolean; fqdn: string; type: string; value: string; provider?: string; ttl?: number; instructions?: string }
interface Verified { fqdn: string; type: string; expected: string; actual?: string[]; matched: boolean; error?: string }
type Result = { kind: 'published'; data: Published } | { kind: 'verified'; data: Verified }

export function DnsSection({ device, prefill }: { device: Device; prefill: { slug: string; port: string; nonce: number } }) {
  const queries = useQueryClient()
  const key = ['dns', device.id]
  const dns = useQuery({ queryKey: key, retry: false, staleTime: 60_000, queryFn: ({ signal }) => request<Dns>(device, 'dns', undefined, { signal }) })
  const call = <T,>(body: object) => request<T>(device, 'dns', body)
  const refresh = () => queries.invalidateQueries({ queryKey: key })
  const state = dns.data
  const configured = new Set(state?.configured ?? [])
  const routes = (state?.localRoutes?.length ?? 0) + (state?.mdnsRoutes?.length ?? 0)
  const remove = (slug: string, mode: string) => attempt(async () => { await call({ action: 'local-unexpose', slug, mode }); toast('Rota local removida.'); await refresh() })
  return (
    <Section title="Domínios e DNS" icon={Link2}>
      {dns.error ? <Hint>DNS indisponível neste PC: {dns.error.message}</Hint> : null}
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm">Domínio local (sem porta)</h3>{state?.lanIp ? <Mono className="text-xs">LAN {state.lanIp}</Mono> : null}{state ? <><Badge tone={state.devProxyAvailable ? 'done' : 'idle'}>{state.devProxyAvailable ? 'dev-proxy' : 'sem dev-proxy'}</Badge><Badge tone={state.avahiAvailable ? 'done' : 'idle'}>{state.avahiAvailable ? 'Avahi mDNS' : 'sem Avahi'}</Badge></> : null}</div>
        <LocalForm key={prefill.nonce} prefill={prefill} onSubmit={async body => { const result = await call<{ url?: string }>({ action: 'local-expose', ...body }); toast(result.url ? 'Domínio local ativo: ' + result.url : 'Domínio local exposto.'); await refresh() }} />
        {routes ? <ul className="divide-y border-y">
          {state?.localRoutes?.map(r => <Item key={r.slug} tone="live" title={<Mono className="text-ink">{r.slug}</Mono>} badges={<><Mono className="text-xs">:{r.port}</Mono><Badge>dev-proxy</Badge></>} actions={<><UrlActions url={r.url} /><Button size="sm" variant="danger" onClick={() => void remove(r.slug, 'dev-proxy')}>Remover</Button></>} />)}
          {state?.mdnsRoutes?.map(m => <Item key={m.hostname} tone={m.avahiActive ? 'live' : 'warn'} title={<Mono className="text-ink">{m.hostname}</Mono>} badges={<><Mono className="text-xs">:{m.port}</Mono><Badge>{m.avahiActive ? 'mDNS ativo' : 'mDNS / Caddy'}</Badge></>} lines={[m.caddySnippet && 'Caddy (:80): ' + m.caddySnippet]}
            actions={<><UrlActions url={m.url} />{m.caddySnippet ? <Button size="sm" variant="ghost" onClick={() => void copy(m.caddySnippet!, 'Snippet Caddy copiado.')}>Copiar Caddy</Button> : null}<Button size="sm" variant="danger" onClick={() => void remove(m.slug, 'mdns')}>Remover</Button></>} />)}
        </ul> : <Hint>Nenhum domínio local exposto no momento. Escolha um slug e uma porta acima.</Hint>}
      </div>
      <PublicDns state={state} configured={configured} call={call} />
      <Credentials key={state?.defaultTargetIp ?? ''} state={state} configured={configured} save={async body => { queries.setQueryData(key, await call<Dns>({ action: 'configure', ...body })) }} />
    </Section>
  )
}

function LocalForm({ prefill, onSubmit }: { prefill: { slug: string; port: string; nonce: number }; onSubmit(body: object): Promise<void> }) {
  const [slug, setSlug] = useState(prefill.slug), [port, setPort] = useState(prefill.port), [mode, setMode] = useState('auto')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { if (prefill.nonce) { input.current?.focus(); input.current?.scrollIntoView({ block: 'center' }) } }, [prefill.nonce])
  const submit = () => attempt(async () => {
    const value = slug.trim().toLowerCase()
    if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(value)) { input.current?.focus(); throw new Error('Slug inválido (letras minúsculas, números e hífen).') }
    if (!validPort(Number(port))) throw new Error('Informe uma porta válida (1 a 65535).')
    setBusy(true)
    try { await onSubmit({ slug: value, port: Number(port), mode }) } finally { setBusy(false) }
  })
  return (
    <form className="grid items-end gap-3 sm:grid-cols-[1fr_8rem_1fr_auto]" onSubmit={event => { event.preventDefault(); void submit() }}>
      <Field label="Slug"><Input ref={input} required maxLength={41} placeholder="ex.: meu-app" value={slug} onChange={event => setSlug(event.target.value)} /></Field>
      <Field label="Porta"><Input type="number" required min={1} max={65535} placeholder="5173" value={port} onChange={event => setPort(event.target.value)} /></Field>
      <Field label="Modo"><Select value={mode} onChange={event => setMode(event.target.value)}><option value="auto">Auto (dev-proxy / mDNS)</option><option value="dev-proxy">dev-proxy</option><option value="mdns">mDNS (.local)</option></Select></Field>
      <Button type="submit" variant="primary" busy={busy}>Expor domínio local</Button>
    </form>
  )
}

type Call = <T>(body: object) => Promise<T>
function PublicDns({ state, configured, call }: { state?: Dns; configured: Set<string>; call: Call }) {
  const [provider, setProvider] = useState('hostinger')
  const [domain, setDomain] = useState(''), [name, setName] = useState('app'), [type, setType] = useState('A')
  const [value, setValue] = useState<string | null>(null)
  const [ttl, setTtl] = useState('300'), [proxied, setProxied] = useState(false)
  const [domains, setDomains] = useState<{ domain: string; status?: string }[] | null>(null)
  const [busy, setBusy] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const lists = provider === 'hostinger' || provider === 'cloudflare'
  const destination = value ?? (type === 'A' ? state?.defaultTargetIp ?? '' : '')
  const record = { domain: domain.trim().toLowerCase(), name: name.trim().toLowerCase() || '@', type, value: destination.trim() }
  const run = (id: string, action: () => Promise<void>) => attempt(async () => { setBusy(id); try { await action() } finally { setBusy('') } })
  return (
    <div className="grid gap-3 border-t pt-4">
      <h3 className="text-sm">Domínio público</h3>
      <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void run('publish', async () => {
        const data = await call<Published>({ action: 'upsert-record', provider, ...record, ttl: Number(ttl || 300), proxied: provider === 'cloudflare' ? proxied : undefined })
        setResult({ kind: 'published', data })
        toast(data.manual ? 'Instruções geradas para copiar no seu DNS.' : 'Registro publicado: ' + data.fqdn)
      }) }}>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Provedor" className="min-w-52 flex-1"><Select value={provider} onChange={event => { setProvider(event.target.value); setDomains(null) }}><option value="hostinger">Hostinger API</option><option value="cloudflare">Cloudflare API</option><option value="webhook">Webhook / DDNS</option><option value="manual">Manual (qualquer DNS)</option></Select></Field>
          {lists ? <Button busy={busy === 'list'} onClick={() => void run('list', async () => {
            const { domains: found = [] } = await call<{ domains?: { domain: string; status?: string }[] }>({ action: 'list-domains', provider })
            setDomains(found); if (found.length === 1) setDomain(found[0]!.domain)
            toast(found.length ? found.length + ' domínio(s) carregado(s).' : 'Nenhum domínio encontrado nessa conta.')
          })}>Carregar domínios</Button> : null}
          {domains?.length ? <Select aria-label="Domínios carregados da conta" className="w-auto" value={domain} onChange={event => { if (event.target.value) setDomain(event.target.value) }}><option value="">Selecione ({domains.length})</option>{domains.map(d => <option key={d.domain} value={d.domain}>{d.domain}{d.status ? ' (' + d.status + ')' : ''}</option>)}</Select> : null}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1.3fr_1fr_1fr_1.3fr_6rem]">
          <Field label="Domínio"><Input required placeholder="meusite.com.br" value={domain} onChange={event => setDomain(event.target.value)} /></Field>
          <Field label="Subdomínio (@ = raiz)"><Input placeholder="app ou @" value={name} onChange={event => setName(event.target.value)} /></Field>
          <Field label="Tipo"><Select value={type} onChange={event => setType(event.target.value)}><option value="A">A (IPv4)</option><option value="AAAA">AAAA (IPv6)</option><option value="CNAME">CNAME (Hostname)</option></Select></Field>
          <Field label="Destino (IP ou host)"><Input required value={destination} onChange={event => setValue(event.target.value)} /></Field>
          <Field label="TTL (s)"><Input type="number" min={60} max={86400} value={ttl} onChange={event => setTtl(event.target.value)} /></Field>
        </div>
        {provider === 'cloudflare' ? <label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-accent" checked={proxied} onChange={event => setProxied(event.target.checked)} />Proxy Cloudflare (laranja)</label> : null}
        {lists && state && !configured.has(provider + 'Token') ? <Hint>Falta salvar o token deste provedor em Credenciais DNS, logo abaixo.</Hint> : null}
        <div className="flex flex-wrap gap-2"><Button type="submit" variant="primary" busy={busy === 'publish'}>Publicar DNS</Button><Button busy={busy === 'verify'} onClick={() => void run('verify', async () => {
          if (!record.domain || !record.value) throw new Error('Informe domínio e destino para verificar.')
          const data = await call<Verified>({ action: 'verify', ...record })
          setResult({ kind: 'verified', data })
          toast(data.matched ? 'DNS propagado!' : 'Ainda aguardando propagação.', data.matched ? 'info' : 'warn')
        })}>Verificar propagação</Button></div>
      </form>
      {result?.kind === 'published' ? <div role="status" className="grid gap-2 rounded-xl border p-3"><div className="flex flex-wrap items-center gap-2"><Badge tone={result.data.manual ? 'warn' : 'done'}>{result.data.manual ? 'Manual' : 'Publicado'}</Badge><Mono className="text-ink">{result.data.fqdn}</Mono>{result.data.manual ? null : <Mono className="text-xs">{result.data.type} → {result.data.value} · {result.data.provider} · TTL {result.data.ttl} s</Mono>}</div>
        {result.data.instructions ? <><pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[0.78rem]">{result.data.instructions}</pre><Button size="sm" className="justify-self-start" onClick={() => void copy(result.data.instructions!, 'Instruções copiadas.')}>Copiar instruções</Button></> : null}</div> : null}
      {result?.kind === 'verified' ? <div role="status" className="grid gap-1 rounded-xl border p-3"><div className="flex flex-wrap items-center gap-2"><Badge tone={result.data.matched ? 'done' : 'warn'}>{result.data.matched ? 'Propagado' : 'Aguardando propagação'}</Badge><Mono className="text-ink">{result.data.fqdn}</Mono><Badge>{result.data.type}</Badge></div><Mono className="text-xs">Esperado: {result.data.expected}</Mono><Mono className="text-xs">{result.data.actual?.length ? 'Atual no DNS: ' + result.data.actual.join(', ') : result.data.error ? 'Status DNS: ' + result.data.error : 'Atual no DNS: (vazio)'}</Mono></div> : null}
    </div>
  )
}

const credentials: { key: string; label: string; type: string; empty: string }[] = [
  { key: 'hostingerToken', label: 'Hostinger API Token', type: 'password', empty: 'Token Bearer da Hostinger' },
  { key: 'cloudflareToken', label: 'Cloudflare API Token', type: 'password', empty: 'API Token da Cloudflare' },
  { key: 'webhookUrl', label: 'Webhook / DDNS URL', type: 'url', empty: 'https://ddns.exemplo.com/hook?host={fqdn}&ip={value}' },
  { key: 'webhookSecret', label: 'Webhook Secret', type: 'password', empty: 'Opcional (Authorization Bearer)' },
]
function Credentials({ state, configured, save }: { state?: Dns; configured: Set<string>; save(body: object): Promise<void> }) {
  const [busy, setBusy] = useState(false)
  return (
    <details className="group border-t pt-3">
      <summary className="flex min-h-10 flex-wrap items-center gap-2 text-sm font-medium"><ChevronRight className="size-4 text-muted transition-transform group-open:rotate-90" aria-hidden />Credenciais DNS
        {configured.has('hostingerToken') ? <Badge tone="done">Hostinger</Badge> : null}{configured.has('cloudflareToken') ? <Badge tone="done">Cloudflare</Badge> : null}{configured.has('webhookUrl') ? <Badge tone="done">Webhook</Badge> : null}{configured.size ? null : <span className="font-normal text-muted">nenhum provedor salvo</span>}</summary>
      <form className="grid gap-3 pt-3" onSubmit={event => {
        event.preventDefault()
        const form = event.currentTarget
        const data = new FormData(form)
        const body: Record<string, string> = { defaultTargetIp: String(data.get('defaultTargetIp') ?? '').trim() }
        for (const { key } of credentials) { const value = String(data.get(key) ?? '').trim(); if (value) body[key] = value }
        void attempt(async () => { setBusy(true); try { await save(body); form.reset(); toast('Credenciais DNS salvas no PC.') } finally { setBusy(false) } })
      }}>
        <div className="grid gap-3 sm:grid-cols-2">{credentials.map(c => <Field key={c.key} label={c.label}><Input name={c.key} type={c.type} autoComplete="off" placeholder={configured.has(c.key) ? 'Configurado · digite para trocar' : c.empty} /></Field>)}
          <Field label="IP padrão da VPS"><Input name="defaultTargetIp" placeholder="ex.: 203.0.113.10" defaultValue={state?.defaultTargetIp ?? ''} /></Field></div>
        <div className="flex flex-wrap gap-2"><Button type="submit" variant="primary" icon={ShieldCheck} busy={busy}>Salvar credenciais</Button><Button variant="danger" onClick={() => void attempt(async () => {
          if (!await confirmDialog('Limpar credenciais DNS?', 'Remover tokens da Hostinger, Cloudflare e Webhook salvos neste PC?', 'Limpar', true)) return
          await save({ hostingerToken: '', cloudflareToken: '', webhookUrl: '', webhookSecret: '' }); toast('Credenciais DNS removidas.')
        })}>Limpar tokens</Button></div>
      </form>
    </details>
  )
}
