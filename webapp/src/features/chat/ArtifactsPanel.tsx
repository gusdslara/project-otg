import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileCode2, FileText, FolderOutput, LoaderCircle } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Gallery } from '@/components/Thumb'
import { Empty, Skeletons, Tabs } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { errorText, request } from '@/lib/api'
import { fileSize } from '@/lib/format'
import { msg, tr, useT } from '@/lib/i18n'
import { uploadImage, type RemoteImage } from '@/lib/images'
import { when } from '@/lib/time'
import type { Device } from '@/lib/types'
import { cn } from '@/lib/utils'
import { downloadAttachment } from '@/features/uploads/uploads'

/** Algo que a conversa fez: uma imagem que uma ferramenta produziu (guardada como anexo) ou um arquivo que ela escreveu na pasta. */
export interface Artifact { source: 'upload' | 'file'; id?: string; path?: string; name: string; mime: string; size: number; at?: number }
export type ArtifactKind = 'image' | 'document' | 'code'
type Filter = 'all' | ArtifactKind

// As mesmas imagens que lib/images sabe mostrar; SVG e HTML nunca abrem como página, só como texto ou para salvar.
const PICTURE = /^image\/(png|jpeg|webp|gif|avif|bmp)$/
const DOCUMENT = /^(application\/(pdf|zip|vnd\.)|text\/(markdown|plain|csv)$|audio\/|video\/|image\/svg)/
const TEXT = /^(text\/|application\/(json|xml)$|image\/svg)/
/** Uma imagem grande demais vira item da lista: a miniatura de um arquivo da pasta é o arquivo inteiro. */
const THUMB_LIMIT = 6 * 1024 * 1024

export const kindOf = (item: Pick<Artifact, 'mime' | 'name'>): ArtifactKind => PICTURE.test(item.mime) ? 'image' : DOCUMENT.test(item.mime) ? 'document' : 'code'
/** O que a tela mostra como texto: o que diz ser texto e o código, que a máquina não sabe nomear pelo tipo. */
const readable = (item: Artifact) => item.source === 'file' && (TEXT.test(item.mime) || (kindOf(item) === 'code' && item.size <= 1024 * 1024))
const keyOf = (item: Artifact) => item.source + ':' + (item.id ?? item.path)

/** Baixa um arquivo da pasta da conversa, parte por parte, e devolve um endereço blob:. Só tipos passivos mantêm o tipo real. */
export async function fetchFile(device: Device, session: string, path: string, signal?: AbortSignal): Promise<string> {
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let parts = 1, mime = 'application/octet-stream'
  for (let part = 0; part < parts; part++) {
    const result = await request<{ data: string; parts: number; mime?: string }>(device, 'files', { target: { session }, action: 'fetch', path, part }, { signal, timeout: 60_000 })
    parts = result.parts; mime = result.mime ?? mime
    chunks.push(Uint8Array.from(atob(result.data), c => c.charCodeAt(0)))
  }
  const passive = /^(image\/(?!svg)|audio\/|video\/|application\/pdf$)/.test(mime)
  return URL.createObjectURL(new Blob(chunks, { type: passive ? mime : 'application/octet-stream' }))
}
const blobOf = (device: Device, session: string, item: Artifact, signal?: AbortSignal) => item.source === 'upload' ? downloadAttachment(device, { id: item.id!, mime: item.mime }, signal) : fetchFile(device, session, item.path!, signal)

/** A imagem de um arquivo da pasta, para a mesma galeria dos anexos. */
const fileImage = (device: Device, session: string, item: Artifact): RemoteImage => {
  const full = (signal?: AbortSignal) => fetchFile(device, session, item.path!, signal)
  return { key: 'file:' + device.id + ':' + session + ':' + item.path, name: item.name, mime: item.mime, caption: item.path, full, thumb: full }
}

function save(url: string, name: string) {
  const link = document.createElement('a')
  link.href = url; link.download = name; link.rel = 'noopener'
  document.body.append(link); link.click(); link.remove()
}

/** Um arquivo aberto: o texto na tela, ou o caminho para abrir em outra aba (PDF, som, vídeo) e para salvar. As setas passam ao vizinho. */
function Preview({ device, session, items, index, onIndex, onClose }: { device: Device; session: string; items: Artifact[]; index: number; onIndex(index: number): void; onClose(): void }) {
  const t = useT(), item = items[index]!, text = readable(item)
  const read = useQuery({
    queryKey: ['artifact', 'text', device.id, session, item.path], enabled: text, retry: false, staleTime: 30_000,
    queryFn: ({ signal }) => request<{ text: string; binary: boolean; truncated: boolean }>(device, 'files', { target: { session }, action: 'read', path: item.path }, { signal }),
  })
  const blob = useQuery({ queryKey: ['artifact', 'blob', device.id, session, keyOf(item)], enabled: false, retry: false, staleTime: Infinity, gcTime: 600_000, queryFn: ({ signal }) => blobOf(device, session, item, signal) })
  const get = async () => blob.data ?? (await blob.refetch({ throwOnError: true })).data!
  const [busy, setBusy] = useState(''), [failed, setFailed] = useState('')
  const run = (id: string, work: (url: string) => void) => { setBusy(id); setFailed(''); void get().then(work, error => setFailed(errorText(error))).finally(() => setBusy('')) }
  const opens = /^(application\/pdf$|audio\/|video\/)/.test(item.mime)
  return (
    <Dialog wide title={item.name} description={[item.path && item.path !== item.name ? item.path : '', fileSize(item.size), item.at ? when(item.at) : ''].filter(Boolean).join(' · ')} onClose={onClose}
      footer={<div className="flex w-full flex-wrap items-center gap-2">
        <IconButton icon={ChevronLeft} label={t('Arquivo anterior')} disabled={items.length < 2} onClick={() => onIndex((index - 1 + items.length) % items.length)} />
        <span className="font-mono text-xs tabular-nums text-muted">{index + 1}/{items.length}</span>
        <IconButton icon={ChevronRight} label={t('Próximo arquivo')} disabled={items.length < 2} onClick={() => onIndex((index + 1) % items.length)} />
        <span className="flex-1" />
        {opens ? <Button icon={ExternalLink} busy={busy === 'open'} disabled={Boolean(busy)} onClick={() => run('open', url => { window.open(url, '_blank', 'noopener') })}>{t('Abrir em outra aba')}</Button> : null}
        <Button variant="primary" icon={Download} busy={busy === 'save'} disabled={Boolean(busy)} onClick={() => run('save', url => save(url, item.name))}>{t('Baixar')}</Button>
      </div>}>
      {failed ? <p role="alert" className="text-sm text-danger">{failed}</p> : null}
      {!text ? <p className="text-sm text-muted">{opens ? t('Este tipo de arquivo abre em outra aba, ou pode ser baixado.') : t('Este tipo de arquivo não tem prévia aqui. Baixe para abrir.')}</p>
        : read.isPending ? <Skeletons count={2} />
        : read.error ? <p role="alert" className="text-sm text-danger">{errorText(read.error)}</p>
        : read.data.binary ? <p className="text-sm text-muted">{t('Este tipo de arquivo não tem prévia aqui. Baixe para abrir.')}</p>
        : <><pre tabIndex={0} className="max-h-[60vh] overflow-auto rounded-xl border bg-side p-3 font-mono text-[0.8rem] leading-relaxed">{read.data.text}</pre>{read.data.truncated ? <p className="mt-2 text-xs text-muted">{t('O arquivo é grande: só o começo aparece aqui. Baixe para ver inteiro.')}</p> : null}</>}
    </Dialog>
  )
}

const filters: { id: Filter; label: string }[] = [{ id: 'all', label: msg('Tudo') }, { id: 'image', label: msg('Imagens') }, { id: 'document', label: msg('Documentos') }, { id: 'code', label: msg('Código') }]

/**
 * Tudo o que a conversa gerou, reunido: as imagens (provas e capturas) em galeria, e os documentos e arquivos em lista,
 * cada um a um toque de ver ou baixar. A lista vem da máquina, que só mostra o que o painel de Arquivos abriria.
 */
export default function ArtifactsPanel({ pc, device, session, running }: { pc: string; device: Device; session: string; running: boolean }) {
  const t = useT(), [filter, setFilter] = useState<Filter>('all'), [open, setOpen] = useState<string | null>(null)
  const { data, error, isPending, refetch } = useQuery({
    queryKey: ['artifacts', pc, session], retry: false, staleTime: 2000, refetchInterval: running ? 5000 : false,
    queryFn: ({ signal }) => request<{ known?: boolean; items?: Artifact[]; truncated?: boolean }>(device, 'sessions/' + encodeURIComponent(session) + '?artifacts=1', undefined, { signal }),
  })
  const all = useMemo(() => data?.known ? data.items ?? [] : [], [data])
  const counts = useMemo(() => { const found: Record<Filter, number> = { all: all.length, image: 0, document: 0, code: 0 }; for (const item of all) found[kindOf(item)]++; return found }, [all])
  const shown = filter === 'all' ? all : all.filter(item => kindOf(item) === filter)
  // Na galeria entram as imagens que têm miniatura: os anexos (a máquina reduz) e os arquivos pequenos. O resto fica na lista.
  const inGallery = (item: Artifact) => kindOf(item) === 'image' && (item.source === 'upload' || item.size <= THUMB_LIMIT)
  const pictures = useMemo(() => shown.filter(inGallery).map(item => item.source === 'upload' ? uploadImage(device, { id: item.id!, name: item.name, mime: item.mime }) : fileImage(device, session, item)), [shown, device, session])
  const listed = shown.filter(item => !inGallery(item)), at = open === null ? -1 : listed.findIndex(item => keyOf(item) === open)
  if (isPending) return <div className="p-4"><Skeletons /></div>
  if (error) return <Empty icon={FolderOutput} title={t('Não foi possível listar o que foi gerado')} action={<Button onClick={() => void refetch()}>{t('Tentar de novo')}</Button>}>{errorText(error)}</Empty>
  // Uma máquina que ainda não atualizou responde com a conversa, sem a lista.
  if (!data?.known) return <Empty icon={FolderOutput} title={t('Esta máquina ainda não lista o que foi gerado')}>{t('Atualize o OTG dela para ver aqui os arquivos e as imagens de cada conversa.')}</Empty>
  if (!all.length) return <Empty icon={FolderOutput} title={t('Nada gerado ainda')}>{t('As imagens, os documentos e os arquivos que a IA criar nesta conversa aparecem aqui, para ver e baixar.')}</Empty>
  return (
    <div className="grid min-w-0 gap-4 p-4">
      <Tabs<Filter> label={t('Tipo de arquivo')} value={filter} onChange={setFilter} items={filters.filter(item => item.id === 'all' || counts[item.id]).map(item => ({ id: item.id, name: tr(item.label), label: <>{tr(item.label)}<span className="font-mono text-xs text-muted">{counts[item.id]}</span></> }))} />
      {pictures.length ? <section aria-label={t('Imagens')} className="grid min-w-0 gap-2"><h3 className="text-sm">{t('Imagens')}</h3><Gallery images={pictures} label={t('Imagens geradas')} /></section> : null}
      {listed.length ? <section aria-label={t('Arquivos gerados')} className="grid min-w-0 gap-2">
        <h3 className="text-sm">{t('Arquivos')}</h3>
        <ul className="grid min-w-0 gap-1.5">{listed.map(item => {
          const Icon = kindOf(item) === 'code' ? FileCode2 : FileText
          return <li key={keyOf(item)} className="min-w-0"><button type="button" onClick={() => setOpen(keyOf(item))} className="flex min-h-12 w-full min-w-0 items-center gap-2.5 rounded-xl border bg-surface px-3 py-1.5 text-left transition-colors hover:border-line-strong hover:bg-surface-2">
            <Icon className="size-5 shrink-0 text-muted" aria-hidden />
            <span className="grid min-w-0 flex-1"><span className="truncate text-sm font-medium">{item.name}</span><span className="truncate text-xs text-muted">{[item.path && item.path !== item.name ? item.path : '', fileSize(item.size), item.at ? when(item.at) : ''].filter(Boolean).join(' · ')}</span></span>
            <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
          </button></li>
        })}</ul>
      </section> : null}
      {data.truncated ? <p className="text-xs text-muted">{t('A conversa gerou mais do que cabe aqui: aparecem os 500 mais recentes.')}</p> : null}
      {running ? <p className={cn('flex items-center gap-1.5 text-xs text-muted')}><LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />{t('A IA ainda trabalha: a lista se atualiza sozinha.')}</p> : null}
      {at >= 0 ? <Preview key={open} device={device} session={session} items={listed} index={at} onIndex={next => setOpen(keyOf(listed[next]!))} onClose={() => setOpen(null)} /> : null}
    </div>
  )
}
