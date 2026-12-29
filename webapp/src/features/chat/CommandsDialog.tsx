import { Search, SquareArrowOutUpRight, SquareTerminal } from 'lucide-react'
import { useState } from 'react'
import { Badge, Input } from '@/components/ui/basics'
import { Dialog } from '@/components/ui/dialog'
import { useT } from '@/lib/i18n'
import { describe, groupNames, type Slash } from './slash'

const plain = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')

/** Todos os comandos do agente, com busca. Escolher põe o comando no campo, ou abre a tela que faz o mesmo. */
export function CommandsDialog({ agent, items, onPick, onClose }: { agent: string; items: Slash[]; onPick(item: Slash): void; onClose(): void }) {
  const t = useT(), [search, setSearch] = useState('')
  const found = items.filter(item => plain([item.name, ...(item.aliases ?? []), describe(item)].join(' ')).includes(plain(search.trim().replace(/^\//, ''))))
  const groups = (Object.keys(groupNames) as Slash['group'][]).map(group => [group, found.filter(item => item.group === group)] as const).filter(([, list]) => list.length)
  return (
    <Dialog wide title={t('Comandos do {{agent}}', { agent })} onClose={onClose} className="sm:h-[min(80dvh,46rem)]">
      <div className="grid gap-4">
        <label className="relative block"><span className="sr-only">{t('Buscar comando')}</span><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder={t('Buscar comando')} className="pl-9" autoFocus={window.matchMedia('(pointer: fine)').matches} /></label>
        {groups.length ? groups.map(([group, list]) => (
          <section key={group} aria-label={t(groupNames[group])} className="grid gap-1">
            <h3 className="text-xs font-medium text-muted">{t(groupNames[group])}</h3>
            <ul className="grid sm:grid-cols-2 sm:gap-x-2">{list.map(item => (
              <li key={item.name} className="min-w-0"><button type="button" onClick={() => onPick(item)} className="grid min-h-11 w-full min-w-0 content-center gap-0.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-surface-2">
                <span className="flex min-w-0 items-center gap-2"><span className="truncate font-mono text-[0.82rem] font-medium">/{item.name}</span>
                  {item.paid ? <Badge tone="warn">{t('Pago à parte')}</Badge> : null}
                  {item.run.by === 'screen' ? <SquareArrowOutUpRight className="size-3.5 shrink-0 text-muted" aria-label={t('Abre uma tela')} /> : item.run.by === 'terminal' ? <SquareTerminal className="size-3.5 shrink-0 text-muted" aria-label={t('Só no terminal')} /> : null}</span>
                {describe(item) ? <span className="line-clamp-2 text-xs text-muted">{describe(item)}</span> : null}
              </button></li>
            ))}</ul>
          </section>
        )) : <p className="py-6 text-center text-sm text-muted">{t('Nenhum comando com esse nome.')}</p>}
      </div>
    </Dialog>
  )
}
