import { Download, FileText, Music, Play } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Gallery } from '@/components/Thumb'
import { fetchAttachment } from '@/features/uploads/uploads'
import { useT } from '@/lib/i18n'
import { PICTURE, uploadImage } from '@/lib/images'
import type { Attachment, Device } from '@/lib/types'
import { fileSize } from '@/lib/format'
import { cn } from '@/lib/utils'
import { FileDialog } from './FileDialog'

/** Anexos de uma mensagem ou de uma ferramenta: as imagens viram miniaturas que abrem no visualizador; o resto, um item que também abre aqui. */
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

/** Vídeo, áudio e arquivos só são baixados quando a pessoa abre, para não gastar dados à toa. */
function AttachmentView({ item, device }: { item: Attachment; device: Device }) {
  const t = useT(), [open, setOpen] = useState(false)
  const Icon = item.kind === 'audio' ? Music : item.kind === 'video' ? Play : item.kind === 'image' ? Download : FileText
  return (
    <>
      <button type="button" aria-label={t('Ver {{name}}', { name: item.name })} onClick={() => setOpen(true)} className="flex min-h-12 max-w-64 items-center gap-2.5 rounded-xl border bg-bg px-3 py-1.5 hover:border-line-strong">
        <Icon className="size-5 shrink-0 text-muted" aria-hidden /><span className="min-w-0 text-left text-sm"><span className="block truncate font-medium">{item.name}</span><span className="text-xs text-muted">{fileSize(item.size)}</span></span></button>
      {open ? <FileDialog file={{ key: device.id + ':' + item.id, name: item.name, size: item.size, mime: item.mime, kind: item.kind, read: signal => fetchAttachment(device, item, signal) }} onClose={() => setOpen(false)} /> : null}
    </>
  )
}
