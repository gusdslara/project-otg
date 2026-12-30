import { useQuery } from '@tanstack/react-query'
import { Download, ExternalLink } from 'lucide-react'
import { useCallback, useState } from 'react'
import { Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { errorText } from '@/lib/api'
import { fileSize } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { native } from '@/lib/native'
import type { AttachmentKind } from '@/lib/types'
import { CodeBlock } from './CodeBlock'

/** Um arquivo que a pessoa anexou: o que ainda está no aparelho ou o que já foi para a máquina. */
export interface OpenFile { key: string; name: string; size: number; mime: string; kind: AttachmentKind; read(signal?: AbortSignal): Promise<Blob> }

const TEXT = /^(text\/|application\/(json|xml|javascript|x-(sh|yaml|toml|httpd-php|sql)|yaml|toml|sql)\b|image\/svg)/
/** O navegador não sabe o tipo de quase nenhum arquivo de código: o nome diz. */
const CODE = /(^|\.)(md|txt|log|csv|tsv|json|jsonl|ya?ml|toml|ini|conf|env|xml|html?|css|scss|m?[jt]sx?|cjs|svelte|vue|astro|py|go|rs|java|kts?|gradle|c|h|cc|cpp|hpp|cs|rb|php|swift|dart|lua|r|sql|sh|bash|zsh|fish|ps1|bat|patch|diff|dockerfile|makefile|gitignore|lock|properties|proto|tf)$/i
const MAX_READ = 5 * 1024 * 1024, MAX_SHOWN = 200_000

const typed = (blob: Blob, mime: string) => blob.type === mime ? blob : new Blob([blob], { type: mime })
/** HTML e SVG abertos como página rodariam na origem do OTG: só som, vídeo e PDF mantêm o tipo. */
const PASSIVE = /^(audio\/|video\/|application\/pdf$)/

/** Vê um anexo sem sair da conversa: o texto e o código na tela, o som e o vídeo tocando. O resto abre em outra aba ou é baixado. */
export function FileDialog({ file, onClose }: { file: OpenFile; onClose(): void }) {
  const t = useT()
  const plays = file.kind === 'audio' || file.kind === 'video', text = !plays && file.size <= MAX_READ && (TEXT.test(file.mime) || CODE.test(file.name)), pdf = file.mime === 'application/pdf'
  const { data: blob, error, isFetching, refetch } = useQuery({ queryKey: ['open-file', file.key], enabled: plays || text, retry: 1, staleTime: Infinity, gcTime: 60_000, queryFn: ({ signal }) => file.read(signal) })
  const words = useQuery({ queryKey: ['open-file', file.key, 'text'], enabled: text && Boolean(blob), retry: false, staleTime: Infinity, gcTime: 60_000, queryFn: () => blob!.text() })
  // O endereço vive enquanto o tocador está na tela.
  const player = useCallback((element: HTMLMediaElement | null) => {
    if (!element || !blob) return
    const made = URL.createObjectURL(typed(blob, file.mime))
    element.src = made
    return () => URL.revokeObjectURL(made)
  }, [blob, file.mime])
  const [busy, setBusy] = useState(''), [failed, setFailed] = useState('')
  const run = (id: string, work: (address: string) => void) => {
    setBusy(id); setFailed('')
    void (async () => blob ?? (await refetch({ throwOnError: true })).data!)().then(found => {
      const address = URL.createObjectURL(typed(found, PASSIVE.test(file.mime) ? file.mime : 'application/octet-stream'))
      work(address)
      // Quem recebe o endereço precisa de um tempo para ler dele.
      setTimeout(() => URL.revokeObjectURL(address), 60_000)
    }).catch(problem => setFailed(errorText(problem))).finally(() => setBusy(''))
  }
  const save = (address: string) => {
    const link = document.createElement('a')
    link.href = address; link.download = file.name; link.rel = 'noopener'
    document.body.append(link); link.click(); link.remove()
  }
  const binary = words.data?.includes('\0'), said = failed || ((plays || text) && error ? errorText(error) : '')
  return (
    <Dialog wide title={file.name} description={fileSize(file.size)} onClose={onClose} footer={<div className="flex w-full flex-wrap justify-end gap-2">
      {pdf && !native() ? <Button icon={ExternalLink} busy={busy === 'open'} disabled={Boolean(busy)} onClick={() => run('open', address => { window.open(address, '_blank', 'noopener') })}>{t('Abrir em outra aba')}</Button> : null}
      <Button variant="primary" icon={Download} busy={busy === 'save'} disabled={Boolean(busy)} onClick={() => run('save', save)}>{t('Baixar')}</Button>
    </div>}>
      {said ? <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-danger">{said}{failed ? null : <Button size="sm" busy={isFetching} onClick={() => void refetch()}>{t('Tentar de novo')}</Button>}</p>
        : plays ? !blob ? <Skeletons count={2} /> : file.kind === 'video' ? <video ref={player} controls playsInline className="max-h-[65dvh] w-full rounded-xl border bg-black" aria-label={file.name} /> : <audio ref={player} controls className="w-full" aria-label={file.name} />
        : text && !binary ? words.data === undefined ? <Skeletons count={3} />
          : <><CodeBlock wrap code={words.data.slice(0, MAX_SHOWN)} language={file.name.includes('.') ? file.name.split('.').pop()! : ''} />{words.data.length > MAX_SHOWN ? <p className="mt-2 text-xs text-muted">{t('Mostrando só o começo: o arquivo é grande.')}</p> : null}</>
        : <p className="text-sm text-muted">{pdf && !native() ? t('Este tipo de arquivo abre em outra aba, ou pode ser baixado.') : t('Este tipo de arquivo não tem prévia aqui. Baixe para abrir.')}</p>}
    </Dialog>
  )
}
