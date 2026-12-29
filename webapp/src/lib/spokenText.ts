// O que foi ditado há pouco. Quem envia pergunta aqui se o texto veio da voz, e a máquina avisa a IA de que é uma transcrição.
const KEPT = 40, recent: string[][] = []
const words = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) ?? []

export function rememberSpoken(text: string): void {
  const said = words(text)
  if (!said.length) return
  recent.push(said)
  if (recent.length > KEPT) recent.shift()
}
/** Ainda há fala neste texto? Corrigir uma palavra não o torna digitado; apagar quase tudo, sim. */
export function wasSpoken(text: string): boolean {
  const here = new Set(words(text))
  return recent.some(said => said.filter(word => here.has(word)).length >= Math.max(1, said.length * 0.6))
}
export const forgetSpoken = () => { recent.length = 0 }
