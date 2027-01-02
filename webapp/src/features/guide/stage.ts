import { createStore } from '@/lib/store'
import type { Step } from './course'

/**
 * O único lugar em que o tutorial toca nas telas de verdade. "Mostrar na tela" chama show() do palco ligado aqui.
 *
 * O palco que vem de fábrica só abre a tela do passo e deixa um cartão embaixo com o texto dele (TourCard). Para trocá-lo por um holofote,
 * com dados de exemplo:
 *
 *   setStage({ show: step => …, hide: () => … })
 *
 * step.target é o data-tutorial="..." do elemento (find(step) o acha, se estiver à vista) e step.demo diz qual exemplo pôr na tela.
 * hide() desfaz tudo: é chamado ao trocar de passo, ao fechar o cartão e ao sair do tutorial.
 */
export interface Stage { show(step: Step): void; hide(): void }

const plain: Stage = { show() {}, hide() {} }
let stage = plain
/** Liga um palco e devolve a função que volta ao de fábrica. */
export function setStage(next: Stage) { stage.hide(); stage = next; const { step } = tour.get(); if (step) next.show(step); return () => { if (stage === next) { next.hide(); stage = plain } } }
/** O elemento de que o passo fala, se está na tela agora: a barra lateral e a de baixo têm o mesmo nome, e só uma aparece. */
export const find = (step: Pick<Step, 'target'>): HTMLElement | undefined => step.target ? [...document.querySelectorAll<HTMLElement>(`[data-tutorial~="${step.target}"]`)].find(node => node.getClientRects().length > 0) : undefined

/** O passo que está sendo mostrado por cima das telas; nenhum, com o tutorial fechado ou na página dele. */
export const tour = createStore<{ step?: Step }>({})
export function showStep(step: Step) { stage.hide(); tour.set({ step }); location.hash = '#' + step.route; stage.show(step) }
export function endTour() { stage.hide(); tour.set({}) }
