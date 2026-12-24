/**
 * A conversa continua acompanhando o fim depois deste evento de rolagem?
 * Perto do fim, sim. Longe do fim, só deixa de acompanhar quem subiu para ler: o conteúdo crescer (uma imagem que
 * termina de carregar, a resposta chegando) também afasta do fim e dispara o evento, sem ninguém ter rolado.
 */
export function followsEnd(following: boolean, previousTop: number, box: { scrollTop: number; scrollHeight: number; clientHeight: number }, slack = 120): boolean {
  if (box.scrollHeight - box.scrollTop - box.clientHeight < slack) return true
  return following && box.scrollTop >= previousTop - 1
}
