import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDownToLine, ArrowUpFromLine, ChevronRight, CircleAlert, GitBranch, GitCommitHorizontal, Minus, Plus, RotateCw, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { Empty, Hint, Mono, Skeletons, Tabs, Textarea } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { opsLock } from '@/features/machines/UnitRow'
import { attempt, confirmDialog, toast } from '@/features/shell/feedback'
import { Reach } from '@/features/tools/Reach'
import { errorText, request } from '@/lib/api'
import { msg, tr, useT } from '@/lib/i18n'
import { drafts } from '@/lib/store'
import { ago } from '@/lib/time'
import type { Device, FileDiff, GitFile, GitStatus } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useMachine } from '@/live/machines'
import { Counts } from './Counts'
import { Patch } from './DiffView'

type Target = { session: string } | { project: string }
interface Commit { sha: string; subject?: string; message?: string; author?: string; at?: number }
const letter: Record<string, string> = { M: msg('modificado'), A: msg('novo'), D: msg('apagado'), R: msg('renomeado'), '?': msg('novo'), U: msg('conflito') }
const has = (value: string) => Boolean(value.trim()) && value !== '.'

export default function GitPanel({ device, target, busy }: { device: Device; target: Target; busy: boolean }) {
  const t = useT()
  const queries = useQueryClient()
  const machine = useMachine(device.id), lock = opsLock(machine)
  const [view, setView] = useState<'files' | 'log'>('files')
  // A mensagem escrita continua aqui depois de fechar o painel ou trocar de aba.
  const draftKey = 'otg-commit/' + device.id + '/' + JSON.stringify(target)
  const [message, show] = useState(() => drafts.get(draftKey))
  const setMessage = (value: string) => { show(value); drafts.set(draftKey, value) }
  const [running, setRunning] = useState('')
  const git = <T,>(action: string, args: object = {}, signal?: AbortSignal) => request<T>(device, 'git', { target, action, ...args }, { signal })
  const base = ['git', device.id, target]
  const status = useQuery({ queryKey: [...base, 'status'], queryFn: ({ signal }) => git<GitStatus>('status', {}, signal), retry: false, refetchInterval: busy ? 5000 : 20_000 })
  const log = useQuery({ queryKey: [...base, 'log'], enabled: view === 'log', retry: false, queryFn: ({ signal }) => git<{ items?: Commit[]; commits?: Commit[] }>('log', {}, signal) })
  const act = (action: string, args: object = {}, done?: string) => attempt(async () => {
    setRunning(action)
    try { await git(action, args); if (done) toast(done); await queries.invalidateQueries({ queryKey: base }); return true } finally { setRunning('') }
  })
  if (status.isPending) return <div className="p-4"><Skeletons /></div>
  if (!status.data) return <Empty icon={CircleAlert} title={t('Não foi possível ler o git')} action={<Button onClick={() => void status.refetch()}>{t('Tentar de novo')}</Button>}>{errorText(status.error)}</Empty>
  const { files, branch, upstream, ahead, behind } = status.data
  const staged = files.filter(f => has(f.index) && f.index !== '?')
  const pending = files.filter(f => has(f.worktree) || f.index === '?')
  const commits = log.data?.items ?? log.data?.commits ?? []
  return (
    <div className="grid content-start gap-4 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <GitBranch className="size-4 text-muted" aria-hidden /><Mono className="min-w-0 truncate text-ink">{branch}</Mono>
        <span className="ml-auto flex gap-1.5">
          <Button size="sm" icon={ArrowDownToLine} busy={running === 'pull'} disabled={Boolean(lock)} title={lock} onClick={() => void act('pull', {}, tr('Atualizado.'))}>{'Pull'}{behind ? ' ' + behind : ''}</Button>
          <Button size="sm" icon={ArrowUpFromLine} busy={running === 'push'} variant={ahead ? 'tonal' : 'outline'} disabled={Boolean(lock) || (!ahead && Boolean(upstream))} title={lock} onClick={() => void attempt(async () => { if (await confirmDialog(tr('Enviar para o repositório?'), tr('{{count}} commits vão de {{branch}} para {{upstream}}.', { count: ahead, branch, upstream: upstream || 'origin' }), tr('Fazer push'))) await act('push', { confirm: true }, tr('Push feito.')) })}>{'Push'}{ahead ? ' ' + ahead : ''}</Button>
          <IconButton icon={RotateCw} label={t('Atualizar')} onClick={() => void queries.invalidateQueries({ queryKey: base })} />
        </span>
      </div>
      {lock ? <Reach machine={machine} needs="files.write" /> : null}
      <Tabs<'files' | 'log'> label={t('Git')} value={view} onChange={setView} items={[{ id: 'files', label: t('Arquivos') + ' ' + files.length }, { id: 'log', label: t('Commits') }]} />
      {view === 'log' ? (log.isPending ? <Skeletons /> : log.error ? <Hint>{errorText(log.error)}</Hint> : <ul className="divide-y">{commits.map(c => <li key={c.sha} className="flex items-start gap-2.5 py-2"><GitCommitHorizontal className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden /><span className="min-w-0 flex-1 text-sm"><span className="block">{c.subject ?? c.message}</span><Mono className="text-xs">{c.sha.slice(0, 7)}{c.author ? ' · ' + c.author : ''}{c.at ? ' · ' + ago(c.at) : ''}</Mono></span></li>)}</ul>)
        : files.length ? <>
          {staged.length ? <FileGroup title={t('Preparados')} files={staged} staged lock={lock} git={git} base={base} act={act} /> : null}
          {pending.length ? <FileGroup title={t('Mudanças')} files={pending} lock={lock} git={git} base={base} act={act} /> : null}
          <form className="grid gap-2" onSubmit={event => { event.preventDefault(); void act('commit', { message: message.trim() }, tr('Commit criado.')).then(ok => { if (ok) setMessage('') }) }}>
            <Textarea rows={2} aria-label={t('Mensagem do commit')} placeholder={t('Mensagem do commit')} value={message} onChange={event => setMessage(event.target.value)} />
            <Button type="submit" variant="primary" busy={running === 'commit'} disabled={Boolean(lock) || !message.trim() || !staged.length} title={lock}>{staged.length ? t('Criar commit com {{count}} arquivos', { count: staged.length }) : t('Prepare arquivos para o commit')}</Button>
          </form>
        </> : <Empty icon={GitBranch} title={t('Nada mudou')}>{t('A pasta está igual ao último commit.')}</Empty>}
    </div>
  )
}

type Git = <T>(action: string, args?: object, signal?: AbortSignal) => Promise<T>
function FileGroup({ title, files, staged = false, lock, git, base, act }: { title: string; files: GitFile[]; staged?: boolean; /** Por que a máquina não aceita mudar nada daqui. */ lock?: string; git: Git; base: unknown[]; act(action: string, args?: object, done?: string): Promise<unknown> }) {
  const t = useT()
  return (
    <section aria-label={title} className="min-w-0">
      <div className="flex min-h-9 items-center justify-between"><h2 className="text-sm">{title} <Mono>{files.length}</Mono></h2><Button variant="link" size="sm" disabled={Boolean(lock)} title={lock} onClick={() => void attempt(async () => { await act(staged ? 'unstage' : 'stage') })}>{staged ? t('Tirar todos') : t('Preparar todos')}</Button></div>
      <div className="divide-y border-y">{files.map(file => <FileRow key={file.path} file={file} staged={staged} lock={lock} git={git} base={base} act={act} />)}</div>
    </section>
  )
}
function FileRow({ file, staged, lock, git, base, act }: { file: GitFile; staged: boolean; lock?: string; git: Git; base: unknown[]; act(action: string, args?: object, done?: string): Promise<unknown> }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const diff = useQuery({ queryKey: [...base, 'diff', file.path, staged], enabled: open, retry: false, queryFn: ({ signal }) => git<{ files: FileDiff[] }>('diff', { path: file.path, staged }, signal) })
  const code = staged ? file.index : file.index === '?' ? '?' : file.worktree
  const cut = file.path.lastIndexOf('/')
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-0.5">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-10 min-w-0 flex-1 items-center gap-2 text-left text-sm pointer-coarse:min-h-11" title={file.path}>
          <ChevronRight className={cn('size-3.5 shrink-0 text-muted transition-transform', open && 'rotate-90')} aria-hidden />
          <span className={cn('w-3 shrink-0 font-mono text-xs', code === 'D' ? 'text-danger' : code === 'M' ? 'text-warn' : 'text-accent')} title={letter[code] ? t(letter[code]) : code}>{code === '?' ? 'A' : code}</span>
          <span className="min-w-0 flex-1 truncate">{file.path.slice(cut + 1)}<span className="ml-1.5 text-xs text-muted">{cut > 0 ? file.path.slice(0, cut) : ''}</span></span>
          {file.added !== undefined ? <Counts added={file.added} removed={file.removed} /> : null}
        </button>
        {staged || code === '?' ? null : <IconButton icon={Undo2} label={t('Descartar mudanças de {{file}}', { file: file.path })} disabled={Boolean(lock)} onClick={() => void attempt(async () => { if (await confirmDialog(tr('Descartar mudanças?'), tr('{{file}} volta ao último commit. Não dá para desfazer.', { file: file.path }), tr('Descartar'), true)) await act('discard', { path: file.path, confirm: true }, tr('Mudanças descartadas.')) })} />}
        <IconButton icon={staged ? Minus : Plus} label={staged ? t('Tirar do commit {{file}}', { file: file.path }) : t('Preparar {{file}}', { file: file.path })} disabled={Boolean(lock)} onClick={() => void act(staged ? 'unstage' : 'stage', { path: file.path })} />
      </div>
      {open ? <div className="mb-2 overflow-hidden rounded-lg border">{diff.isPending ? <div className="skeleton h-20" /> : diff.data ? diff.data.files.map(f => <Patch key={f.path} patch={f.patch} />) : <p className="p-3 text-sm text-danger">{errorText(diff.error)}</p>}</div> : null}
    </div>
  )
}
