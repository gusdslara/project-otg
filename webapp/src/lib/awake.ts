import { useEffect } from 'react'
import { tell } from './native'

/** Quantos pediram a tela acesa ao app, que só guarda ligado ou desligado. */
let held = 0

/** Mantém a tela acesa enquanto `on`: a do celular apagaria no meio da fala, e com ela o microfone. O navegador solta sozinho quando a página some, e ela pede de novo ao voltar. */
export function useAwake(on: boolean) {
  useEffect(() => {
    if (!on) return
    if (tell('awake', true)) { held++; return () => { if (!--held) tell('awake', false) } }
    let lock: { release(): Promise<void> } | undefined, gone = false
    const hold = () => { if (document.visibilityState === 'visible') void navigator.wakeLock?.request('screen').then(got => { if (gone) void got.release(); else lock = got }, () => {}) }
    hold()
    document.addEventListener('visibilitychange', hold)
    return () => { gone = true; document.removeEventListener('visibilitychange', hold); void lock?.release().catch(() => {}) }
  }, [on])
}
