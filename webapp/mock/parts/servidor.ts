// Servidor: o que não tem tela própria. Sem chaves de push no simulador, o console avisa só enquanto está aberto.
import { Fail, type Part } from '../core'

export const servidor: Part = {
  relay: {
    'GET push': () => { throw new Fail(404, 'Os avisos do navegador não estão configurados.') },
    'POST push': () => { throw new Fail(404, 'Os avisos do navegador não estão configurados.') },
  },
}
