/** O pedaço do noVNC que a tela usa (docs/API.md do pacote). Ele não traz tipos. */
declare module '@novnc/novnc' {
  export default class RFB extends EventTarget {
    constructor(target: HTMLElement, channel: string | WebSocket, options?: { shared?: boolean })
    viewOnly: boolean; focusOnClick: boolean; scaleViewport: boolean; clipViewport: boolean; dragViewport: boolean; resizeSession: boolean; showDotCursor: boolean; background: string
    disconnect(): void
    focus(options?: FocusOptions): void
    blur(): void
    sendKey(keysym: number, code: string | null, down?: boolean): void
    sendCtrlAltDel(): void
    clipboardPasteFrom(text: string): void
    toDataURL(type?: string, quality?: number): string
  }
}
