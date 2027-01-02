import { access, lend, ownDevices, queryClient } from '@/features/auth/access'
import type { Me } from '@/lib/contract'
import { holdStorage } from '@/lib/store'
import type { Device } from '@/lib/types'
import { setDetour } from '@/lib/wire'
import { pcFilter } from '@/live/hooks'
import { meQuery, personOf } from '@/live/machines'
import type { GuideState } from '../../../../../shared/guide'
import { example } from './state'

/**
 * O modo de exemplo do tutorial. Enquanto ele vale, a tela inteira mostra máquinas, sessões, cards e projetos inventados, com uma memória só deles:
 * - nada do que é das máquinas de exemplo chega à rede: quem responde é answer.ts, nesta página, e todo pedido que mudaria algo é recusado ali;
 * - nada é gravado neste navegador (holdStorage);
 * - o que a pessoa tem de verdade não aparece nem se mistura, e volta como estava ao sair (lend).
 * A única coisa de verdade que continua indo ao servidor é o progresso do próprio tutorial (guide), com a credencial da pessoa.
 */
/** Tela estreita: o exemplo é menor, e a Home mostra uma máquina só (spot/tour.ts). */
export const exampleSize = { small: false }
let firstMachine = ''
/** Na tela estreita a Home do exemplo mostra só a primeira máquina (o filtro de máquina do console), para os botões dela caberem juntos; nas outras telas, todas. */
export function oneMachine(on: boolean) { if (leave) pcFilter.set(on && exampleSize.small ? firstMachine : '') }
let leave: (() => void) | undefined
let entering: Promise<void> | undefined

const guideKey = (me: Me | null | undefined) => ['guide', me?.user.id]

export function enterExample(): Promise<void> {
  return entering ??= (async () => {
    const { answer, exampleDevices } = await import('./answer')
    // Saiu do tutorial enquanto o exemplo baixava.
    if (!entering) return
    const real = ownDevices(), first = real[0], own = queryClient
    const me = first ? own.getQueryData<Me | null>(meQuery(first).queryKey) : undefined
    const guide = own.getQueryData<GuideState>(guideKey(me))
    const person = personOf(me, access.get().user)
    // O tamanho do exemplo é o da tela em que o tutorial abriu.
    const small = exampleSize.small = innerWidth < 768
    const devices: Device[] = exampleDevices(), filtered = pcFilter.get()
    firstMachine = devices[0]?.id ?? ''
    pcFilter.set('')
    const stopDetour = setDetour(answer({ me, may: person.may, token: first?.token ?? '', small }))
    holdStorage(true)
    const giveBack = lend(devices)
    // O progresso já lido vale para a tela de exemplo: o tutorial não pisca nem pergunta de novo.
    if (guide) queryClient.setQueryData(guideKey(me), guide)
    const offline = () => leaveExample()
    addEventListener('offline', offline)
    example.set(true)
    leave = () => {
      removeEventListener('offline', offline)
      const seen = queryClient.getQueryData<GuideState>(guideKey(me))
      giveBack(); stopDetour(); holdStorage(false); pcFilter.set(filtered)
      // O que foi visto durante o exemplo é de verdade: volta com a pessoa.
      if (seen) queryClient.setQueryData(guideKey(me), seen)
      example.set(false)
    }
  })()
}
/** Volta tudo ao que é da pessoa. Nada do exemplo fica: a memória dele é descartada inteira. */
export function leaveExample() {
  entering = undefined
  const undo = leave
  leave = undefined
  undo?.()
}
