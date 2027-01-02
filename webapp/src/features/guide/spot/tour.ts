import { createStore } from '@/lib/store'
import { enterExample, leaveExample, oneMachine } from '../demo/mode'
import { setStage, tour } from '../stage'
import { screenOf } from './screens'

/**
 * Liga o destaque ao curso pelo ponto previsto em stage.ts: "mostrar na tela" de um passo cuja tela tem destaque (screens.ts) troca a tela para
 * os dados de exemplo e abre o destaque (SpotHost). Um passo de outra tela continua com o cartão de antes, sobre os dados de verdade.
 * O exemplo vale enquanto o destaque vai de tela em tela, e acaba junto com ele.
 */
let leaving: ReturnType<typeof setTimeout> | undefined
/** De onde a pessoa veio, para voltar ao mesmo lugar do curso ao sair. */
export const origin = createStore('/tutorial')
/** Saiu do destaque agora: a página do curso devolve o foco ao botão que o abriu. */
export const returned = createStore(false)

setStage({
  show(step) {
    clearTimeout(leaving)
    if (!screenOf(step.route)) { leaveExample(); return }
    void enterExample().then(() => oneMachine(screenOf(step.route)?.id === 'painel'))
  },
  // Entre uma tela e a próxima o palco é desfeito e refeito em seguida: o exemplo só acaba se ninguém o pedir de novo.
  hide() {
    // Antes do primeiro passo o endereço ainda é o de onde a pessoa veio.
    if (!tour.get().step) origin.set(location.hash.slice(1) || '/tutorial')
    clearTimeout(leaving); leaving = setTimeout(leaveExample, 0)
  },
})
