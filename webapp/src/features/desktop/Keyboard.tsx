import type RFB from '@novnc/novnc'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react'
import { useRef, useState, type RefObject } from 'react'
import { useT } from '@/lib/i18n'
import { HELD, KEY, keysym, PLAIN, typed, type Held } from './keys'

const key = 'grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg border px-2.5 font-mono text-xs active:bg-surface-2 aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent [&_svg]:size-4'
/** O que fica no campo para o celular ter sempre o que apagar. */
const PAD = ' '

/**
 * O teclado do celular para a tela remota. Ele escreve num campo que ninguém vê, e a diferença vira teclas do outro lado.
 * Ctrl, Alt, Shift e Super ficam presas até a próxima tecla.
 */
export function Keyboard({ rfb, field, onUse }: { rfb: RFB; field: RefObject<HTMLTextAreaElement | null>; onUse(): void }) {
  const t = useT()
  const [held, setHeld] = useState<Held[]>([])
  const last = useRef(PAD)
  const press = (id: Held, down: boolean) => { const item = HELD.find(entry => entry.id === id)!; rfb.sendKey(KEY[id], item.code, down) }
  const release = () => { for (const id of held) press(id, false); if (held.length) setHeld([]) }
  const send = (symbol: number, code: string | null = null) => { onUse(); rfb.sendKey(symbol, code); release() }
  const reset = (node: HTMLTextAreaElement) => { node.value = PAD; last.current = PAD; node.setSelectionRange(1, 1) }
  const change = (node: HTMLTextAreaElement, composing: boolean) => {
    const { back, add } = typed(last.current, node.value)
    last.current = node.value
    onUse()
    for (let i = 0; i < back; i++) rfb.sendKey(KEY.backspace, 'Backspace')
    for (const letter of add) rfb.sendKey(keysym(letter), null)
    if (back || add.length) release()
    // No meio de uma palavra o teclado ainda conta com o que escreveu.
    if (!node.value || !composing && (node.value.length > 60 || node.value.endsWith('\n'))) reset(node)
  }
  // O toque não tira o foco do campo, senão o teclado fecharia a cada tecla.
  const keep = (event: { preventDefault(): void }) => event.preventDefault()
  return (
    <>
      <textarea ref={field} aria-label={t('Digitar na tela remota')} defaultValue={PAD} autoCapitalize="off" autoComplete="off" autoCorrect="off" spellCheck={false} rows={1}
        className="fixed bottom-0 left-0 h-px w-px resize-none border-0 p-0 text-base opacity-0" onFocus={event => reset(event.currentTarget)}
        onInput={event => change(event.currentTarget, (event.nativeEvent as InputEvent).isComposing)} onCompositionEnd={event => change(event.currentTarget, false)} />
      <div className="flex gap-1.5 overflow-x-auto border-t px-2 py-1.5" role="group" aria-label={t('Teclas especiais')}>
        {PLAIN.map(item => <button key={item.label} type="button" className={key} onPointerDown={keep} onClick={() => send(item.keysym, item.code)}>{item.label}</button>)}
        {HELD.map(({ id, label }) => <button key={id} type="button" className={key} aria-pressed={held.includes(id)} onPointerDown={keep}
          onClick={() => { onUse(); const down = !held.includes(id); press(id, down); setHeld(down ? [...held, id] : held.filter(item => item !== id)) }}>{label}</button>)}
        <button type="button" className={key} aria-label={t('Seta para a esquerda')} onPointerDown={keep} onClick={() => send(KEY.left, 'ArrowLeft')}><ArrowLeft aria-hidden /></button>
        <button type="button" className={key} aria-label={t('Seta para baixo')} onPointerDown={keep} onClick={() => send(KEY.down, 'ArrowDown')}><ArrowDown aria-hidden /></button>
        <button type="button" className={key} aria-label={t('Seta para cima')} onPointerDown={keep} onClick={() => send(KEY.up, 'ArrowUp')}><ArrowUp aria-hidden /></button>
        <button type="button" className={key} aria-label={t('Seta para a direita')} onPointerDown={keep} onClick={() => send(KEY.right, 'ArrowRight')}><ArrowRight aria-hidden /></button>
      </div>
    </>
  )
}
