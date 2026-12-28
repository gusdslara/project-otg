import { useQuery } from '@tanstack/react-query'
import { Download, FileText, LoaderCircle, Music, Play } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Gallery } from '@/components/Thumb'
import { downloadAttachment } from '@/features/uploads/uploads'
import { useT } from '@/lib/i18n'
import { uploadImage } from '@/lib/images'
import type { Attachment, Device } from '@/lib/types'
import { fileSize } from '@/lib/format'
import { cn } from '@/lib/utils'

// As mesmas imagens que lib/images sabe mostrar; SVG e outros formatos ficam como arquivo para baixar.
const PICTURE = /^image\/(png|jpeg|webp|gif|avif|bmp)$/

/** Anexos de uma mensagem ou de uma ferramenta: as imagens viram miniaturas que abrem no visualizador; o resto, um item para tocar. */
export function Attachments({ items, device, label, end, className }: { items: Attachment[]; device: Device; label?: string; end?: boolean; className?: string }) {
  const t = useT()
  const pictures = useMemo(() => items.filter(item => PICTURE.test(item.mime)).map(item => uploadImage(device, item)), [items, device])
  const rest = items.filter(item => !PICTURE.test(item.mime))
  if (!items.length) return null
  return (
    <div className={cn('grid min-w-0 gap-2', end && 'justify-items-end', className)}>
      <Gallery images={pictures} label={label ?? t('Imagens')} className={end ? 'justify-end' : undefined} />
      {rest.length ? <div className={cn('flex flex-wrap gap-2', end && 'justify-end')}>{rest.map(item => <AttachmentView key={item.id} item={item} device={device} />)}</div> : null}
    </div>
  )
}

/** Vídeo, áudio e arquivos só são baixados quando a pessoa pede, para não gastar dados à toa. */
export function AttachmentView({ item, device }: { item: Attachment; device?: Device }) {
  const t = useT()
  const [wanted, setWanted] = useState(false)
  const { data: url, isFetching, error } = useQuery({
    queryKey: ['attachment', device?.id, item.id], enabled: wanted && Boolean(device), staleTime: Infinity, gcTime: Infinity, retry: 1,
    queryFn: ({ signal }) => downloadAttachment(device!, item, signal),
  })
  if (url && item.kind === 'video') return <video src={url} controls className="max-h-80 max-w-full rounded-xl border" aria-label={item.name} />
  if (url && item.kind === 'audio') return <audio src={url} controls className="w-full min-w-60 max-w-sm" aria-label={item.name} />
  const Icon = isFetching ? LoaderCircle : item.kind === 'audio' ? Music : item.kind === 'video' ? Play : item.kind === 'image' ? Download : FileText
  const body = <><Icon className={cn('size-5 shrink-0 text-muted', isFetching && 'animate-spin')} aria-hidden /><span className="min-w-0 text-left text-sm"><span className="block truncate font-medium">{item.name}</span><span className="text-xs text-muted">{error ? t('Falhou. Toque para tentar de novo') : url ? t('Salvar · {{size}}', { size: fileSize(item.size) }) : fileSize(item.size)}</span></span></>
  const className = 'flex min-h-12 max-w-64 items-center gap-2.5 rounded-xl border bg-bg px-3 py-1.5 hover:border-line-strong'
  return url ? <a className={className} href={url} download={item.name}>{body}</a> : <button type="button" className={className} onClick={() => setWanted(true)} disabled={isFetching}>{body}</button>
}
