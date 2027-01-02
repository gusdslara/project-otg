/**
 * Por onde todo pedido às máquinas e ao painel sai da tela. O tutorial põe um desvio aqui (features/guide/demo): o que é das máquinas de
 * exemplo é respondido nesta página, e nunca chega à rede.
 */
/** A credencial das máquinas de exemplo do tutorial. Nenhum servidor a conhece, e ela nunca sai desta página: sem desvio que a responda, o pedido é cancelado aqui. */
export const EXAMPLE_TOKEN = 'exemplo-do-tutorial'
export type Detour = (url: string, init: RequestInit) => Promise<Response> | undefined
let detour: Detour | undefined
export function wire(url: string, init: RequestInit = {}): Promise<Response> {
  const answered = detour?.(url, init)
  if (answered) return answered
  // Um pedido atrasado do exemplo (nova tentativa, reconexão) depois que o tutorial acabou: morre aqui, como um pedido cancelado.
  if (new Headers(init.headers).get('Authorization') === 'Bearer ' + EXAMPLE_TOKEN) return Promise.reject(new DOMException('O tutorial acabou: este pedido era do exemplo.', 'AbortError'))
  return fetch(url, init)
}
/** Liga um desvio e devolve como desligá-lo. Quando ele não responde (undefined), o pedido segue para a rede. */
export function setDetour(next: Detour) { detour = next; return () => { if (detour === next) detour = undefined } }
