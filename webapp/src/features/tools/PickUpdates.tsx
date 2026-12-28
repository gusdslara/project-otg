import { useState } from 'react'
import { Origin } from '@/components/Origin'
import { Brand } from '@/components/Brand'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { openDialog } from '@/features/shell/feedback'
import type { Tool } from '@/lib/contract'
import { useT } from '@/lib/i18n'

/** Escolher o que atualizar: tudo vem marcado. Devolve os ids, ou null se a pessoa desistiu. A prévia vem depois. */
export const pickUpdates = (pc: string, tools: Tool[]) => openDialog<string[] | null>(null, (finish, cancel) => <Pick pc={pc} tools={tools} finish={finish} cancel={cancel} />)

function Pick({ pc, tools, finish, cancel }: { pc: string; tools: Tool[]; finish(ids: string[]): void; cancel(): void }) {
  const t = useT()
  const [chosen, setChosen] = useState(() => tools.map(tool => tool.id))
  return (
    <Dialog title={t('O que atualizar')} onClose={cancel} footer={<><Button onClick={cancel}>{t('Cancelar')}</Button><Button variant="primary" disabled={!chosen.length} onClick={() => finish(chosen)}>{t('Continuar')}</Button></>}>
      <div className="grid gap-3"><Origin pc={pc} />
        <ul className="divide-y border-y">{tools.map(tool => (
          <li key={tool.id}><label className="flex min-h-11 items-center gap-3 py-1.5 text-sm">
            <input type="checkbox" className="size-4.5 shrink-0 accent-accent" checked={chosen.includes(tool.id)} onChange={event => setChosen(list => event.target.checked ? [...list, tool.id] : list.filter(id => id !== tool.id))} />
            <Brand id={tool.id} name={tool.name} className="size-5" /><span className="min-w-0 flex-1 font-medium">{tool.name}</span>
            <span className="font-mono text-[0.8rem] text-muted">{tool.version} → {tool.latest}</span>
          </label></li>
        ))}</ul>
      </div>
    </Dialog>
  )
}
