import { downloadAttachment } from '@/features/uploads/uploads'
import { request, rootRequest } from './api'
import { tr } from './i18n'
import type { Attachment, Device, EvidenceImage, ImageData } from './types'
import { base64ToBytes } from './utils'

/**
 * Imagens que só abrem com a credencial do aparelho: anexos da conversa (na máquina) e prints de um card (no relay).
 * Uma tag <img> sozinha não manda o Bearer, então a miniatura e a imagem inteira são buscadas aqui.
 */
export interface RemoteImage {
  /** Identifica a imagem no cache: a mesma miniatura não é baixada duas vezes. */
  key: string
  name: string
  mime: string
  caption?: string | null
  width?: number; height?: number
  /** Até 320 px, como data: URL. */
  thumb(signal?: AbortSignal): Promise<string>
  /** A imagem inteira, como blob: URL. */
  full(signal?: AbortSignal): Promise<string>
}

// SVG e HTML abertos em outra aba rodariam na origem do OTG; só imagens de pontos passam com o tipo real.
/** As imagens que o visualizador sabe mostrar; SVG e outros formatos ficam como arquivo. */
export const PICTURE = /^image\/(png|jpeg|webp|gif|avif|bmp)$/
const dataUrl = (image: Pick<ImageData, 'data' | 'mime'>) => {
  if (!PICTURE.test(image.mime)) throw new Error(tr('Formato de imagem não suportado.'))
  return 'data:' + image.mime + ';base64,' + image.data
}
const blobUrl = (image: Pick<ImageData, 'data' | 'mime'>) => URL.createObjectURL(new Blob([base64ToBytes(image.data)], { type: PICTURE.test(image.mime) ? image.mime : 'application/octet-stream' }))

/** Imagem anexada a uma mensagem ou produzida por uma ferramenta. */
export function uploadImage(device: Device, item: Pick<Attachment, 'id' | 'name' | 'mime'>): RemoteImage {
  const path = 'uploads/' + encodeURIComponent(item.id) + '/content'
  const full = (signal?: AbortSignal) => downloadAttachment(device, item, signal)
  return {
    key: 'upload:' + device.id + ':' + item.id, name: item.name, mime: item.mime, full,
    async thumb(signal) {
      const reply = await request<Partial<ImageData> & { data: string; parts?: number }>(device, path + '?size=thumb', undefined, { signal, timeout: 60_000 })
      // Uma máquina antiga ignora size=thumb e devolve a primeira parte do arquivo: serve quando ela é o arquivo todo.
      if (reply.width || (reply.parts ?? 1) <= 1) return dataUrl({ data: reply.data, mime: reply.mime ?? item.mime })
      return full(signal)
    },
  }
}

/** Print registrado em um card pela IA ou pelo dono. Vem do relay, então abre com a máquina desligada. */
export function evidenceImage(device: Device, image: EvidenceImage): RemoteImage {
  const read = (size: 'thumb' | 'full', signal?: AbortSignal) => rootRequest<ImageData>(device, 'kanban/evidence/' + encodeURIComponent(image.id) + '?size=' + size, undefined, { signal, timeout: 60_000 })
  return {
    key: 'evidence:' + image.id, name: image.caption || tr('Print do card'), mime: image.mime, caption: image.caption, width: image.width, height: image.height,
    thumb: async signal => dataUrl(await read('thumb', signal)),
    full: async signal => blobUrl(await read('full', signal)),
  }
}

/** Nome para salvar: o que a imagem já tem, com a extensão do tipo quando falta. */
export function fileName(image: Pick<RemoteImage, 'name' | 'mime'>): string {
  const name = image.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || tr('imagem')
  const extension = PICTURE.exec(image.mime)?.[1]?.replace('jpeg', 'jpg')
  return /\.[a-z0-9]{2,5}$/i.test(name) || !extension ? name : name + '.' + extension
}

/** Chaves do cache do TanStack Query, compartilhadas pela miniatura e pelo visualizador. */
export const imageKeys = { thumb: (image: RemoteImage) => ['image', 'thumb', image.key] as const, full: (image: RemoteImage) => ['image', 'full', image.key] as const }
