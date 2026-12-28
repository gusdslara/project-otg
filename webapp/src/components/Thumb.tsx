import { useQuery } from '@tanstack/react-query'
import { ImageOff } from 'lucide-react'
import { useState } from 'react'
import { useT } from '@/lib/i18n'
import { imageKeys, type RemoteImage } from '@/lib/images'
import { cn } from '@/lib/utils'
import { ImageViewer } from './ImageViewer'

/**
 * Miniatura de uma imagem que só abre com a credencial do aparelho (anexo da conversa ou print de um card).
 *
 *   <Thumb image={uploadImage(device, attachment)} onOpen={() => setOpen(true)} />
 *   <Gallery label="Prints do card" images={event.images.map(image => evidenceImage(device, image))} />   // miniaturas + visualizador
 *
 * Enquanto carrega mostra um esqueleto do tamanho certo; se falhar, o toque tenta de novo.
 */
export function Thumb({ image, onOpen, className }: { image: RemoteImage; onOpen?(): void; className?: string }) {
  const t = useT()
  const { data: url, isError, isFetching, refetch } = useQuery({ queryKey: imageKeys.thumb(image), queryFn: ({ signal }) => image.thumb(signal), staleTime: Infinity, gcTime: 600_000, retry: 1 })
  const alt = image.caption || image.name
  const ratio = image.width && image.height ? { aspectRatio: image.width + ' / ' + image.height } : undefined
  return (
    <button type="button" aria-label={isError ? t('Tentar carregar de novo: {{name}}', { name: alt }) : t('Ampliar: {{name}}', { name: alt })} aria-busy={isFetching || undefined} onClick={() => { if (isError) void refetch(); else onOpen?.() }}
      style={ratio} className={cn('relative grid h-24 min-w-11 max-w-40 shrink-0 place-items-center overflow-hidden rounded-xl border bg-surface-2 hover:border-line-strong', !ratio && 'w-24', className)}>
      {url ? <img src={url} alt={alt} draggable={false} className="size-full object-cover" />
        : isError ? <span className="grid justify-items-center gap-1 px-1 text-center text-[0.7rem] leading-tight text-muted"><ImageOff aria-hidden className="size-5" />{t('Tentar de novo')}</span>
          : <span role="status" aria-label={t('Carregando imagem')} className="skeleton absolute inset-0 rounded-none" />}
    </button>
  )
}

export function Gallery({ images, label, className }: { images: RemoteImage[]; label?: string; className?: string }) {
  const t = useT()
  const [open, setOpen] = useState<number | null>(null)
  if (!images.length) return null
  return (
    <>
      <ul aria-label={label ?? t('Imagens')} className={cn('flex flex-wrap gap-2', className)}>{images.map((image, index) => <li key={image.key} className="flex"><Thumb image={image} onOpen={() => setOpen(index)} /></li>)}</ul>
      {open === null ? null : <ImageViewer images={images} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </>
  )
}
