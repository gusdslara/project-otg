import { useQuery } from '@tanstack/react-query'
import { TriangleAlert } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Copy } from '@/components/Copy'
import { Origin } from '@/components/Origin'
import { Problem } from '@/components/Problem'
import { Field, Hint, Input, Select, Skeletons, Toggle } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { copy, toast } from '@/features/shell/feedback'
import { ApiError, errorText } from '@/lib/api'
import { msg, tr, useT } from '@/lib/i18n'
import { when } from '@/lib/time'
import { cn } from '@/lib/utils'
import { bare, policyName, useDevAct, words, written, type DevAccess, type DevPolicy, type DevServer } from './data'

const EXAMPLE = { command: 'bun run dev', path: '/api' }

/** O que o programa escreveu por último. Enquanto a janela está aberta, relê sozinha. */
export function LogDialog({ pc, server, onClose }: { pc: string; server: DevServer; onClose(): void }) {
  const t = useT()
  const act = useDevAct(pc)
  const { data, error, refetch } = useQuery({
    queryKey: ['dev-log', pc, server.id], retry: false, staleTime: 0, refetchInterval: query => query.state.error ? false : 3000,
    queryFn: async () => { const reply = await act({ action: 'logs', id: server.id, lines: 400 }); return 'lines' in reply ? reply.lines : [] },
  })
  const text = data?.join('\n') ?? ''
  return (
    <Dialog wide title={t('Log de {{name}}', { name: server.name })} onClose={onClose} footer={<>{text ? <Button variant="ghost" onClick={() => void copy(text)}>{t('Copiar')}</Button> : null}<Button variant="primary" onClick={onClose}>{t('Fechar')}</Button></>}>
      <div className="grid gap-3"><Origin pc={pc} />
        {error && !data ? <Problem error={error} pc={pc} retry={refetch} /> : !data ? <Skeletons count={3} className="h-5" /> : text
          ? <pre key={text.length} ref={node => { if (node) node.scrollTop = node.scrollHeight }} tabIndex={0} aria-label={t('Log de {{name}}', { name: server.name })} className="max-h-[55dvh] overflow-auto whitespace-pre-wrap rounded-xl bg-bg p-3 font-mono text-[0.78rem] [overflow-wrap:anywhere]">{text}</pre>
          : <Hint>{t('O programa ainda não escreveu nada.')}</Hint>}
      </div>
    </Dialog>
  )
}

const accesses: { id: DevAccess; label: string; hint: string }[] = [
  { id: 'team', label: msg('Quem entra no OTG'), hint: msg('Só quem tem acesso a este projeto, com a própria conta.') },
  { id: 'link', label: msg('Quem tem o link'), hint: msg('Sem conta, por um prazo. Serve para mostrar a um cliente.') },
  { id: 'public', label: msg('Qualquer pessoa'), hint: msg('Sem conta e sem prazo, até você fechar.') },
]
const HOURS = [1, 4, 8, 24]
export function AccessDialog({ pc, server, onClose }: { pc: string; server: DevServer; onClose(): void }) {
  const t = useT()
  const act = useDevAct(pc)
  const [access, setAccess] = useState<DevAccess>(server.access)
  const [hours, setHours] = useState(8)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [made, setMade] = useState<{ url: string; expiresAt: number }>()
  const save = async () => {
    setBusy(true); setError('')
    try {
      const reply = await act({ action: 'share', id: server.id, access, ...(access === 'link' ? { hours } : {}) })
      if ('url' in reply) return setMade(reply)
      toast(access === 'team' ? tr('Agora só quem entra no OTG abre este endereço.') : tr('Agora qualquer pessoa abre este endereço.'))
      onClose()
    } catch (failure) { if (!(failure instanceof ApiError && failure.body.cancelled)) setError(errorText(failure)) } finally { setBusy(false) }
  }
  if (made) return (
    <Dialog title={t('O link está pronto')} onClose={onClose} footer={<Button variant="primary" onClick={onClose}>{t('Fechar')}</Button>}>
      <div className="grid gap-3 text-sm"><Copy value={made.url} className="rounded-lg bg-bg px-3 py-2 font-mono text-[0.8rem]"><span className="min-w-0 break-all">{made.url}</span></Copy>
        <p>{t('Vale até {{when}}. Quem tiver este link entra sem conta.', { when: when(made.expiresAt) })}</p><Hint>{t('Ele não aparece de novo. Criar outro link, ou mudar quem pode abrir, encerra este.')}</Hint></div>
    </Dialog>
  )
  return (
    <Dialog title={t('Quem pode abrir {{address}}?', { address: bare(server.url ?? server.name) })} onClose={onClose} footer={<><Button onClick={onClose}>{t('Cancelar')}</Button>
      <Button variant={access === 'public' ? 'solidDanger' : 'primary'} busy={busy} disabled={access === server.access && access !== 'link'} onClick={() => void save()}>{access === 'public' ? t('Abrir para qualquer pessoa') : access === 'link' ? t('Criar o link') : t('Salvar')}</Button></>}>
      <div className="grid gap-3 text-sm">
        <Choices<DevAccess> label={t('Quem pode abrir')} name="acesso" value={access} onChange={setAccess} items={accesses.map(item => ({ id: item.id, label: t(item.label), hint: t(item.hint) }))} />
        {access === 'link' ? <Field label={t('Vale por')}><Select value={hours} onChange={event => setHours(Number(event.target.value))}>{HOURS.map(count => <option key={count} value={count}>{t('{{count}} horas', { count })}</option>)}</Select></Field> : null}
        {server.state === 'running' && (server.access === 'public' ? access !== 'public' : server.access === 'link' && access !== 'public') ? <Hint>{t('O servidor é aberto de novo, e quem estava com a página aberta por fora sai.')}</Hint> : null}
        {access === 'public' ? <p role="alert" className="flex items-start gap-2 rounded-lg bg-warn-soft px-3 py-2"><TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />{t('Um servidor de dev mostra erros por inteiro e pode entregar arquivos do projeto. Abra só pelo tempo necessário.')}</p> : null}
        {error ? <p role="alert" className="text-danger">{error}</p> : null}
      </div>
    </Dialog>
  )
}

/** Uma escolha entre poucas, cada uma com a explicação ao lado. */
export function Choices<T extends string>({ label, name, value, onChange, items }: { label: string; name: string; value: T; onChange(value: T): void; items: { id: T; label: string; hint?: ReactNode }[] }) {
  return (
    <fieldset className="grid gap-2"><legend className="sr-only">{label}</legend>{items.map(item => (
      <label key={item.id} className={cn('flex min-h-11 cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors hover:bg-surface-2 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent', value === item.id && 'border-accent bg-accent-soft hover:bg-accent-soft')}>
        <input type="radio" name={name} className="mt-0.5 size-4 shrink-0 accent-accent" checked={value === item.id} onChange={() => onChange(item.id)} />
        <span className="min-w-0"><span className="block font-medium">{item.label}</span>{item.hint ? <span className="block text-[0.8rem] text-muted">{item.hint}</span> : null}</span>
      </label>
    ))}</fieldset>
  )
}

/** Mudar o comando pede a senha: ele roda na máquina, como o terminal. Sem server, é um servidor a mais do projeto. */
export function SettingsDialog({ pc, project, server, command: found, onClose }: { pc: string; project: string; server?: DevServer; /** O que o OTG achou no projeto. */ command?: string[]; onClose(): void }) {
  const t = useT()
  const act = useDevAct(pc)
  const [name, setName] = useState(server?.name ?? 'web'), [line, setLine] = useState(written(server?.command ?? found))
  const [policy, setPolicy] = useState<DevPolicy>(server?.policy ?? 'manual'), [prefix, setPrefix] = useState(server?.prefix ?? ''), [local, setLocal] = useState(server?.local ?? false)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const command = words(line), before = written(server?.command)
  const save = async () => {
    setBusy(true); setError('')
    try {
      await act({ action: 'configure', ...(server ? { id: server.id } : {}), project, name, ...(line.trim() !== before && command.length ? { command } : {}), policy, prefix: prefix.trim() || null, local })
      toast(tr('Salvo.')); onClose()
    } catch (failure) { if (!(failure instanceof ApiError && failure.body.cancelled)) setError(errorText(failure)) } finally { setBusy(false) }
  }
  const ready = command.length > 0 && /^[a-z0-9][a-z0-9-]{0,23}$/.test(name)
  return (
    <Dialog wide title={server ? t('Ajustes do servidor {{name}}', { name: server.name }) : t('Novo servidor de dev')} onClose={onClose} footer={<><Button onClick={onClose}>{t('Cancelar')}</Button><Button variant="primary" busy={busy} disabled={!ready} onClick={() => void save()}>{t('Salvar')}</Button></>}>
      <form className="grid gap-4" onSubmit={event => { event.preventDefault(); if (ready && !busy) void save() }}>
        <Origin pc={pc} />
        {server ? null : <Field label={t('Nome')} hint={t('Letras minúsculas, números e hífen. O principal se chama web.')}><Input required maxLength={24} autoCapitalize="none" spellCheck={false} value={name} aria-invalid={!/^[a-z0-9][a-z0-9-]{0,23}$/.test(name)} onChange={event => setName(event.target.value.toLowerCase())} /></Field>}
        <Field label={t('Comando')} hint={t('Roda na pasta do projeto, sem shell. O OTG escolhe a porta e a entrega na variável PORT. Se o programa não a lê, escreva {port} no lugar dela.')}><Input required className="font-mono" autoCapitalize="none" spellCheck={false} placeholder={EXAMPLE.command} value={line} onChange={event => setLine(event.target.value)} /></Field>
        <Field label={t('Quando liga')} hint={t(policyName[policy].hint)}><Select value={policy} onChange={event => setPolicy(event.target.value as DevPolicy)}>{Object.entries(policyName).map(([id, item]) => <option key={id} value={id}>{t(item.label)}</option>)}</Select></Field>
        <Field label={t('Caminho no endereço do projeto')} hint={t('Para uma API que a página chama no mesmo endereço, como /api. Vazio, o servidor tem um endereço só dele.')}><Input className="font-mono" autoCapitalize="none" spellCheck={false} placeholder={EXAMPLE.path} value={prefix} onChange={event => setPrefix(event.target.value)} /></Field>
        <Toggle label={t('Apresentar como localhost')} hint={t('Para programas que recusam um endereço que não conhecem.')} checked={local} onChange={setLocal} />
        {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      </form>
    </Dialog>
  )
}
