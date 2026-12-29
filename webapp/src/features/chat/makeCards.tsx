import { useQuery } from '@tanstack/react-query'
import { CircleAlert, SquareKanban } from 'lucide-react'
import { createContext, useState } from 'react'
import type { CardDraft, Finding } from '../../../../shared/slash'
import { Input, Skeletons, Textarea } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { queryClient } from '@/features/auth/access'
import { openDialog, toast } from '@/features/shell/feedback'
import { errorText, request } from '@/lib/api'
import { heard } from '@/lib/heard'
import { tr, useT } from '@/lib/i18n'
import type { CardRef, Device } from '@/lib/types'
import { keys } from '@/live/live'

/** O que se pode fazer a partir do que a conversa mostra. Falta onde só se lê. */
export interface TalkTools { pc: string; device: Device; session: string; /** Numa conversa geral a pessoa escolhe o projeto. */ projects?: { id: string; name: string }[]; /** Pode criar cards. */ cards: boolean; /** Põe um pedido no campo de mensagem, para revisar antes de enviar. */ write?(text: string): void }
export const Talk = createContext<TalkTools | null>(null)
export type Draft = CardDraft & { finding?: number }

export const placeOf = (item: Finding) => item.file ? item.file + (item.line ? ':' + item.line : '') : ''
/** O card de um achado: o problema, onde está e como acontece. */
export const draftOf = (item: Finding, finding: number): Draft => ({
  finding, title: item.title.slice(0, 200), priority: item.severity === 'important' ? 'high' : item.severity === 'nit' ? 'low' : 'normal',
  spec: [item.detail, placeOf(item) && tr('Onde: `{{place}}`', { place: placeOf(item) }), item.scenario && tr('Como acontece: {{scenario}}', { scenario: item.scenario })].filter(Boolean).join('\n\n'),
})

/** Mostra os cards antes de criar: a pessoa tira o que não quer e acerta o texto. */
export const reviewCards = (talk: TalkTools, message: number, drafts?: Draft[]) => openDialog(null, (_finish, cancel) => <MakeCards talk={talk} message={message} drafts={drafts} onClose={cancel} />)

function MakeCards({ talk, message, drafts, onClose }: { talk: TalkTools; message: number; drafts?: Draft[]; onClose(): void }) {
  const t = useT(), { device, pc, session, projects } = talk
  type Row = Draft & { on: boolean }
  /** Quem separa as tarefas do texto é um modelo pequeno da máquina, e leva alguns segundos. */
  const found = useQuery({ queryKey: ['cards-of', pc, session, message], enabled: !drafts, retry: false, staleTime: Infinity, queryFn: async () => (await request<{ cards: CardDraft[] }>(device, 'session', { session, action: 'suggest-cards', message }, { timeout: 90_000, patience: 90_000 })).cards })
  const [edited, setRows] = useState<Row[]>(), rows = edited ?? (drafts ?? found.data)?.map((draft): Row => ({ ...draft, on: true }))
  const [project, setProject] = useState(projects?.length === 1 ? projects[0]!.id : ''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const problem = error || (found.error ? errorText(found.error) : '')
  const chosen = rows?.filter(row => row.on && row.title.trim()) ?? []
  const change = (at: number, next: Partial<Draft & { on: boolean }>) => setRows(rows?.map((row, index) => index === at ? { ...row, ...next } : row))
  const create = async () => {
    setBusy(true); setError('')
    try {
      const { cards } = await request<{ cards: CardRef[] }>(device, 'session', { session, action: 'make-cards', message, ...(projects ? { project } : {}), cards: chosen.map(({ on: _on, ...draft }) => draft) }, { timeout: 60_000 })
      void queryClient.invalidateQueries({ queryKey: keys.board }); void queryClient.invalidateQueries({ queryKey: keys.session(pc, session) })
      toast(cards.length ? tr('{{count}} cards criados em Ideias.', { count: cards.length }) : tr('Estes cards já existiam.'))
      onClose()
    } catch (failure) { setError(errorText(failure)) } finally { setBusy(false) }
  }
  return (
    <Dialog wide title={t('Criar cards')} description={t('Entram em Ideias. Nada começa a ser executado sem você mandar.')} onClose={onClose} footer={rows?.length ? <>
      <Button variant="ghost" onClick={onClose}>{t('Cancelar')}</Button><Button variant="primary" icon={SquareKanban} busy={busy} disabled={!chosen.length || Boolean(projects && !project)} onClick={() => void create()}>{t('Criar {{count}} cards', { count: chosen.length })}</Button></> : undefined}>
      <div className="grid gap-3">
        {problem ? <p role="alert" className="flex items-start gap-2 text-sm text-danger"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /><span className="flex-1">{heard(problem)}</span>{rows ? null : <Button size="sm" busy={found.isFetching} onClick={() => void found.refetch()}>{t('Tentar de novo')}</Button>}</p> : null}
        {!rows ? problem ? null : <div role="status" className="grid gap-3"><p className="text-sm text-muted">{t('Separando as tarefas desta resposta…')}</p><Skeletons /></div>
          : !rows.length ? <p className="py-6 text-center text-sm text-muted">{t('Não há tarefa em aberto nesta resposta.')}</p> : <>
            {projects ? <label className="grid gap-1 text-sm"><span className="font-medium">{t('Projeto')}</span><select className="field" value={project} onChange={event => setProject(event.target.value)}><option value="">{t('Escolha o projeto')}</option>{projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label> : null}
            <ul className="grid gap-2">{rows.map((row, at) => (
              <li key={at} className="flex items-start gap-1 rounded-xl border bg-surface p-2 pr-3 has-[input[type=checkbox]:not(:checked)]:opacity-60">
                <label className="grid size-9 shrink-0 cursor-pointer place-items-center pointer-coarse:size-11"><input type="checkbox" className="size-4.5 accent-accent" checked={row.on} onChange={event => change(at, { on: event.target.checked })} aria-label={t('Criar “{{title}}”', { title: row.title })} /></label>
                <div className="grid min-w-0 flex-1 gap-1.5">
                  <Input value={row.title} maxLength={200} aria-label={t('Título do card {{number}}', { number: at + 1 })} onChange={event => change(at, { title: event.target.value })} className="font-medium" />
                  <details><summary className="flex min-h-8 cursor-pointer items-center gap-2 text-xs text-muted pointer-coarse:min-h-11"><span className="min-w-0 flex-1 truncate">{row.spec.replace(/\s+/g, ' ') || t('Sem descrição')}</span>{row.priority === 'high' ? <span className="shrink-0 font-medium text-warn">{t('Prioridade alta')}</span> : null}</summary>
                    <Textarea rows={5} value={row.spec} aria-label={t('Descrição do card {{number}}', { number: at + 1 })} onChange={event => change(at, { spec: event.target.value })} className="text-sm" />
                    {row.acceptance?.length ? <ul className="mt-1.5 list-disc pl-5 text-xs text-muted">{row.acceptance.map(item => <li key={item}>{item}</li>)}</ul> : null}</details>
                </div>
              </li>
            ))}</ul></>}
      </div>
    </Dialog>
  )
}
