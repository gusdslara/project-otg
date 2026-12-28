import { tr } from '@/lib/i18n'
import { bytesToBase64 } from '@/lib/utils'

/** Limite de POST /v1/kanban/cards/:id/evidence. */
export const MAX_PICTURE = 1_572_864
/** Limite de imagens em um comentário. */
export const MAX_PICTURES = 10
const TYPES = /^image\/(png|jpeg|webp|gif)$/
export const isPicture = (file: Pick<File, 'type'>) => TYPES.test(file.type)
/** Medidas que fazem o lado maior caber em side, sem ampliar. */
export function fit(width: number, height: number, side: number): { width: number; height: number } {
  const scale = Math.min(1, side / Math.max(width, height, 1))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** Print de celular costuma passar do limite: ele é reduzido aqui, em passos, até caber. */
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  try {
    for (const [side, quality] of [[1600, 0.85], [1280, 0.75], [1024, 0.6]] as const) {
      const canvas = Object.assign(document.createElement('canvas'), fit(bitmap.width, bitmap.height, side))
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
      if (blob && blob.size <= MAX_PICTURE) return blob
    }
  } finally { bitmap.close() }
  throw new Error(tr('A imagem passa do limite de 1,5 MB, mesmo reduzida.'))
}

/** O corpo do envio de um print: como veio quando cabe; senão reduzido para JPEG. */
export async function pictureBody(file: File): Promise<{ name: string; mime: string; data: string }> {
  if (!isPicture(file)) throw new Error(tr('Só imagens PNG, JPEG, WebP ou GIF podem ser anexadas.'))
  const blob = file.size > MAX_PICTURE ? await shrink(file) : file
  return { name: file.name || tr('Print'), mime: blob.type, data: bytesToBase64(new Uint8Array(await blob.arrayBuffer())) }
}
