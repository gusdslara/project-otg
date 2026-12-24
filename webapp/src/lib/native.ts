/** Ponte com o app Android: o console roda numa WebView e usa as credenciais que o app guarda. */
export interface OtgNative {
  session(): string
  expired(pcId: string): void
  back(): void
  openExternal(url: string): void
  haptic(kind: 'tick' | 'success' | 'error'): void
  setBadge(text: string): void
}
declare global {
  interface Window {
    OtgNative?: OtgNative
    otgBack?: () => boolean
    otgOpen?: (hash: string) => void
    otgShare?: (files: unknown) => void
  }
}
export const native = (): OtgNative | undefined => window.OtgNative
/** Um método que falte numa versão antiga do app não pode derrubar o console. */
export function tell<K extends 'expired' | 'openExternal' | 'haptic' | 'setBadge'>(method: K, value: Parameters<OtgNative[K]>[0]): boolean {
  try {
    const bridge = native() as Record<string, unknown> | undefined
    if (!bridge || typeof bridge[method] !== 'function') return false
    // A ponte da WebView exige ser chamada no próprio objeto.
    ;(bridge as unknown as Record<K, (v: unknown) => void>)[method](value)
    return true
  } catch { return false }
}
export interface NativeSession { pcs: { id: string; name: string; prefix: string; token: string }[]; theme?: string }
export function nativeSession(): NativeSession | undefined {
  try {
    const value = JSON.parse(native()!.session()) as Partial<NativeSession>
    return { pcs: (value.pcs ?? []).filter(pc => pc?.id && pc.token && /^(\/pc\/[\w.%-]+)?$/.test(pc.prefix ?? '')), theme: value.theme }
  } catch { return undefined }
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
