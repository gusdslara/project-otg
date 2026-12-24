import { useQuery } from '@tanstack/react-query'
import { Download, FileText, LoaderCircle, Music, Play } from 'lucide-react'
import { useState } from 'react'
import { downloadAttachment } from '@/features/uploads/uploads'
import type { Attachment, Device } from '@/lib/types'
import { cn, fileSize } from '@/lib/utils'
import { Dialog } from '@/components/ui/dialog'

/** Imagens até 8 MB carregam sozinhas; o resto só quando a pessoa pede, para não gastar dados à toa. */
export function AttachmentView({ item, device }: { item: Attachment; device?: Device }) {
  const [wanted, setWanted] = useState(item.kind === 'image' && item.size <= 8 * 1024 * 1024)
  const [zoom, setZoom] = useState(false)
  const { data: url, isFetching, error } = useQuery({
    queryKey: ['attachment', device?.id, item.id], enabled: wanted && Boolean(device), staleTime: Infinity, gcTime: Infinity, retry: 1,
    queryFn: ({ signal }) => downloadAttachment(device!, item, signal),
  })
  if (url && item.kind === 'image') return <>
    <button type="button" className="overflow-hidden rounded-xl border" onClick={() => setZoom(true)} aria-label={'Ampliar ' + item.name}><img src={url} alt={item.name} className="max-h-64 max-w-full object-contain" /></button>
    {zoom ? <Dialog wide title={item.name} onClose={() => setZoom(false)}><img src={url} alt={item.name} className="mx-auto max-h-[75dvh] max-w-full object-contain" /></Dialog> : null}
  </>
  if (url && item.kind === 'video') return <video src={url} controls className="max-h-80 max-w-full rounded-xl border" aria-label={item.name} />
  if (url && item.kind === 'audio') return <audio src={url} controls className="w-full min-w-60 max-w-sm" aria-label={item.name} />
  const Icon = isFetching ? LoaderCircle : item.kind === 'audio' ? Music : item.kind === 'video' ? Play : item.kind === 'image' ? Download : FileText
  const body = <><Icon className={cn('size-5 shrink-0 text-muted', isFetching && 'animate-spin')} aria-hidden /><span className="min-w-0 text-left text-sm"><span className="block truncate font-medium">{item.name}</span><span className="text-xs text-muted">{error ? 'Falhou. Toque para tentar de novo' : url ? 'Salvar · ' + fileSize(item.size) : fileSize(item.size)}</span></span></>
  const className = 'flex min-h-12 max-w-64 items-center gap-2.5 rounded-xl border bg-bg px-3 py-1.5 hover:border-line-strong'
  return url ? <a className={className} href={url} download={item.name}>{body}</a> : <button type="button" className={className} onClick={() => setWanted(true)} disabled={isFetching}>{body}</button>
}
