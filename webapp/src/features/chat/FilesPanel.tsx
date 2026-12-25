import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, CircleAlert, FileText, Folder, FolderOpen, Pencil, Save } from 'lucide-react'
import { useState } from 'react'
import { Empty, Hint, Skeletons } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { confirmDialog, toast } from '@/features/shell/feedback'
import { ApiError, errorText, request } from '@/lib/api'
import type { Device } from '@/lib/types'
import { fileSize } from '@/lib/utils'
import { CodeBlock } from './CodeBlock'

interface Entry { name: string; path?: string; kind?: string; type?: string; dir?: boolean; size?: number }
interface Content { text: string; hash: string; truncated?: boolean; binary?: boolean }

/**
 * O arquivo em edição de cada conversa, enquanto não é salvo: fechar o painel, trocar de aba ou sair da conversa não apaga
 * o que foi escrito. Só na memória da página, porque o arquivo pode ter segredos.
 */
const unsaved = new Map<string, { path: string; text: string; hash: string }>()

export default function FilesPanel({ device, target, root }: { device: Device; target: object; root?: string }) {
  const queries = useQueryClient()
  const editKey = device.id + JSON.stringify(target)
  const [kept] = useState(() => unsaved.get(editKey))
  const [dir, setDir] = useState(() => kept?.path.split('/').slice(0, -1).join('/') ?? '')
  const [open, setOpen] = useState<string | null>(kept?.path ?? null)
  const [edited, show] = useState<{ text: string; hash: string } | null>(kept ?? null)
  const setEdited = (next: { text: string; hash: string } | null) => { show(next); if (next && open !== null) unsaved.set(editKey, { path: open, text: next.text, hash: next.hash }); else unsaved.delete(editKey) }
  const [saving, setSaving] = useState(false)
  const list = useQuery({ queryKey: ['files', device.id, target, dir], retry: false, enabled: open === null, queryFn: ({ signal }) => request<{ items?: Entry[] }>(device, 'files', { target, action: 'list', path: dir || '.' }, { signal }) })
  const contentKey = ['file', device.id, target, open]
  const content = useQuery({ queryKey: contentKey, retry: false, enabled: open !== null, queryFn: ({ signal }) => request<Content>(device, 'files', { target, action: 'read', path: open }, { signal }) })
  const leave = async () => {
    if (edited && edited.text !== content.data?.text && !await confirmDialog('Sair sem salvar?', 'As mudanças em ' + open + ' serão perdidas.', 'Sair sem salvar', true)) return
    setOpen(null); setEdited(null)
  }
  const save = async () => {
    if (!edited || !open) return
    setSaving(true)
    try {
      const result = await request<{ hash?: string }>(device, 'files', { target, action: 'write', path: open, content: edited.text, hash: edited.hash })
      if (result.hash) queries.setQueryData<Content>(contentKey, { text: edited.text, hash: result.hash })
      else await queries.invalidateQueries({ queryKey: contentKey })
      setEdited(null)
      toast('Arquivo salvo.')
    } catch (error) {
      toast(error instanceof ApiError && error.status === 409 ? 'O arquivo mudou no PC depois que você abriu. Copie o seu texto e abra de novo.' : errorText(error), 'error')
    } finally { setSaving(false) }
  }
  if (open !== null) return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-3">
      <div className="flex items-center gap-1"><IconButton icon={ArrowLeft} label="Voltar à pasta" onClick={() => void leave()} /><span className="min-w-0 flex-1 truncate font-mono text-[0.8rem]" title={open}>{open}</span>
        {edited ? <Button size="sm" variant="primary" icon={Save} busy={saving} onClick={() => void save()}>Salvar</Button> : content.data && !content.data.binary && !content.data.truncated ? <Button size="sm" icon={Pencil} onClick={() => setEdited({ text: content.data.text, hash: content.data.hash })}>Editar</Button> : null}</div>
      {content.isPending ? <Skeletons /> : content.error ? <Empty icon={CircleAlert} title="Não foi possível abrir">{content.error.message}</Empty>
        : content.data.binary ? <Empty icon={FileText} title="Arquivo binário">Não dá para mostrar como texto.</Empty>
        : edited ? <textarea className="field min-h-72 flex-1 resize-none font-mono text-[0.8rem] leading-relaxed" aria-label={'Conteúdo de ' + open} spellCheck={false} value={edited.text} onChange={event => setEdited({ ...edited, text: event.target.value })} />
        : <>{content.data.truncated ? <Hint>Mostrando só o começo: o arquivo é grande.</Hint> : null}<CodeBlock code={content.data.text} language={open.split('.').pop() ?? ''} /></>}
    </div>
  )
  const crumbs = dir ? dir.split('/') : []
  const items = [...(list.data?.items ?? [])].map(item => ({ ...item, isDir: item.dir ?? (item.kind ?? item.type) === 'dir' })).sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name))
  return (
    <div className="grid content-start gap-2 p-3">
      <nav aria-label="Pasta" className="flex flex-wrap items-center gap-x-0.5 text-sm">
        <Button variant="link" size="sm" icon={FolderOpen} title={root} onClick={() => setDir('')}>{root?.split('/').pop() || 'Projeto'}</Button>
        {crumbs.map((name, index) => <span key={index} className="flex items-center text-muted">/<Button variant="link" size="sm" onClick={() => setDir(crumbs.slice(0, index + 1).join('/'))}>{name}</Button></span>)}
      </nav>
      {list.isPending ? <Skeletons className="h-9" count={6} /> : list.error ? <Empty icon={CircleAlert} title="Não foi possível listar" action={<Button onClick={() => void list.refetch()}>Tentar de novo</Button>}>{list.error.message}</Empty>
        : items.length ? <ul>{items.map(item => {
          const path = item.path ?? (dir ? dir + '/' : '') + item.name
          return <li key={path}><button type="button" className="flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2 text-left text-sm hover:bg-surface-2 pointer-coarse:min-h-11" onClick={() => item.isDir ? setDir(path) : setOpen(path)}>
            {item.isDir ? <Folder className="size-4 shrink-0 text-accent" aria-hidden /> : <FileText className="size-4 shrink-0 text-muted" aria-hidden />}<span className="min-w-0 flex-1 truncate">{item.name}</span>{!item.isDir && item.size !== undefined ? <span className="font-mono text-xs text-muted">{fileSize(item.size)}</span> : null}</button></li>
        })}</ul> : <Hint>Pasta vazia.</Hint>}
    </div>
  )
}
