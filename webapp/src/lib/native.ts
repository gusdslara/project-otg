/** Ponte com o app Android: o console roda numa WebView e usa as credenciais que o app guarda. */
export interface OtgNative {
  session(): string
  expired(pcId: string): void
  back(): void
  openExternal(url: string): void
  haptic(kind: 'tick' | 'success' | 'error'): void
  setBadge(text: string): void
  /** Ditado do Android; o texto volta por window.otgDictation com o mesmo id. Falta em versões antigas do app. */
  dictate?(id: string): void
  stopDictation?(id: string): void
  /** Mantém a tela acesa enquanto alguém fala: a WebView não tem o pedido do navegador. Falta em versões antigas do app. */
  awake?(on: boolean): void
  /** Abre a página de entrada por cima do app e recebe, no lugar do computador, o endereço para onde ela volta: ele chega por window.otgReturned. Falta em versões antigas do app. */
  signIn?(url: string): void
  /** Abre os ajustes do app (avisos, som, vibração). Falta em versões antigas do app. */
  settings?(): void
}
/** unavailable: o reconhecedor do aparelho falta, não responde ou não tem português, e nada foi ouvido. */
export interface DictationEvent {
  id: string; state: 'listening' | 'partial' | 'final' | 'error' | 'unavailable'
  /** O que foi ouvido; com listening, um aviso para a tela; com error e unavailable, o motivo. */
  text?: string
  /** Este app religa o reconhecedor sozinho e só para no silêncio longo. Falta nos que encerram na primeira pausa. */
  steady?: boolean
  /** Quantas letras do começo do texto não mudam mais. */
  settled?: number
  /** Por que um final veio sem ninguém pedir: silêncio longo, app fora da frente ou o reconhecedor que não voltou (why diz o motivo). */
  ended?: 'silence' | 'away' | 'failed'
  why?: string
}
declare global {
  interface Window {
    OtgNative?: OtgNative
    otgBack?: () => boolean
    otgOpen?: (hash: string) => void
    otgShare?: (files: unknown, text?: string) => void
    otgDictation?: (event: DictationEvent) => void
    otgReturned?: (address: string) => void
    /** O app avisa que as credenciais mudaram (máquina pareada, removida ou token novo); com ela definida ele não recarrega a página. */
    otgSession?: (session: string) => void
  }
}
export const native = (): OtgNative | undefined => window.OtgNative
type Told = 'expired' | 'openExternal' | 'haptic' | 'setBadge' | 'dictate' | 'stopDictation' | 'signIn' | 'awake'
/** A ponte tem este método? Um app antigo pode não ter os mais novos. */
export const can = (method: Told) => typeof (native() as Record<string, unknown> | undefined)?.[method] === 'function'
/** Um método que falte numa versão antiga do app não pode derrubar o console. */
export function tell<K extends Told>(method: K, value: Parameters<NonNullable<OtgNative[K]>>[0]): boolean {
  try {
    if (!can(method)) return false
    // A ponte da WebView exige ser chamada no próprio objeto.
    ;(native() as unknown as Record<K, (v: unknown) => void>)[method](value)
    return true
  } catch { return false }
}
/** Do que o app manda em session(), o console só lê as máquinas. O tema que vem junto não é usado: a WebView já segue prefers-color-scheme. */
export interface NativeSession {
  pcs: { id: string; name: string; prefix: string; token: string }[]
}
export function nativeSession(): NativeSession | undefined {
  try {
    const value = JSON.parse(native()!.session()) as Partial<NativeSession>
    return { pcs: (value.pcs ?? []).filter(pc => pc?.id && pc.token && /^(\/pc\/[\w.%-]+)?$/.test(pc.prefix ?? '')) }
  } catch { return undefined }
}

const dictations = new Map<string, (event: DictationEvent) => void>()
/** Liga o ditado nativo para um id e devolve como parar de ouvir as respostas dele. */
export function onDictation(id: string, handler: (event: DictationEvent) => void): () => void {
  window.otgDictation ??= event => { if (event && typeof event.id === 'string') dictations.get(event.id)?.(event) }
  dictations.set(id, handler)
  return () => { dictations.delete(id) }
}

// Sem URL.canParse: a WebView de um Android que não se atualiza pode não ter, e a volta se perderia calada.
const stateOf = (address: string) => { try { return new URL(address).searchParams.get('state') } catch { return null } }
const signing = new Set<(address: string) => boolean>()
let unclaimed: string | undefined
/** O app trouxe o endereço de volta. Se a tela que o espera ainda não abriu, ele fica guardado até ela abrir. */
export function returned(address: string) { unclaimed = [...signing].some(take => take(address)) ? undefined : address }
/** Espera a volta da entrada aberta em `link` e devolve como parar de esperar. A de outra tentativa não serve. */
export function onReturned(link: string, handler: (address: string) => void): () => void {
  const take = (address: string) => { const state = stateOf(address); if (!state || state !== stateOf(link)) return false; handler(address); return true }
  signing.add(take)
  if (unclaimed && take(unclaimed)) unclaimed = undefined
  return () => { signing.delete(take) }
}

/** Aceita File ou {name, mime, data: base64 ou data:URL}, em lista, sozinho ou como JSON. */
export function sharedFiles(value: unknown): File[] {
  let source = value
  if (typeof source === 'string') try { source = JSON.parse(source) } catch { return [] }
  const list = Array.isArray(source) ? source : source instanceof File ? [source] : [...((source as { files?: unknown[] } | null)?.files ?? [])]
  return list.flatMap(item => {
    if (item instanceof File) return [item]
    const row = item as { name?: string; mime?: string; type?: string; data?: string } | null
    if (typeof row?.data !== 'string') return []
    try {
      const bytes = Uint8Array.from(atob(row.data.replace(/^data:[^,]*,/, '')), c => c.charCodeAt(0))
      return [new File([bytes], row.name || 'arquivo', { type: row.mime ?? row.type ?? 'application/octet-stream' })]
    } catch { return [] }
  })
}
