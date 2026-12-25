import { Globe, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { Empty, Field, Hint, Input, Mono, Select, Toggle } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { liveFor } from '@/features/auth/access'
import { confirmDialog, toast } from '@/features/shell/feedback'
import { errorText, request } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { AgentPick, DevEnvironment, KanbanProject } from '@/lib/types'
import { useDevices } from '@/live/hooks'
import { AgentPicker, pickBody } from './AgentPicker'
import { useKanban } from './api'
import { devProblems, domainOk, nameOk } from './model'

export function ProjectSettings({ projects, initial, onClose }: { projects: KanbanProject[]; initial?: string; onClose(): void }) {
  const [id, setId] = useState(initial || projects[0]?.id || '')
  const project = projects.find(p => p.id === id)
  return (
    <Dialog wide title="Ajustes do projeto" onClose={onClose}>
      {project ? <div className="grid gap-5">
        <Field label="Projeto"><Select value={id} onChange={event => setId(event.target.value)}>{projects.map(p => <option key={p.id} value={p.id}>{p.name}{p.enabled ? '' : ' (desligado)'}</option>)}</Select></Field>
        {project.repo ? <Mono className="-mt-3">{project.repo}{project.host ? ' em ' + project.host : ''}</Mono> : null}
        <SettingsForm key={project.id} project={project} />
        <DomainWizard key={'d' + project.id} project={project} />
      </div> : <Empty icon={Globe} title="Nenhum projeto">Os projetos dos seus PCs aparecem aqui quando eles conectam ao relay.</Empty>}
    </Dialog>
  )
}

function SettingsForm({ project }: { project: KanbanProject }) {
  const { project: save } = useKanban()
  const [form, setForm] = useState<KanbanProject>(() => ({ ...project, url: project.urlDetected ? '' : project.url }))
  const dev: DevEnvironment = form.dev ?? { enabled: false, branch: 'dev' }
  const setDev = (change: Partial<DevEnvironment>) => set({ dev: { ...dev, ...change } })
  // Conferido com o endereço que vale em produção, mesmo quando ele foi detectado e o campo está vazio.
  const missing = devProblems({ ...form, url: form.url || project.url })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (change: Partial<KanbanProject>) => setForm(current => ({ ...current, ...change }))
  const number = (value: string) => value === '' ? undefined : Number(value)
  const submit = async () => {
    setBusy(true); setError('')
    const { enabled, targetBranch, testCommand, deployCommand, url, autoStart, autoReview, autoPublish, coder, reviewer, maxAttempts, maxMinutes, budgetUsd } = form
    try { await save(project.id, {
      enabled, targetBranch: targetBranch || 'main', testCommand: testCommand || null, deployCommand: deployCommand || null, url: url || null, autoStart, autoReview, autoPublish,
      ...(coder ? { coder: pickBody(coder) as AgentPick } : {}), ...(reviewer ? { reviewer: pickBody(reviewer) as AgentPick } : {}), maxAttempts, maxMinutes, budgetUsd: budgetUsd || null,
      // Um relay antigo não tem ambiente de dev e ignoraria o campo calado: aí ele nem é enviado.
      ...(project.dev ? { dev: { enabled: dev.enabled, branch: dev.branch.trim() || 'dev', deployCommand: dev.deployCommand?.trim() || null, url: dev.url?.trim() || null } } : {}),
    }); toast('Configuração salva.') }
    catch (failure) { setError(errorText(failure)) } finally { setBusy(false) }
  }
  return (
    <form className="grid gap-5" onSubmit={event => { event.preventDefault(); void submit() }}>
      {project.pausedReason && !project.enabled ? <p role="status" className="rounded-lg bg-warn-soft px-3 py-2 text-sm">{project.pausedReason}</p> : null}
      <Toggle label="Automação ligada" hint="Desligada, a IA não pega nenhum card deste projeto." checked={form.enabled ?? false} onChange={enabled => set({ enabled })} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Branch de destino" hint="Para onde vai o merge. Por enquanto, a main."><Input value={form.targetBranch ?? ''} placeholder="main" onChange={event => set({ targetBranch: event.target.value })} /></Field>
        <Field label="Endereço publicado"><Input type="url" value={form.url ?? ''} placeholder={project.urlDetected && project.url ? project.url : 'https://'} onChange={event => set({ url: event.target.value })} /></Field>
        <Field label="Comando de testes"><Input className="font-mono" value={form.testCommand ?? ''} placeholder={project.detectedTestCommand ?? 'bun test'} onChange={event => set({ testCommand: event.target.value })} /></Field>
        <Field label="Comando de publicação"><Input className="font-mono" value={form.deployCommand ?? ''} placeholder="deployer up" onChange={event => set({ deployCommand: event.target.value })} /></Field>
      </div>
      <div className="grid gap-1">
        <Toggle label="Pegar cards sozinha" hint="Começa a programar o que estiver em A fazer." checked={form.autoStart ?? false} onChange={autoStart => set({ autoStart })} />
        <Toggle label="Revisar sozinha" hint="A revisora pega os cards em Pronto e faz o merge se aprovar." checked={form.autoReview ?? false} onChange={autoReview => set({ autoReview })} />
        <Toggle label="Publicar sozinha" hint="Publica depois do merge. Desligado, espera o botão Publicar." checked={form.autoPublish ?? false} onChange={autoPublish => set({ autoPublish })} />
      </div>
      <AgentPicker label="Quem programa" role="coder" value={form.coder} onChange={coder => set({ coder })} host={project.host} fallback="Escolher" />
      <AgentPicker label="Quem revisa" role="reviewer" value={form.reviewer} onChange={reviewer => set({ reviewer })} host={project.host} fallback="Escolher" />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Tentativas por card"><Input type="number" min={1} max={10} value={form.maxAttempts ?? ''} placeholder="3" onChange={event => set({ maxAttempts: number(event.target.value) })} /></Field>
        <Field label="Minutos por tentativa"><Input type="number" min={5} max={1440} value={form.maxMinutes ?? ''} placeholder="60" onChange={event => set({ maxMinutes: number(event.target.value) })} /></Field>
        <Field label="Limite de custo (US$)"><Input type="number" min={0} step="0.5" value={form.budgetUsd ?? ''} placeholder="Sem limite" onChange={event => set({ budgetUsd: number(event.target.value) })} /></Field>
      </div>
      <section aria-label="Ambiente de dev" className="grid gap-3 rounded-xl border p-3.5">
        <div><h3>Ambiente de dev</h3>
          <Hint>{dev.enabled ? 'Ligado: os cards novos nascem da branch de dev, fazem merge nela e publicam no endereço de dev.' : 'Desligado: tudo segue na main. Os cards saem da branch de destino, fazem merge nela e publicam com o comando de produção.'} Levar de dev para a main é um passo seu, ainda não automático.</Hint></div>
        {project.dev ? <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Branch de dev"><Input className="font-mono" value={dev.branch} placeholder="dev" onChange={event => setDev({ branch: event.target.value })} /></Field>
            <Field label="Publicação em dev"><Input className="font-mono" value={dev.deployCommand ?? ''} placeholder="deployer up --env dev" onChange={event => setDev({ deployCommand: event.target.value })} /></Field>
            <Field label="Endereço de dev"><Input type="url" value={dev.url ?? ''} placeholder="https://dev." onChange={event => setDev({ url: event.target.value })} /></Field>
          </div>
          <Toggle label="Usar o ambiente de dev" hint={missing.length ? 'Só liga com os três campos preenchidos e diferentes dos de produção.' : 'Vale para os cards criados daqui em diante.'} checked={dev.enabled} disabled={!dev.enabled && missing.length > 0} onChange={enabled => setDev({ enabled })} />
          {missing.length ? <ul aria-label="O que falta para ligar o ambiente de dev" className={cn('grid gap-0.5 text-xs', dev.enabled ? 'text-danger' : 'text-muted')}>{missing.map(item => <li key={item}>{item}</li>)}</ul> : null}
        </> : <Hint>O relay desta instalação ainda não tem ambiente de dev. Atualize o relay para configurar.</Hint>}
      </section>
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <Button type="submit" variant="primary" busy={busy} className="justify-self-end">Salvar configuração</Button>
    </form>
  )
}

/** Cria o DNS na Hostinger, só se o endereço estiver livre; nada é sobrescrito. */
function DomainWizard({ project }: { project: KanbanProject }) {
  const { domain: create } = useKanban()
  const devices = useDevices()
  const [domain, setDomain] = useState('')
  const [name, setName] = useState(() => project.name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40))
  const [ttl, setTtl] = useState('300')
  const [domains, setDomains] = useState<string[] | null>(null)
  const [busy, setBusy] = useState('')
  const [result, setResult] = useState<{ ok: boolean; text: string; url?: string } | null>(null)
  const valid = domainOk(domain) && nameOk(name) && Number(ttl) >= 60
  const address = name === '@' ? domain : name + '.' + domain
  const device = (project.host && liveFor(project.host)?.device) || devices[0]
  const load = async () => {
    setBusy('list')
    try {
      const found = await request<{ domains?: { domain: string }[] }>(device!, 'dns', { action: 'list-domains', provider: 'hostinger' })
      const list = (found.domains ?? []).map(d => d.domain)
      setDomains(list)
      if (list.length === 1) setDomain(list[0]!)
      if (!list.length) toast('Nenhum domínio encontrado nessa conta.', 'warn')
    } catch (error) { toast(errorText(error), 'error') } finally { setBusy('') }
  }
  const submit = async () => {
    if (!await confirmDialog('Criar ' + address + '?', 'Um registro DNS novo vai apontar para a VPS. Se o endereço já existir, nada muda.', 'Criar endereço')) return
    setBusy('create'); setResult(null)
    try { const created = await create(project.id, { domain: domain.toLowerCase(), name: name.toLowerCase(), ttl: Number(ttl) }, device); setResult({ ok: true, text: created.created === false ? address + ' já existia e já aponta para a VPS. Nada mudou no DNS; confira se não é de outro projeto.' : address + ' criado. A propagação leva alguns minutos.', url: created.project?.url ?? undefined }) }
    catch (error) { setResult({ ok: false, text: errorText(error) }) } finally { setBusy('') }
  }
  return (
    <section aria-label="Domínio do projeto" className="grid gap-3 border-t pt-5">
      <div><h3>Domínio do projeto</h3><Hint>Cria o endereço na Hostinger com TTL baixo, só se estiver livre.</Hint></div>
      <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void submit() }}>
        <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr_7rem]">
          <Field label="Nome" hint="@ usa o domínio puro"><Input value={name} onChange={event => setName(event.target.value.trim())} aria-invalid={!nameOk(name)} /></Field>
          <Field label="Domínio">{domains?.length ? <Select value={domain} onChange={event => setDomain(event.target.value)}><option value="">Escolha</option>{domains.map(d => <option key={d}>{d}</option>)}</Select> : <Input value={domain} placeholder="meusite.com.br" onChange={event => setDomain(event.target.value.trim())} />}</Field>
          <Field label="TTL (s)"><Input type="number" min={60} max={86400} value={ttl} onChange={event => setTtl(event.target.value)} /></Field>
        </div>
        <div className="flex flex-wrap items-center gap-2"><Button size="sm" icon={RefreshCw} busy={busy === 'list'} onClick={() => void load()}>Carregar domínios</Button>{valid ? <Mono>{address}</Mono> : null}<Button type="submit" size="sm" variant="primary" icon={Globe} className="ml-auto" busy={busy === 'create'} disabled={!valid}>Criar endereço</Button></div>
        {result ? <p role={result.ok ? 'status' : 'alert'} className={result.ok ? 'rounded-lg bg-accent-soft px-3 py-2 text-sm' : 'rounded-lg bg-danger-soft px-3 py-2 text-sm'}>{result.text}</p> : null}
      </form>
    </section>
  )
}
