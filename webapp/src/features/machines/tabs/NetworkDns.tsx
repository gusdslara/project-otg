import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, Link2, ShieldCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Badge, Field, Hint, Input, Mono, Section, Select } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { namesKey } from '@/features/dev/data'
import { confirmLight } from '@/features/ops/confirm'
import { attempt, copy, toast } from '@/features/shell/feedback'
import { request } from '@/lib/api'
import { msg, tr, useT } from '@/lib/i18n'
import type { Device } from '@/lib/types'
import { Trouble } from '../state'
import { askDns, recordsOf, type DnsRow } from './NetworkAsk'
import { Item, UrlActions, validPort } from './NetworkItem'

interface Dns {
  /** Com as contas do painel, o token da Hostinger fica nele, nunca na máquina. */
  relay?: boolean
  lanIp?: string; devProxyAvailable?: boolean; avahiAvailable?: boolean; configured?: string[]; defaultTargetIp?: string
  localRoutes?: { slug: string; port: number; url?: string }[]; mdnsRoutes?: { slug: string; hostname: string; port: number; url?: string; avahiActive?: boolean; caddySnippet?: string }[]
}
interface Published { manual?: boolean; fqdn: string; type: string; value: string; provider?: string; ttl?: number; instructions?: string }
interface Verified { fqdn: string; type: string; expected: string; actual?: string[]; matched: boolean; error?: string }
type Result = { kind: 'published'; data: Published } | { kind: 'verified'; data: Verified }
/** Um nome e uma porta trazidos da lista de portas; nonce muda a cada pedido, para o formulário receber de novo. */
export interface Prefill { slug: string; port: string; nonce: number }

/** Nomes para o que roda aqui: na rede de casa (dev-proxy ou mDNS) e no DNS público, com as credenciais guardadas na máquina. */
export function DnsSection({ device, prefill, lock }: { device: Device; prefill: Prefill; lock?: string }) {
  const t = useT()
  const queries = useQueryClient()
  const key = ['dns', device.id]
  const dns = useQuery({ queryKey: key, retry: false, staleTime: 60_000, queryFn: ({ signal }) => request<Dns>(device, 'dns', undefined, { signal }) })
  const call = <T,>(body: object) => request<T>(device, 'dns', body)
  const refresh = () => queries.invalidateQueries({ queryKey: key })
  const state = dns.data
  const configured = new Set(state?.configured ?? [])
  const routes = (state?.localRoutes?.length ?? 0) + (state?.mdnsRoutes?.length ?? 0)
  const remove = (slug: string, mode: string) => attempt(async () => {
    if (!await confirmLight({ title: tr('Remover o domínio local {{slug}}?', { slug }), verb: tr('Remover'), pc: device.id, message: tr('O endereço para de responder. O servidor continua rodando.') })) return
    await call({ action: 'local-unexpose', slug, mode }); toast(tr('Domínio local removido.')); await refresh()
  })
  return (
    <Section title={t('Domínios e DNS')} icon={Link2}>
      {dns.error ? <Trouble error={dns.error} pc={device.id} what={t('Não deu para ler os domínios.')} retry={dns.refetch} /> : null}
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm">{t('Domínio local (sem porta)')}</h3>{state?.lanIp ? <Mono className="text-xs">LAN {state.lanIp}</Mono> : null}{state ? <><Badge tone={state.devProxyAvailable ? 'done' : 'idle'}>{state.devProxyAvailable ? 'dev-proxy' : t('sem dev-proxy')}</Badge><Badge tone={state.avahiAvailable ? 'done' : 'idle'}>{state.avahiAvailable ? 'mDNS' : t('sem mDNS')}</Badge></> : null}</div>
        <LocalForm key={prefill.nonce} prefill={prefill} lock={lock} onSubmit={async body => { const result = await call<{ url?: string }>({ action: 'local-expose', ...body }); toast(result.url ? tr('Domínio local ativo: {{url}}', { url: result.url }) : tr('Domínio local ativo.')); await refresh() }} />
        {routes ? <ul className="divide-y border-y">
          {state?.localRoutes?.map(r => <Item key={r.slug} pc={device.id} tone="live" title={<Mono className="text-ink">{r.slug}</Mono>} badges={<><Mono className="text-xs">:{r.port}</Mono><Badge>{'dev-proxy'}</Badge></>} actions={<><UrlActions url={r.url} /><Button size="sm" variant="danger" disabled={Boolean(lock)} title={lock} onClick={() => void remove(r.slug, 'dev-proxy')}>{t('Remover')}</Button></>} />)}
          {state?.mdnsRoutes?.map(m => <Item key={m.hostname} pc={device.id} tone={m.avahiActive ? 'live' : 'warn'} title={<Mono className="text-ink">{m.hostname}</Mono>} badges={<><Mono className="text-xs">:{m.port}</Mono><Badge>{m.avahiActive ? t('mDNS ativo') : 'mDNS / Caddy'}</Badge></>} lines={[m.caddySnippet && 'Caddy (:80): ' + m.caddySnippet]}
            actions={<><UrlActions url={m.url} />{m.caddySnippet ? <Button size="sm" variant="ghost" onClick={() => void copy(m.caddySnippet!)}>{t('Copiar o trecho do Caddy')}</Button> : null}<Button size="sm" variant="danger" disabled={Boolean(lock)} title={lock} onClick={() => void remove(m.slug, 'mdns')}>{t('Remover')}</Button></>} />)}
        </ul> : state ? <Hint>{t('Nenhum domínio local. Escolha um nome e uma porta acima.')}</Hint> : null}
      </div>
      <PublicDns pc={device.id} state={state} configured={configured} call={call} />
      <Credentials key={state?.defaultTargetIp ?? ''} pc={device.id} state={state} configured={configured} save={async body => {
        const now = await call<Dns>({ action: 'configure', ...body })
        queries.setQueryData(key, now)
        // O token abre os domínios que a seção "Nomes no DNS", logo abaixo, mostra.
        await queries.invalidateQueries({ queryKey: namesKey })
        return now
      }} />
    </Section>
  )
}

function LocalForm({ prefill, lock, onSubmit }: { prefill: Prefill; lock?: string; onSubmit(body: object): Promise<void> }) {
  const t = useT()
  const [slug, setSlug] = useState(prefill.slug), [port, setPort] = useState(prefill.port), [mode, setMode] = useState('auto')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { if (prefill.nonce) { input.current?.focus(); input.current?.scrollIntoView({ block: 'center' }) } }, [prefill.nonce])
  const submit = () => attempt(async () => {
    const value = slug.trim().toLowerCase()
    if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(value)) { input.current?.focus(); throw new Error(tr('Use letras minúsculas, números e hífen no nome.')) }
    if (!validPort(Number(port))) throw new Error(tr('Informe uma porta de 1 a 65535.'))
    setBusy(true)
    try { await onSubmit({ slug: value, port: Number(port), mode }) } finally { setBusy(false) }
  })
  return (
    <form className="grid items-end gap-3 sm:grid-cols-[1fr_8rem_1fr_auto]" onSubmit={event => { event.preventDefault(); void submit() }}>
      <Field label={t('Slug')}><Input ref={input} required maxLength={41} autoCapitalize="none" spellCheck={false} placeholder={t('ex.: {{example}}', { example: 'meu-app' })} value={slug} onChange={event => setSlug(event.target.value)} /></Field>
      <Field label={t('Porta')}><Input type="number" required min={1} max={65535} placeholder="5173" value={port} onChange={event => setPort(event.target.value)} /></Field>
      <Field label={t('Modo')}><Select value={mode} onChange={event => setMode(event.target.value)}><option value="auto">{t('Automático')}</option>{['dev-proxy', 'mDNS'].map(name => <option key={name} value={name.toLowerCase()}>{name}</option>)}</Select></Field>
      <Button type="submit" variant="primary" busy={busy} disabled={Boolean(lock)} title={lock}>{t('Expor domínio local')}</Button>
    </form>
  )
}

const providers = [{ id: 'hostinger', name: 'Hostinger' }, { id: 'cloudflare', name: 'Cloudflare' }, { id: 'webhook', name: 'Webhook / DDNS' }, { id: 'manual', name: msg('Manual, em qualquer DNS') }]
const types = { A: 'A (IPv4)', AAAA: 'AAAA (IPv6)', CNAME: 'CNAME' }
type Call = <T>(body: object) => Promise<T>
function PublicDns({ pc, state, configured, call }: { pc: string; state?: Dns; configured: Set<string>; call: Call }) {
  const t = useT()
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
      <h3 className="text-sm">{t('Domínio público')}</h3>
      <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void run('publish', async () => {
        const fqdn = record.name === '@' ? record.domain : record.name + '.' + record.domain
        const now = lists ? recordsOf((await call<{ records?: DnsRow[] }>({ action: 'list-records', provider, domain: record.domain, name: record.name })).records ?? [], record.name, fqdn) : undefined
        // Manual só monta o texto para copiar: nada muda.
        if (provider !== 'manual' && !await askDns({ pc, fqdn, type, value: record.value, now })) return
        // onlyIfFree: se alguém ocupar o nome entre a pergunta e o pedido, a máquina recusa em vez de trocar o que a pessoa não viu.
        const data = await call<Published>({ action: 'upsert-record', provider, ...record, ttl: Number(ttl || 300), proxied: provider === 'cloudflare' ? proxied : undefined, ...(now && !now.some(row => row.type === type) ? { onlyIfFree: true } : {}) })
        setResult({ kind: 'published', data })
        toast(data.manual ? tr('Instruções prontas para copiar no seu DNS.') : tr('Registro publicado: {{name}}', { name: data.fqdn }))
      }) }}>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t('Provedor')} className="min-w-52 flex-1"><Select value={provider} onChange={event => { setProvider(event.target.value); setDomains(null) }}>{providers.map(item => <option key={item.id} value={item.id}>{item.id === 'manual' ? t(item.name) : item.name}</option>)}</Select></Field>
          {lists ? <Button busy={busy === 'list'} onClick={() => void run('list', async () => {
            const { domains: found = [] } = await call<{ domains?: { domain: string; status?: string }[] }>({ action: 'list-domains', provider })
            setDomains(found); if (found.length === 1) setDomain(found[0]!.domain)
            toast(found.length ? tr('{{count}} domínios na conta.', { count: found.length }) : tr('Nenhum domínio nessa conta.'))
          })}>{t('Carregar domínios')}</Button> : null}
          {domains?.length ? <Select aria-label={t('Domínios da conta')} className="w-auto" value={domain} onChange={event => { if (event.target.value) setDomain(event.target.value) }}><option value="">{t('Escolha um domínio')}</option>{domains.map(d => <option key={d.domain} value={d.domain}>{d.domain}{d.status ? ' (' + d.status + ')' : ''}</option>)}</Select> : null}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 items-end lg:grid-cols-[1.3fr_1fr_1fr_1.3fr_8.5rem]">
          <Field label={t('Domínio')}><Input required autoCapitalize="none" spellCheck={false} placeholder={t('ex.: {{example}}', { example: 'exemplo.com' })} value={domain} onChange={event => setDomain(event.target.value)} /></Field>
          <Field label={t('Subdomínio (@ é a raiz)')}><Input autoCapitalize="none" spellCheck={false} value={name} onChange={event => setName(event.target.value)} /></Field>
          <Field label={t('Tipo')}><Select value={type} onChange={event => setType(event.target.value)}>{Object.entries(types).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select></Field>
          <Field label={t('Destino (IP ou host)')}><Input required autoCapitalize="none" spellCheck={false} value={destination} onChange={event => setValue(event.target.value)} /></Field>
          <Field label={t('TTL em segundos')}><Input type="number" min={60} max={86400} value={ttl} onChange={event => setTtl(event.target.value)} /></Field>
        </div>
        {provider === 'cloudflare' ? <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-accent" checked={proxied} onChange={event => setProxied(event.target.checked)} />{t('Passar pelo proxy da Cloudflare')}</label> : null}
        {lists && state && !configured.has(provider + 'Token') ? <Hint>{t('Falta salvar o token deste provedor em Credenciais DNS, logo abaixo.')}</Hint> : null}
        <div className="flex flex-wrap gap-2"><Button type="submit" variant="primary" busy={busy === 'publish'}>{t('Publicar DNS')}</Button><Button busy={busy === 'verify'} onClick={() => void run('verify', async () => {
          if (!record.domain || !record.value) throw new Error(tr('Informe o domínio e o destino para verificar.'))
          const data = await call<Verified>({ action: 'verify', ...record })
          setResult({ kind: 'verified', data })
          toast(data.matched ? tr('O DNS já responde com este destino.') : tr('O DNS ainda não responde com este destino.'), data.matched ? 'info' : 'warn')
        })}>{t('Verificar propagação')}</Button></div>
      </form>
      {result?.kind === 'published' ? <div role="status" className="grid gap-2 rounded-xl border p-3"><div className="flex flex-wrap items-center gap-2"><Badge tone={result.data.manual ? 'warn' : 'done'}>{result.data.manual ? t('Falta copiar no seu DNS') : t('Publicado')}</Badge><Mono className="text-ink">{result.data.fqdn}</Mono>{result.data.manual ? null : <Mono className="text-xs">{result.data.type + ' → ' + [result.data.value, result.data.provider, 'TTL ' + result.data.ttl + ' s'].join(' · ')}</Mono>}</div>
        {result.data.instructions ? <><pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[0.78rem]">{result.data.instructions}</pre><Button size="sm" className="justify-self-start" onClick={() => void copy(result.data.instructions!)}>{t('Copiar instruções')}</Button></> : null}</div> : null}
      {result?.kind === 'verified' ? <div role="status" className="grid gap-1 rounded-xl border p-3"><div className="flex flex-wrap items-center gap-2"><Badge tone={result.data.matched ? 'done' : 'warn'}>{result.data.matched ? t('Propagado') : t('Aguardando propagação')}</Badge><Mono className="text-ink">{result.data.fqdn}</Mono><Badge>{result.data.type}</Badge></div><Mono className="text-xs">{t('Esperado: {{value}}', { value: result.data.expected })}</Mono><Mono className="text-xs">{result.data.actual?.length ? t('No DNS agora: {{value}}', { value: result.data.actual.join(', ') }) : result.data.error ? t('O DNS respondeu: {{value}}', { value: result.data.error }) : t('No DNS agora: nada')}</Mono></div> : null}
    </div>
  )
}

const credentials: { key: string; label: string; type: string; empty: string }[] = [
  { key: 'hostingerToken', label: msg('Token da Hostinger'), type: 'password', empty: '' },
  { key: 'cloudflareToken', label: msg('Token da Cloudflare'), type: 'password', empty: '' },
  { key: 'webhookUrl', label: msg('Endereço do webhook ou DDNS'), type: 'url', empty: 'https://ddns.exemplo.com/hook?host={fqdn}&ip={value}' },
  { key: 'webhookSecret', label: msg('Segredo do webhook (opcional)'), type: 'password', empty: '' },
]
const saved = [{ key: 'hostingerToken', name: 'Hostinger' }, { key: 'cloudflareToken', name: 'Cloudflare' }, { key: 'webhookUrl', name: 'Webhook' }]
/** Os tokens ficam na máquina, e o da Hostinger no painel quando ele o guarda. O campo esvazia assim que eles vão, e depois só se sabe que existem. */
function Credentials({ pc, state, configured, save }: { pc: string; state?: Dns; configured: Set<string>; save(body: object): Promise<Dns> }) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  return (
    <details className="group border-t pt-3">
      <summary className="flex min-h-11 flex-wrap items-center gap-2 text-sm font-medium"><ChevronRight className="size-4 text-muted transition-transform group-open:rotate-90" aria-hidden />{t('Credenciais DNS')}
        {saved.filter(item => configured.has(item.key)).map(item => <Badge key={item.key} tone="done">{item.name}</Badge>)}{configured.size ? null : <span className="font-normal text-muted">{t('nenhum provedor salvo')}</span>}</summary>
      <form className="grid gap-3 pt-3" onSubmit={event => {
        event.preventDefault()
        const form = event.currentTarget
        const data = new FormData(form)
        const body: Record<string, string> = { defaultTargetIp: String(data.get('defaultTargetIp') ?? '').trim() }
        for (const { key, type } of credentials) {
          const value = String(data.get(key) ?? '').trim(); if (value) body[key] = value
          if (type === 'password') (form.elements.namedItem(key) as HTMLInputElement).value = ''
        }
        void attempt(async () => { setBusy(true); try { const { relay } = await save(body); form.reset(); toast(relay && body.hostingerToken ? tr('Credenciais salvas. O token da Hostinger fica guardado no painel.') : tr('Credenciais DNS salvas na máquina.')) } finally { setBusy(false) } })
      }}>
        <div className="grid gap-3 sm:grid-cols-2">{credentials.map(c => <Field key={c.key} label={t(c.label)}><Input name={c.key} type={c.type} autoComplete="off" placeholder={configured.has(c.key) ? t('Configurada · digite para trocar') : c.empty} /></Field>)}
          <Field label={t('Destino padrão (IP)')}><Input name="defaultTargetIp" autoCapitalize="none" spellCheck={false} placeholder="203.0.113.10" defaultValue={state?.defaultTargetIp ?? ''} /></Field></div>
        <div className="flex flex-wrap gap-2"><Button type="submit" variant="primary" icon={ShieldCheck} busy={busy}>{t('Salvar credenciais')}</Button><Button variant="danger" onClick={() => void attempt(async () => {
          if (!await confirmLight({ title: tr('Limpar as credenciais DNS?'), verb: tr('Limpar'), pc, message: tr('Os tokens da Hostinger, da Cloudflare e do webhook saem desta máquina.') })) return
          await save({ hostingerToken: '', cloudflareToken: '', webhookUrl: '', webhookSecret: '' }); toast(tr('Credenciais DNS removidas.'))
        })}>{t('Limpar credenciais')}</Button></div>
      </form>
    </details>
  )
}
