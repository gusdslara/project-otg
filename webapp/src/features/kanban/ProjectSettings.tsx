import { BookOpenText, Globe, RefreshCw } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { cardPath } from '@/components/CardLink'
import { Empty, Field, Hint, Input, Mono, Select, Toggle } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { liveFor } from '@/features/auth/access'
import { attempt, confirmDialog, toast } from '@/features/shell/feedback'
import { openHash } from '@/features/shell/nav'
import { errorText, request } from '@/lib/api'
import { heard } from '@/lib/heard'
import { tr, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { AgentPick, Board, DevEnvironment, KanbanProject } from '@/lib/types'
import { useDevices } from '@/live/hooks'
import { keys } from '@/live/live'
import { useMachine } from '@/live/machines'
import { AgentPicker, pickBody } from './AgentPicker'
import { useKanban } from './api'
import { docsCard, openDocsCard } from './docs'
import { devProblems, domainOk, nameOk } from './model'
import { ProjectFields } from './ProjectFields'

/** Exemplos do que se escreve em cada campo: branch, comando e endereço são iguais em todo idioma. */
const SAMPLES = { branch: 'main', address: 'https://', command: 'deployer up', dev: { branch: 'dev', address: 'https://dev.', command: 'deployer up --env dev' } }

export function ProjectSettings({ projects, initial, onClose }: { projects: KanbanProject[]; initial?: string; onClose(): void }) {
  const t = useT()
  const [id, setId] = useState(initial || projects[0]?.id || '')
  const project = projects.find(p => p.id === id)
  const machine = useMachine(project?.host ?? '')
  return (
    <Dialog wide title={t('Ajustes do projeto')} onClose={onClose}>
      {project ? <div className="grid gap-5">
        <div className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]"><ProjectFields projects={projects} value={id} marked onChange={setId} /></div>
        {project.repo ? <Mono className="-mt-3">{project.host ? t('{{name}} em {{machine}}', { name: project.repo, machine: machine.name || project.host }) : project.repo}</Mono> : null}
        <SettingsForm key={project.id} project={project} />
        <WholeDocs key={'t' + project.id} project={project} />
        <DomainWizard key={'d' + project.id} project={project} />
      </div> : <Empty icon={Globe} title={t('Nenhum projeto')}>{t('Os projetos das suas máquinas aparecem aqui quando elas se conectam ao painel.')}</Empty>}
    </Dialog>
  )
}

function SettingsForm({ project }: { project: KanbanProject }) {
  const t = useT()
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
      ...(project.docs ? { docs: form.docs } : {}),
      // Um relay antigo não tem ambiente de dev e ignoraria o campo calado: aí ele nem é enviado.
      ...(project.dev ? { dev: { enabled: dev.enabled, branch: dev.branch.trim() || 'dev', deployCommand: dev.deployCommand?.trim() || null, url: dev.url?.trim() || null } } : {}),
    }); toast(tr('Configuração salva.')) }
    catch (failure) { setError(errorText(failure)) } finally { setBusy(false) }
  }
  return (
    <form className="grid gap-5" onSubmit={event => { event.preventDefault(); void submit() }}>
      {project.pausedReason && !project.enabled ? <p role="status" className="rounded-lg bg-warn-soft px-3 py-2 text-sm">{heard(project.pausedReason)}</p> : null}
      <Toggle label={t('Automação ligada')} hint={t('Desligada, a IA não pega nenhum card deste projeto.')} checked={form.enabled ?? false} onChange={enabled => set({ enabled })} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('Branch de destino')} hint={t('Para onde vai o merge. Por enquanto, a main.')}><Input value={form.targetBranch ?? ''} placeholder={SAMPLES.branch} onChange={event => set({ targetBranch: event.target.value })} /></Field>
        <Field label={t('Endereço publicado')}><Input type="url" value={form.url ?? ''} placeholder={project.urlDetected && project.url ? project.url : SAMPLES.address} onChange={event => set({ url: event.target.value })} /></Field>
        <Field label={t('Comando de testes')}><Input className="font-mono" value={form.testCommand ?? ''} placeholder={project.detectedTestCommand ?? 'bun test'} onChange={event => set({ testCommand: event.target.value })} /></Field>
        <Field label={t('Comando de publicação')}><Input className="font-mono" value={form.deployCommand ?? ''} placeholder={SAMPLES.command} onChange={event => set({ deployCommand: event.target.value })} /></Field>
      </div>
      <div className="grid gap-1">
        <Toggle label={t('Pegar cards sozinha')} hint={t('Um card movido para A fazer já começa sozinho na vez dele. Ligado, a IA pega também os que já estavam lá sem ninguém ter liberado.')} checked={form.autoStart ?? false} onChange={autoStart => set({ autoStart })} />
        <Toggle label={t('Revisar sozinha')} hint={t('A revisora pega os cards em Pronto e faz o merge se aprovar.')} checked={form.autoReview ?? false} onChange={autoReview => set({ autoReview })} />
        <Toggle label={t('Publicar sozinha')} hint={t('Publica depois do merge. Desligado, espera o botão Publicar.')} checked={form.autoPublish ?? false} onChange={autoPublish => set({ autoPublish })} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
      <AgentPicker label={t('Quem programa')} role="coder" value={form.coder} onChange={coder => set({ coder })} host={project.host} repo={project.repo} />
      <AgentPicker label={t('Quem revisa')} role="reviewer" value={form.reviewer} onChange={reviewer => set({ reviewer })} host={project.host} repo={project.repo} />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('Tentativas por card')}><Input type="number" min={1} max={10} value={form.maxAttempts ?? ''} placeholder="3" onChange={event => set({ maxAttempts: number(event.target.value) })} /></Field>
        <Field label={t('Minutos por tentativa')}><Input type="number" min={5} max={1440} value={form.maxMinutes ?? ''} placeholder="60" onChange={event => set({ maxMinutes: number(event.target.value) })} /></Field>
        <Field label={t('Limite de custo (US$)')}><Input type="number" min={0} step="0.5" value={form.budgetUsd ?? ''} placeholder={t('Sem limite')} onChange={event => set({ budgetUsd: number(event.target.value) })} /></Field>
      </div>
      {project.docs ? <Field label={t('Documentação')} hint={form.docs === 'off' ? t('A IA não recebe pedido de documentação, e nada é conferido.') : t('A IA documenta o que mudou na mesma branch, para pessoas e para IA, ou diz por que não precisa. O card mostra o resultado.')}>
        <Select value={form.docs} onChange={event => set({ docs: event.target.value as KanbanProject['docs'] })}><option value="card">{t('Junto com cada card')}</option><option value="off">{t('Não gerar')}</option></Select></Field>
        : <Hint>{t('O painel desta instalação ainda não pede documentação em cada card. Atualize o painel para configurar.')}</Hint>}
      <section aria-label={t('Ambiente de dev')} className="grid gap-3 rounded-xl border p-3.5">
        <div><h3>{t('Ambiente de dev')}</h3>
          <Hint>{dev.enabled ? t('Ligado: os cards novos nascem da branch de dev, fazem merge nela e publicam no endereço de dev.') : t('Desligado: tudo segue na main. Os cards saem da branch de destino, fazem merge nela e publicam com o comando de produção.')} {t('Levar de dev para a main é um passo seu, ainda não automático.')}</Hint></div>
        {project.dev ? <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('Branch de dev')}><Input className="font-mono" value={dev.branch} placeholder={SAMPLES.dev.branch} onChange={event => setDev({ branch: event.target.value })} /></Field>
            <Field label={t('Publicação em dev')}><Input className="font-mono" value={dev.deployCommand ?? ''} placeholder={SAMPLES.dev.command} onChange={event => setDev({ deployCommand: event.target.value })} /></Field>
            <Field label={t('Endereço de dev')}><Input type="url" value={dev.url ?? ''} placeholder={SAMPLES.dev.address} onChange={event => setDev({ url: event.target.value })} /></Field>
          </div>
          <Toggle label={t('Usar o ambiente de dev')} hint={missing.length ? t('Só liga com os três campos preenchidos e diferentes dos de produção.') : t('Vale para os cards criados daqui em diante.')} checked={dev.enabled} disabled={!dev.enabled && missing.length > 0} onChange={enabled => setDev({ enabled })} />
          {missing.length ? <ul aria-label={t('O que falta para ligar o ambiente de dev')} className={cn('grid gap-0.5 text-xs', dev.enabled ? 'text-danger' : 'text-muted')}>{missing.map(item => <li key={item}>{item}</li>)}</ul> : null}
        </> : <Hint>{t('O painel desta instalação ainda não tem ambiente de dev. Atualize o painel para configurar.')}</Hint>}
      </section>
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <Button type="submit" variant="primary" busy={busy} className="justify-self-end">{t('Salvar configuração')}</Button>
    </form>
  )
}

/** Um card comum, que documenta o projeto inteiro. Nasce em Ideias: nada começa por causa do botão, e sim quando a pessoa o põe em A fazer. */
function WholeDocs({ project }: { project: KanbanProject }) {
  const t = useT()
  const { create } = useKanban()
  const queries = useQueryClient()
  const [busy, setBusy] = useState(false)
  const ask = () => attempt(async () => {
    const same = openDocsCard(queries.getQueryData<Board>(keys.board)?.cards ?? [], project.id)
    if (same) { toast(tr('O card #{{number}} já pede isso.', { number: same.number }), 'info', { label: tr('Abrir'), run: () => openHash(cardPath(same.id)) }); return }
    setBusy(true)
    try { const { card } = await create(docsCard(project.id)) as { card: { id: string; number: number } }; toast(tr('Card #{{number}} criado.', { number: card.number }), 'info', { label: tr('Abrir'), run: () => openHash(cardPath(card.id)) }) } finally { setBusy(false) }
  })
  return (
    <section aria-label={t('Documentação do projeto inteiro')} className="grid gap-3 border-t pt-5">
      <div><h3>{t('Documentação do projeto inteiro')}</h3><Hint>{t('Cria um card em Ideias para a IA ler o projeto e escrever o que falta. Ele começa quando você o mover para A fazer, e passa por testes e review como qualquer outro.')}</Hint></div>
      <Button size="sm" icon={BookOpenText} busy={busy} className="justify-self-start" onClick={() => void ask()}>{t('Completar a documentação do projeto')}</Button>
    </section>
  )
}

/** Cria o DNS na Hostinger, só se o endereço estiver livre; nada é sobrescrito. */
function DomainWizard({ project }: { project: KanbanProject }) {
  const t = useT()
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
      if (!list.length) toast(tr('Nenhum domínio encontrado nessa conta.'), 'warn')
    } catch (error) { toast(errorText(error), 'error') } finally { setBusy('') }
  }
  const submit = async () => {
    if (!await confirmDialog(tr('Criar {{address}}?', { address }), tr('Um registro DNS novo vai apontar para a VPS. Se o endereço já existir, nada muda.'), tr('Criar endereço'))) return
    setBusy('create'); setResult(null)
    try { const created = await create(project.id, { domain: domain.toLowerCase(), name: name.toLowerCase(), ttl: Number(ttl) }, device); setResult({ ok: true, text: created.created === false ? tr('{{address}} já existia e já aponta para a VPS. Nada mudou no DNS; confira se não é de outro projeto.', { address }) : tr('{{address}} criado. A propagação leva alguns minutos.', { address }), url: created.project?.url ?? undefined }) }
    catch (error) { setResult({ ok: false, text: errorText(error) }) } finally { setBusy('') }
  }
  return (
    <section aria-label={t('Domínio do projeto')} className="grid gap-3 border-t pt-5">
      <div><h3>{t('Domínio do projeto')}</h3><Hint>{t('Cria o endereço na Hostinger com TTL baixo, só se estiver livre.')}</Hint></div>
      <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void submit() }}>
        <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr_7rem]">
          <Field label={t('Nome')} hint={t('@ usa o domínio puro')}><Input value={name} onChange={event => setName(event.target.value.trim())} aria-invalid={!nameOk(name)} /></Field>
          <Field label={t('Domínio')}>{domains?.length ? <Select value={domain} onChange={event => setDomain(event.target.value)}><option value="">{t('Escolha')}</option>{domains.map(d => <option key={d}>{d}</option>)}</Select> : <Input value={domain} placeholder={t('meusite.com.br')} onChange={event => setDomain(event.target.value.trim())} />}</Field>
          <Field label={t('TTL (s)')}><Input type="number" min={60} max={86400} value={ttl} onChange={event => setTtl(event.target.value)} /></Field>
        </div>
        <div className="flex flex-wrap items-center gap-2"><Button size="sm" icon={RefreshCw} busy={busy === 'list'} onClick={() => void load()}>{t('Carregar domínios')}</Button>{valid ? <Mono>{address}</Mono> : null}<Button type="submit" size="sm" variant="primary" icon={Globe} className="ml-auto" busy={busy === 'create'} disabled={!valid}>{t('Criar endereço')}</Button></div>
        {result ? <p role={result.ok ? 'status' : 'alert'} className={result.ok ? 'rounded-lg bg-accent-soft px-3 py-2 text-sm' : 'rounded-lg bg-danger-soft px-3 py-2 text-sm'}>{result.text}</p> : null}
      </form>
    </section>
  )
}
