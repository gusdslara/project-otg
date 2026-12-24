import { Fragment, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router'
import { Splitter } from '@/components/ui/split'
import { panesPath, parsePanes } from '@/features/sessions/panes'
import { ChatView } from './ChatView'

function useWide() {
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 1024px)').matches)
  useEffect(() => {
    const query = window.matchMedia('(min-width: 1024px)')
    const update = () => setWide(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return wide
}
const MIN = 300

export default function ChatPage() {
  const { pc = '', id = '' } = useParams()
  const { search } = useLocation()
  const navigate = useNavigate()
  const wide = useWide()
  const panes = wide ? parsePanes(pc, id, search) : [{ pc, id }]
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [weights, setWeights] = useState<number[]>([])
  useEffect(() => {
    if (!box.current) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width))
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [])
  const share = weights.length === panes.length ? weights : panes.map(() => 1)
  const sum = share.reduce((a, b) => a + b, 0)
  const px = (weight: number) => weight / sum * width
  return (
    <div ref={box} className="flex h-full min-w-0">
      {panes.map((pane, index) => (
        <Fragment key={pane.pc + '/' + pane.id}>
          {index ? <Splitter label={'Largura da conversa ' + index} value={px(share[index - 1]!)} min={Math.min(MIN, width / panes.length)} max={px(share[index - 1]! + share[index]!) - Math.min(MIN, width / panes.length)}
            onChange={value => { const next = [...share]; const both = next[index - 1]! + next[index]!; next[index - 1] = value / width * sum; next[index] = both - next[index - 1]!; setWeights(next) }} /> : null}
          <div className="min-w-0 basis-0" style={{ flexGrow: share[index] }}>
            <ChatView pc={pane.pc} id={pane.id} several={panes.length > 1} onClose={() => void navigate(panesPath(panes.filter((_, i) => i !== index)))}
              onReplaced={next => void navigate(panesPath(panes.map((p, i) => i === index ? { pc: pane.pc, id: next } : p)), { replace: true })} />
          </div>
        </Fragment>
      ))}
    </div>
  )
}
