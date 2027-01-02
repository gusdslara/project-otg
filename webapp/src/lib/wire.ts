/**
 * Por onde todo pedido às máquinas e ao painel sai da tela. O tutorial põe um desvio aqui (features/guide/demo): o que é das máquinas de
 * exemplo é respondido nesta página, e nunca chega à rede.
 */
export type Detour = (url: string, init: RequestInit) => Promise<Response> | undefined
let detour: Detour | undefined
export const wire = (url: string, init: RequestInit = {}): Promise<Response> => detour?.(url, init) ?? fetch(url, init)
/** Liga um desvio e devolve como desligá-lo. Quando ele não responde (undefined), o pedido segue para a rede. */
export function setDetour(next: Detour) { detour = next; return () => { if (detour === next) detour = undefined } }
