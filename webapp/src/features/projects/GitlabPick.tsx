import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Brand } from '@/components/Brand'
import { Hint } from '@/components/ui/basics'
import { errorText } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { dayName } from '@/lib/time'
import { cn } from '@/lib/utils'
import type { MachineView } from '@/live/machines'
import { post } from './actions'

const SHOWN = 20
/** Os projetos das contas do GitLab desta máquina, filtrados pelo que se escreve no campo do repositório. Um toque preenche o campo. */
export function GitlabPick({ machine, typed, onPick }: { machine: MachineView; typed: string; onPick(repo: string): void }) {
  const t = useT()
  const [term, setTerm] = useState('')
  useEffect(() => { const timer = setTimeout(() => setTerm(typed.trim()), 300); return () => clearTimeout(timer) }, [typed])
  // Um endereço já escolhido ou colado não é uma busca: a lista que levou a ele continua à vista.
  const search = /^https?:|^git@|^[^/]+\.[^/]+\/./.test(term) ? '' : term
  const { data, error, isPending } = useQuery({
    queryKey: ['gitlab', machine.id, search], staleTime: 60_000, retry: false, placeholderData: before => before,
    queryFn: async () => (await post(machine.id, { action: 'gitlab', ...(search ? { search } : {}) })).gitlab!,
  })
  const items = data?.items.slice(0, SHOWN) ?? []
  return (
    <section className="grid min-w-0 gap-1.5" aria-label={t('Seus projetos no GitLab')} aria-busy={isPending}>
      <h3 className="flex items-center gap-2 text-sm font-medium"><Brand id="gitlab" className="size-4" />{t('Seus projetos no GitLab')}</h3>
      {error ? <Hint>{errorText(error)}</Hint> : isPending ? <Hint>{t('Lendo os projetos…')}</Hint> : items.length ? <ul className="max-h-56 divide-y overflow-y-auto rounded-lg border">{items.map(item => {
        const cut = item.repo.lastIndexOf('/'), chosen = item.repo === typed.trim()
        return (
          <li key={item.repo}>
            <button type="button" aria-pressed={chosen} className={cn('grid min-h-11 w-full min-w-0 gap-0.5 px-3 py-2 text-left text-sm hover:bg-surface-2 focus-visible:-outline-offset-2', chosen && 'bg-accent-soft')} onClick={() => onPick(item.repo)}>
              <span className="truncate font-medium">{item.repo.slice(cut + 1)}</span>
              <span className="truncate text-xs text-muted">{[item.repo.slice(0, cut), item.at ? dayName(item.at) : ''].filter(Boolean).join(' · ')}</span>
            </button>
          </li>
        )
      })}</ul> : <Hint>{search ? t('Nenhum projeto com este nome.') : t('Nenhum projeto nesta conta.')}</Hint>}
      {data?.missed?.length ? <Hint>{t('Sem resposta de {{servers}}.', { servers: data.missed.join(', ') })}</Hint> : null}
    </section>
  )
}
