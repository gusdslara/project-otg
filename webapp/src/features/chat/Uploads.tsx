import { useQuery } from '@tanstack/react-query'
import { FileText, Mic, Pause, Play, RotateCw, X } from 'lucide-react'
import { useState } from 'react'
import { ImageViewer } from '@/components/ImageViewer'
import { IconButton } from '@/components/ui/button'
import { fetchAttachment, type UploadItem, type UploadList } from '@/features/uploads/uploads'
import { fileSize } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { imageKeys, PICTURE, uploadImage, type RemoteImage } from '@/lib/images'
import type { Device } from '@/lib/types'
import { cn } from '@/lib/utils'
import { FileDialog, type OpenFile } from './FileDialog'

/** De onde se lê o anexo: do próprio aparelho, ou da máquina quando ele voltou depois de recarregar a página. */
const onMachine = (item: UploadItem) => !item.file && item.state === 'ready' && item.id
const imageOf = (item: UploadItem, device?: Device): RemoteImage | undefined => {
  if (item.kind !== 'image') return undefined
  if (item.preview) { const read = () => Promise.resolve(item.preview!); return { key: 'draft:' + item.key, name: item.name, mime: item.mime, thumb: read, full: read } }
  return onMachine(item) && device && PICTURE.test(item.mime) ? uploadImage(device, { id: item.id!, name: item.name, mime: item.mime }) : undefined
}
const fileOf = (item: UploadItem, device?: Device): OpenFile | undefined => {
  const { key, name, size, mime, kind, file } = item
  if (file) return { key, name, size, mime, kind, read: () => Promise.resolve(file) }
  return onMachine(item) && device ? { key, name, size, mime, kind, read: signal => fetchAttachment(device, { id: item.id!, mime }, signal) } : undefined
}

/** Os arquivos anexados à mensagem que ainda não saiu. Um toque abre cada um, para rever enquanto se escreve o pedido. */
export function Uploads({ items, uploads, device }: { items: UploadItem[]; uploads: UploadList; device?: Device }) {
  const t = useT(), [open, setOpen] = useState<string | null>(null)
  if (!items.length) return null
  const images = items.flatMap(item => { const image = imageOf(item, device); return image ? [{ key: item.key, image }] : [] })
  const at = images.findIndex(item => item.key === open), opened = items.find(item => item.key === open), file = opened && at < 0 ? fileOf(opened, device) : undefined
  return (
    <>
      <ul aria-label={t('Anexos')} className="flex gap-2 overflow-x-auto px-3 pt-3">{items.map(item => <Chip key={item.key} item={item} uploads={uploads} image={images.find(found => found.key === item.key)?.image} onOpen={fileOf(item, device) ? () => setOpen(item.key) : undefined} />)}</ul>
      {at >= 0 ? <ImageViewer images={images.map(item => item.image)} index={at} onIndex={next => setOpen(images[next]!.key)} onClose={() => setOpen(null)} /> : null}
      {file ? <FileDialog key={file.key} file={file} onClose={() => setOpen(null)} /> : null}
    </>
  )
}

function Chip({ item, uploads, image, onOpen }: { item: UploadItem; uploads: UploadList; image?: RemoteImage; onOpen?(): void }) {
  const t = useT()
  const { data: thumb } = useQuery({ queryKey: image ? imageKeys.thumb(image) : ['image', 'none'], enabled: Boolean(image) && !item.preview, staleTime: Infinity, gcTime: 600_000, retry: 1, queryFn: ({ signal }) => image!.thumb(signal) })
  const percent = Math.round(item.sent / item.size * 100), picture = item.kind === 'image' ? item.preview ?? thumb : undefined
  const stopped = item.state === 'error' || item.state === 'paused'
  const body = <>
    {picture ? <img src={picture} alt="" className="size-10 shrink-0 rounded-lg object-cover" />
      : item.kind === 'video' && item.preview ? <video src={item.preview} muted preload="metadata" className="size-10 shrink-0 rounded-lg object-cover" />
      : <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-surface-2">{item.kind === 'audio' ? <Mic className="size-4" aria-hidden /> : <FileText className="size-4" aria-hidden />}</span>}
    <span className="min-w-0 flex-1 text-xs"><span className="block truncate font-medium">{item.name}</span>
      <span className={cn('line-clamp-2', item.state === 'error' ? 'text-danger' : 'text-muted')}>{item.state === 'error' ? item.error : item.state === 'paused' ? t('Pausado em {{percent}}%', { percent }) : item.state === 'ready' ? fileSize(item.size) : item.state === 'waiting' ? t('Espera a máquina ligar') : t('{{percent}}% de {{size}}', { percent, size: fileSize(item.size) })}</span></span>
  </>
  const look = 'flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left'
  return (
    <li aria-label={item.name} className={cn('relative flex w-60 shrink-0 items-center gap-2 overflow-hidden rounded-xl border bg-bg p-1.5', item.state === 'error' && 'border-danger/60')}>
      {onOpen ? <button type="button" aria-label={t('Ver {{name}}', { name: item.name })} onClick={onOpen} className={cn(look, '-m-1.5 p-1.5 transition-colors hover:bg-surface-2')}>{body}</button> : <span className={look}>{body}</span>}
      <span className="flex shrink-0">
        {item.state === 'sending' ? <IconButton icon={Pause} label={t('Pausar {{name}}', { name: item.name })} className="size-8" onClick={() => uploads.pause(item.key)} /> : null}
        {stopped && item.file ? <IconButton icon={item.state === 'error' ? RotateCw : Play} label={item.state === 'error' ? t('Tentar de novo {{name}}', { name: item.name }) : t('Retomar {{name}}', { name: item.name })} className="size-8" onClick={() => void uploads.start(item.key)} /> : null}
        <IconButton icon={X} label={t('Remover {{name}}', { name: item.name })} className="size-8" onClick={() => uploads.remove(item.key)} />
      </span>
      {item.state === 'sending' ? <progress className="sr-only" value={percent} max={100} aria-label={t('Enviando {{name}}', { name: item.name })} /> : null}
      {item.state === 'ready' || item.state === 'waiting' ? null : <span aria-hidden className={cn('absolute inset-x-0 bottom-0 h-0.5 origin-left transition-transform', item.state === 'error' ? 'bg-danger' : 'bg-accent')} style={{ transform: 'scaleX(' + percent / 100 + ')' }} />}
    </li>
  )
}
