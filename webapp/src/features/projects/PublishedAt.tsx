import { AppWindow, BookOpen, CircleCheck, CircleQuestionMark, CircleX, Download, ExternalLink, EyeOff, Gamepad2, GitFork, Globe, Library, LockKeyhole, Monitor, RefreshCw, Smartphone, Store, TrendingUp, Tv, UserRound, Watch, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { Copy } from '@/components/Copy'
import { Hint } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { attempt } from '@/features/shell/feedback'
import { said } from '@/lib/heard'
import { msg, useT } from '@/lib/i18n'
import { when } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useMachines } from '@/live/machines'
import type { ProjectKind, PublishedPlace, SiteCheck } from '../../../../shared/published'
import { webOf } from '../../../../shared/forge'
import { post } from './actions'
import { hostOf, isSite, kindNames, type Publication } from './published'
import type { Entry } from './useProjects'

export const kindIcons: Record<ProjectKind, LucideIcon> = { web: Globe, phone: Smartphone, watch: Watch, tv: Tv, desktop: Monitor, game: Gamepad2, library: Library }
const placeIcons: Record<PublishedPlace['kind'], LucideIcon> = { site: Globe, pages: BookOpen, release: Download, hub: AppWindow, store: Store }
const placeKinds: Record<PublishedPlace['kind'], string> = { site: msg('Site'), pages: 'GitHub Pages', release: 'GitHub Releases', hub: msg('Central de aplicativos'), store: msg('Loja') }
const shortName = (place: PublishedPlace) => place.kind === 'release' ? placeKinds.release : place.name
const key = (place: PublishedPlace) => [place.kind, place.url, place.for?.join(), place.version].join(' ')

/** O que o projeto é: um ícone por tipo, com o nome para quem passa por cima ou ouve a tela. */
export function KindMarks({ kinds }: { kinds: ProjectKind[] }) {
  const t = useT()
  if (!kinds.length) return null
  const names = kinds.map(kind => t(kindNames[kind])).join(', ')
  return <span data-kinds={kinds.join(' ')} role="img" aria-label={names} title={names} className="inline-flex shrink-0 items-center gap-1 text-muted">{kinds.map(kind => { const Icon = kindIcons[kind]; return <Icon key={kind} className="size-3.5" aria-hidden /> })}</span>
}

const SHOWN = 3
/** Na linha da lista: de quem é e onde mais está, com a versão. O endereço principal já está logo acima. */
export function PlacesLine({ publication, url }: { publication: Publication; url?: string }) {
  const t = useT()
  const list = publication.places.filter(place => !isSite(place) || hostOf(place.url) !== hostOf(url)), rest = list.length - SHOWN
  if (!list.length && publication.owner !== 'third' && publication.owner !== 'fork') return null
  return (
    <div data-places className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-[0.8rem] text-muted">
      <Owner publication={publication} />
      {list.slice(0, SHOWN).map(place => { const Icon = place.locked ? LockKeyhole : placeIcons[place.kind]
        return <span key={key(place)} className="inline-flex min-w-0 max-w-full items-center gap-1"><Icon className="size-3.5 shrink-0" aria-hidden />{place.locked ? <span className="sr-only">{t('com senha')}</span> : null}<span className="truncate">{shortName(place)}</span>{place.version ? <span className="shrink-0 font-mono text-[0.72rem]">{place.version}</span> : null}{place.behind ? <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-warn"><TrendingUp className="size-3.5" aria-hidden />{t('atrasado')}</span> : null}{place.check?.ok === false ? <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-danger"><CircleX className="size-3.5" aria-hidden />{t('fora do ar')}</span> : null}</span> })}
      {rest > 0 ? <span className="whitespace-nowrap">{t('e mais {{count}}', { count: rest })}</span> : null}
    </div>
  )
}
function Owner({ publication: { owner, of } }: { publication: Publication }) {
  const t = useT()
  if (owner !== 'third' && owner !== 'fork') return null
  const Icon = owner === 'third' ? UserRound : GitFork
  return <span data-owner={owner} className="inline-flex min-w-0 max-w-full items-center gap-1"><Icon className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{owner === 'third' ? t('De terceiros') : of ? t('Cópia de {{repo}}', { repo: of }) : t('Cópia')}</span></span>
}

/** O resultado da última conferência de um endereço, com a hora e o motivo. */
export function CheckLine({ check }: { check?: SiteCheck }) {
  const t = useT()
  if (!check) return <span className="text-muted">{t('ninguém conferiu se responde')}</span>
  const Icon = check.ok ? CircleCheck : check.ok === false ? CircleX : CircleQuestionMark, tone = check.ok ? 'ok' : check.ok === false ? 'danger' : 'muted'
  return <span data-check={String(check.ok)} data-tone={tone} className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5"><span className="inline-flex items-center gap-1 font-medium text-tone-ink"><Icon className="size-3.5 shrink-0 text-tone" aria-hidden />{check.ok ? t('respondeu') : check.ok === false ? t('não respondeu') : t('não deu para conferir')}</span>{check.ok && check.status ? <span className="text-muted">{t('código {{status}}', { status: check.status })}</span> : null}<span className="text-muted">{t('conferido {{when}}', { when: when(check.at) })}</span>{check.why ? <span className="basis-full text-muted">{said(check.why)}</span> : null}</span>
}

/** No painel do projeto: todos os lugares, com versão, data, o que ficou para trás e se o endereço responde. */
export function PublishedSection({ entry, publication }: { entry: Entry; publication: Publication }) {
  const t = useT()
  const { machines } = useMachines()
  const [busy, setBusy] = useState(false)
  const { places, kinds, owner, of, version } = publication
  const able = entry.places.filter(place => place.published && machines.some(item => item.id === place.machine && item.state === 'online'))
  const again = async () => {
    setBusy(true)
    await attempt(() => Promise.all(able.map(place => post(place.machine, { action: 'refresh', project: place.id, what: 'published' }))))
    setBusy(false)
  }
  if (!publication.told && !places.length) return null
  const origin = of && webOf(of)
  return (
    <section aria-label={t('Onde está publicado')} className="grid gap-2.5">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2"><h3>{t('Onde está publicado')}</h3>{able.length ? <Button size="sm" variant="ghost" icon={RefreshCw} busy={busy} onClick={() => void again()}>{busy ? t('Conferindo') : t('Conferir agora')}</Button> : null}</div>
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.8rem] text-muted">{kinds.map(kind => { const Icon = kindIcons[kind]; return <span key={kind} className="inline-flex items-center gap-1"><Icon className="size-3.5" aria-hidden />{t(kindNames[kind])}</span> })}{version ? <span>{t('código na versão {{version}}', { version })}</span> : null}</p>
      {owner === 'third' || owner === 'fork' ? <p className="text-sm">{owner === 'third' ? t('É de outra pessoa: aparece aqui, mas não conta como seu em produção.') : t('É uma cópia sua de um projeto de outra pessoa. Só conta o que você mesmo publicou.')}{origin ? <> <a href={origin} target="_blank" rel="noopener noreferrer" className="hit text-accent hover:underline [overflow-wrap:anywhere]">{of}</a></> : null}</p> : null}
      {places.length ? <ul className="divide-y rounded-xl border">{places.map(place => <PlaceItem key={key(place)} place={place} />)}</ul> : owner === 'third' ? null : <Hint>{t('Nenhum lugar encontrado. O OTG procura no vps-deploy.json, no GitHub, nas centrais de aplicativos e no que as máquinas servem. Um endereço também pode ser escrito nos ajustes do projeto, no Kanban.')}</Hint>}
    </section>
  )
}
function PlaceItem({ place }: { place: PublishedPlace }) {
  const t = useT()
  const Icon = placeIcons[place.kind], kind = t(placeKinds[place.kind]), address = place.url.replace(/^https?:\/\//, '').replace(/\/$/, '')
  return (
    <li data-place={place.kind} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-2.5 px-3 py-2.5 text-sm">
      <Icon className="mt-0.5 size-4 text-muted" aria-hidden />
      <div className="grid min-w-0 gap-1">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2"><strong className="min-w-0 font-medium [overflow-wrap:anywhere]">{place.name}</strong>{place.name === kind ? null : <span className="text-[0.8rem] text-muted">{kind}</span>}</p>
        {place.for?.length || place.version || place.at ? <p className="flex flex-wrap items-center gap-x-3 text-[0.8rem] text-muted">{place.for?.length ? <span>{place.for.map(item => t(kindNames[item])).join(', ')}</span> : null}{place.version ? <span className="font-mono text-ink">{place.version}</span> : null}{place.at ? <span>{t('publicado {{when}}', { when: when(place.at) })}</span> : null}</p> : null}
        {place.behind ? <p className="inline-flex items-center gap-1 text-[0.8rem] font-medium text-warn"><TrendingUp className="size-3.5 shrink-0" aria-hidden />{t('Atrasado: o código está na {{version}}', { version: place.behind })}</p> : null}
        {place.locked || place.unlisted ? <p className="flex flex-wrap items-center gap-x-3 text-[0.8rem] text-muted">{place.locked ? <span className="inline-flex items-center gap-1"><LockKeyhole className="size-3.5" aria-hidden />{t('Só com senha ou conta')}</span> : null}{place.unlisted ? <span className="inline-flex items-center gap-1"><EyeOff className="size-3.5" aria-hidden />{t('Fora da lista pública')}</span> : null}</p> : null}
        {isSite(place) ? <p className="text-[0.8rem]"><CheckLine check={place.check} /></p> : null}
        <Copy value={place.url} className="w-fit max-w-full font-mono text-[0.76rem] text-muted"><span className="min-w-0 truncate">{address}</span></Copy>
      </div>
      <LinkButton size="sm" variant="ghost" icon={ExternalLink} href={place.url} target="_blank" rel="noopener noreferrer" aria-label={t('Abrir {{name}}', { name: place.name })} className={cn('-mr-1 max-sm:[&>span]:sr-only')}>{t('Abrir')}</LinkButton>
    </li>
  )
}
