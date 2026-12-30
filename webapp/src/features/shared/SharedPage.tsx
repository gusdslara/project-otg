import { useQuery } from '@tanstack/react-query'
import { FolderOutput, Link2Off, PowerOff } from 'lucide-react'
import { useMemo } from 'react'
import type { SharedFile, SharedFileInput, SharedView } from '../../../../shared/share'
import { Empty, Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { ArtifactsView, type Artifact, type Reader } from '@/features/chat/ArtifactsPanel'
import { ApiError, errorText, request } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { PICTURE } from '@/lib/images'
import { when } from '@/lib/time'

/** Sem credencial: o endereço é o segredo. */
const NOBODY = { prefix: '', token: '' }
/** Quanto de um arquivo de texto a prévia mostra. */
const TEXT_LIMIT = 256 * 1024
const bytesOf = (data: string) => Uint8Array.from(atob(data), c => c.charCodeAt(0))
const refOf = (item: Artifact): SharedFileInput => item.source === 'upload' ? { id: item.id } : { path: item.path }

/** Lê pelo link público: só o que a lista mostra, parte por parte. */
export function linkReader(token: string): Reader {
  const part = (body: SharedFileInput, signal?: AbortSignal) => request<SharedFile & Record<string, unknown>>(NOBODY, 'shared/' + token + '/file', body, { signal, timeout: 60_000, keepSession: true })
  async function whole(item: Artifact, signal?: AbortSignal, limit = Infinity) {
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let parts = 1, mime = item.mime, size = 0
    for (let at = 0; at < parts && size < limit; at++) {
      const got = await part({ ...refOf(item), part: at }, signal)
      parts = got.parts; mime = got.mime ?? mime
      const bytes = bytesOf(got.data)
      chunks.push(bytes); size += bytes.length
    }
    return { chunks, mime, complete: chunks.length >= parts }
  }
  async function blob(item: Artifact, signal?: AbortSignal) {
    const { chunks, mime } = await whole(item, signal)
    // SVG e HTML abertos como blob: rodariam na origem do OTG; só tipos passivos mantêm o tipo real.
    const passive = /^(image\/(?!svg)|audio\/|video\/|application\/pdf$)/.test(mime)
    return URL.createObjectURL(new Blob(chunks, { type: passive ? mime : 'application/octet-stream' }))
  }
  return {
    key: 'link:' + token, blob,
    async text(item, signal) {
      const { chunks, complete } = await whole(item, signal, TEXT_LIMIT), all = new Uint8Array(await new Blob(chunks).arrayBuffer())
      const shown = all.subarray(0, TEXT_LIMIT), binary = shown.includes(0)
      return { text: binary ? '' : new TextDecoder().decode(shown), binary, truncated: !complete || all.length > TEXT_LIMIT }
    },
    picture(item) {
      const full = (signal?: AbortSignal) => blob(item, signal)
      return {
        key: 'link:' + token + ':' + (item.id ?? item.path), name: item.name, mime: item.mime, caption: item.path, full,
        async thumb(signal) {
          if (item.source !== 'upload') return full(signal)
          // A máquina reduz o anexo; sem o programa que reduz, vai a imagem inteira.
          try { const got = await part({ id: item.id, thumb: true }, signal), mime = got.mime ?? item.mime; if (PICTURE.test(mime) && got.parts <= 1) return 'data:' + mime + ';base64,' + got.data } catch (error) { if (signal?.aborted) throw error }
          return full(signal)
        },
      }
    },
  }
}

/**
 * O que alguém compartilhou de uma conversa, para quem só tem o link: a lista de arquivos gerados, para ver e baixar. Não pede conta e não
 * mostra nada do console. Se o link foi desligado, ou quem compartilhou perdeu o acesso, a página diz só que ele não existe.
 */
export default function SharedPage({ token }: { token: string }) {
  const t = useT(), reader = useMemo(() => linkReader(token), [token])
  const { data, error, isPending, isFetching, refetch } = useQuery({
    queryKey: ['shared', token], retry: false, staleTime: 15_000,
    queryFn: ({ signal }) => request<SharedView>(NOBODY, 'shared/' + token, undefined, { signal, keepSession: true }),
  })
  const gone = error instanceof ApiError && error.status === 404, away = error instanceof ApiError && error.body.offline === true
  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto grid w-full max-w-3xl gap-2 px-2 py-4 sm:px-4">
        <header className="flex items-center gap-3 px-4">
          <img src="/favicon.svg" alt="" width={36} height={36} className="rounded-xl" />
          <div className="min-w-0"><h1 className="truncate text-base">{t('Arquivos compartilhados')}</h1>
            <p className="truncate text-sm text-muted">{data ? t('Compartilhado por {{name}}, {{when}}, pelo Project OTG', { name: data.by, when: when(data.at) }) : 'Project OTG'}</p></div>
        </header>
        {isPending ? <div className="p-4"><Skeletons /></div>
          : gone ? <Empty icon={Link2Off} title={t('Este link não existe ou foi desligado')}>{t('Peça um link novo a quem compartilhou.')}</Empty>
          : away ? <Empty icon={PowerOff} title={t('A máquina destes arquivos está desligada')} action={<Button busy={isFetching} onClick={() => void refetch()}>{t('Tentar de novo')}</Button>}>{t('Os arquivos ficam na máquina de quem compartilhou. Tente de novo mais tarde.')}</Empty>
          : error ? <Empty icon={FolderOutput} title={t('Não foi possível abrir o link')} action={<Button busy={isFetching} onClick={() => void refetch()}>{t('Tentar de novo')}</Button>}>{errorText(error)}</Empty>
          : !data.items.length ? <Empty icon={FolderOutput} title={t('Nada para ver ainda')}>{t('Esta conversa ainda não gerou arquivos.')}</Empty>
          : <ArtifactsView reader={reader} items={data.items} truncated={data.truncated} />}
      </div>
    </main>
  )
}
