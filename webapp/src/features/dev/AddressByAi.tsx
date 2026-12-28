import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Field, Select } from '@/components/ui/basics'
import { kanban, useBoard } from '@/features/kanban/api'
import type { ProjectView } from '@/features/projects/ProjectRow'
import { attempt, confirmDialog, toast } from '@/features/shell/feedback'
import { msg, tr, useT } from '@/lib/i18n'
import { namesKey, onBoard, useNames, type AddressByAi as Choice } from './data'

const choices: Record<Choice, { label: string; hint: string }> = {
  never: { label: msg('Nunca'), hint: msg('A IA segue sem endereço.') },
  ask: { label: msg('Pedir'), hint: msg('Ela pede, e um administrador aprova no Painel, com a senha.') },
  auto: { label: msg('Automático'), hint: msg('Ela cria sozinha, só nome novo e livre, só para a máquina do projeto: até 3 por card e 10 por dia.') },
}
/** "Endereço pela IA": o que acontece quando a IA de um card pede um endereço. Só um administrador vê e muda. */
export function AddressByAi({ project }: { project: ProjectView }) {
  const t = useT()
  const queries = useQueryClient()
  const names = useNames().data
  const board = useBoard().data
  const [busy, setBusy] = useState(false)
  const id = onBoard(board, project)?.id
  if (!names || !id) return null
  const now = names.projects.find(item => item.project === id)?.addressByAi ?? 'ask'
  const choose = (next: Choice) => attempt(async () => {
    if (next === 'auto' && !await confirmDialog(tr('Deixar a IA criar endereços em {{name}}?', { name: project.name }), tr('Cada um vira um registro público no DNS, sem ninguém conferir antes. Você pode apagar depois, no caderno de nomes.'), tr('Deixar'))) return
    setBusy(true)
    try { await kanban('projects/' + encodeURIComponent(id) + '/domain', { addressByAi: next }); await queries.invalidateQueries({ queryKey: namesKey }); toast(tr('Salvo.')) } finally { setBusy(false) }
  })
  return <Field label={t('Endereço pela IA')} hint={t(choices[now].hint)}><Select value={now} disabled={busy} onChange={event => void choose(event.target.value as Choice)}>{Object.entries(choices).map(([value, item]) => <option key={value} value={value}>{t(item.label)}</option>)}</Select></Field>
}
