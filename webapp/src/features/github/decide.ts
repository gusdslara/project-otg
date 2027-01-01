import type { Inbox, InboxIssue } from '../../../../shared/github'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate } from 'react-router'
import { attempt, toast } from '@/features/shell/feedback'
import { sheetIn, withSheet } from '@/features/shell/sheets'
import { tr } from '@/lib/i18n'
import { useBusy, useGithub, waiting } from './api'

/** Decidir uma issue, com o desfazer no aviso. Com ela aberta ao lado, a próxima da fila toma o lugar. */
export function useDecide(issue: Pick<InboxIssue, 'project' | 'contentId'>) {
  const { send } = useGithub(), { busy, run } = useBusy(), queries = useQueryClient(), navigate = useNavigate(), location = useLocation()
  const base = { project: issue.project, issue: issue.contentId }
  const restore = (reopen = false) => attempt(async () => { await send({ route: 'POST github/issues', body: { ...base, action: 'restore', ...(reopen ? { reopen: true } : {}) } }); toast(tr('A issue voltou para a entrada.')) })
  const next = () => {
    if (sheetIn(location.search)?.item !== issue.project + '/' + issue.contentId) return
    const wanted = new URLSearchParams(location.search).get('projeto'), list = waiting(queries.getQueryData<Inbox>(['github', 'inbox'])).filter(item => !wanted || item.project === wanted), at = list.findIndex(item => item.contentId === issue.contentId), following = at < 0 ? undefined : list[at + 1] ?? list[at - 1]
    void navigate(location.pathname + (following ? withSheet(location.search, 'issue', following.project + '/' + following.contentId) : withSheet(location.search)), { replace: true, state: location.state })
  }
  const decide = (action: 'card' | 'ignore') => run(action, async () => {
    const { card } = await send<{ card?: string }>({ route: 'POST github/issues', body: { ...base, action } })
    toast(card ? tr('Virou card em Ideias, parado até você liberar.') : tr('Issue ignorada. No GitHub nada mudou.'), 'info', { label: tr('Desfazer'), run: () => void restore() })
    next()
  })
  return { busy, run, send, base, decide, restore, next }
}
