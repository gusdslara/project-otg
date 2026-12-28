import { CircleHelp, ExternalLink, FileUp, TriangleAlert } from 'lucide-react'
import { useRef, useState } from 'react'
import { Field, Hint, Input, Textarea } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { CodeBlock } from '@/features/chat/CodeBlock'
import { ApiError, errorText } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { dayKey, useNow } from '@/lib/time'
import { cn } from '@/lib/utils'
import type { CloudAccount, CloudProvider } from '../../../../shared/cloud'
import { useCloudSend } from './data'
import { guides, offered, type GuideField } from './providers'

export const FORM = 'conta-de-nuvem'
/** O fim do dia escolhido, na hora daqui: a chave vale até ele acabar. */
const endOf = (day: string) => day ? new Date(day + 'T23:59:59').getTime() : null

/** Uma conta nova, ou a chave nova de uma que já existe: o passo a passo do provedor, a política pronta e os campos. A chave é testada antes de guardada. */
export function AccountForm({ account, onBusy, onDone }: { account?: CloudAccount; onBusy(busy: boolean): void; onDone(account: CloudAccount): void }) {
  const t = useT(), send = useCloudSend(), now = useNow(3600)
  const [provider, setProvider] = useState<CloudProvider>(account?.provider ?? 'hostinger')
  const [name, setName] = useState(account?.name ?? ''), [secret, setSecret] = useState<Record<string, string>>({}), [day, setDay] = useState(account?.expiresAt && account.expiresAt > now ? dayKey(account.expiresAt) : '')
  const guide = guides[provider]!, [refused, setRefused] = useState('')
  const save = async () => {
    onBusy(true); setRefused('')
    const filled = Object.fromEntries(Object.entries({ ...Object.fromEntries(guide.fields.flatMap(({ id, choices }) => choices ? [[id, choices[0]!.value]] : [])), ...secret }).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value)), expiresAt = endOf(day)
    try {
      const done = account ? await send<{ account: CloudAccount }>('cloud/accounts/' + encodeURIComponent(account.id), { name: name.trim(), secret: filled, expiresAt }, 'PATCH') : await send<{ account: CloudAccount }>('cloud/accounts', { provider, name: name.trim(), secret: filled, expiresAt })
      setSecret({}); onDone(done.account)
    } catch (error) { if (!(error instanceof ApiError && error.body.cancelled)) setRefused(errorText(error)) } finally { onBusy(false) }
  }
  return (
    <form id={FORM} className="grid gap-5" onSubmit={event => { event.preventDefault(); void save() }}>
      {account ? null : <div role="radiogroup" aria-label={t('Provedor')} className="grid gap-2 @min-[24rem]:grid-cols-2">{offered.map(id => <label key={id} className={cn('flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm font-medium has-focus-visible:ring-2 has-focus-visible:ring-accent', provider === id && 'border-accent bg-accent-soft')}>
        <input type="radio" name="provedor" value={id} checked={provider === id} onChange={() => { setProvider(id); setSecret({}) }} className="size-4 shrink-0 accent-accent" />{guides[id]!.name}</label>)}</div>}
      <section aria-label={t('Como criar a chave')} className="grid gap-2 text-sm"><h3>{t('Como criar a chave')}</h3>
        <ol className="grid list-decimal gap-1 pl-5">{guide.steps.map(step => <li key={step}>{t(step)}</li>)}</ol>
        <a href={guide.site.href} target="_blank" rel="noreferrer" className="hit inline-flex w-fit items-center gap-1.5 font-medium text-accent hover:underline">{t(guide.site.label)}<ExternalLink className="size-3.5" aria-hidden /></a>
        {guide.policies.map(policy => <div key={policy.id} className="grid gap-1.5"><h4 className="text-sm font-medium">{t(policy.title)}</h4>{policy.optional ? <p>{t(policy.optional)}</p> : null}<CodeBlock language={policy.language} code={policy.code} /></div>)}
        {guide.stuck ? <div role="note" className="flex items-start gap-2.5 rounded-lg bg-side px-3 py-2"><CircleHelp className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden /><div className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]"><p className="font-medium">{t(guide.stuck.title)}</p><p>{t(guide.stuck.text)}</p></div></div> : null}
        {guide.warning ? <p role="note" className="flex items-start gap-2.5 rounded-lg bg-warn-soft px-3 py-2"><TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden /><span className="min-w-0">{t(guide.warning)}</span></p> : null}
        <Hint>{t('O OTG só lê, liga, para, reinicia e faz cópia. Ele nunca cria, apaga, recria, redimensiona nem compra máquina.')}</Hint>
      </section>
      <div className="grid gap-3">
        <Field label={t('Nome da conta')} hint={t('Só para você reconhecer. Em branco, fica o nome do provedor.')}><Input value={name} maxLength={60} autoComplete="off" placeholder={guide.name} onChange={event => setName(event.target.value)} /></Field>
        {guide.fields.map(field => <SecretField key={provider + field.id} field={field} value={secret[field.id] ?? ''} onChange={value => setSecret(all => ({ ...all, [field.id]: value }))} />)}
        <Field label={t('Vale até')} hint={t(guide.expiry)}><Input type="date" required={guide.expires} min={dayKey(now)} value={day} onChange={event => setDay(event.target.value)} /></Field>
        {refused ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm">{refused}</p> : null}
        <Hint className="text-xs">{t('A chave é testada, guardada cifrada no painel e não aparece mais em tela nenhuma.')}</Hint>
      </div>
    </form>
  )
}

function SecretField({ field, value, onChange }: { field: GuideField; value: string; onChange(value: string): void }) {
  const t = useT(), picker = useRef<HTMLInputElement>(null), { choices } = field
  if (choices) return (
    <fieldset className="grid gap-2"><legend className="mb-1.5 text-sm font-medium">{t(field.label)}</legend>{choices.map((choice, index) => <label key={choice.value} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border px-3 py-2 text-sm has-checked:border-accent has-checked:bg-accent-soft has-focus-visible:ring-2 has-focus-visible:ring-accent">
      <input type="radio" name={field.id} value={choice.value} checked={value ? value === choice.value : index === 0} onChange={() => onChange(choice.value)} className="mt-0.5 size-4 shrink-0 accent-accent" /><span className="grid min-w-0 gap-0.5"><span className="font-medium">{t(choice.label)}</span><span className="text-[0.82rem] text-muted">{t(choice.hint)}</span></span></label>)}</fieldset>
  )
  if (field.file) return (
    <div className="grid gap-2">
      {/* O texto é uma chave: fica coberto como uma senha, também enquanto é colado. */}
      <Field label={t(field.label)} hint={field.hint ? t(field.hint) : undefined}><Textarea required rows={3} value={value} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={20_000} placeholder={t('Cole aqui o conteúdo do arquivo')} className="font-mono text-xs [&:not(:placeholder-shown)]:[-webkit-text-security:disc]" onChange={event => onChange(event.target.value)} /></Field>
      <input ref={picker} type="file" accept="application/json,.json" hidden aria-label={t('Escolher o arquivo')} onChange={event => { const [chosen] = event.target.files ?? []; event.target.value = ''; if (chosen && chosen.size <= 20_000) void chosen.text().then(onChange) }} />
      <Button className="w-fit" icon={FileUp} onClick={() => picker.current?.click()}>{t('Escolher o arquivo')}</Button>
    </div>
  )
  return <Field label={t(field.label)} hint={field.hint ? t(field.hint) : undefined}><Input required={!field.optional} type={field.secret ? 'password' : 'text'} value={value} autoComplete={field.secret ? 'new-password' : 'off'} autoCapitalize="none" spellCheck={false} maxLength={600} placeholder={field.example} onChange={event => onChange(event.target.value)} /></Field>
}
