/**
 * O xterm cria tags <style> e escreve textContent, o que a CSP (style-src 'self') bloqueia.
 * Aqui o texto vai para uma folha construída (adoptedStyleSheets), permitida pela CSP. Só vale enquanto run() roda;
 * as mudanças seguintes do terminal usam os mesmos elementos, já preparados.
 */
export function withAdoptedStyles<T>(run: () => T): T {
  const create = document.createElement.bind(document)
  const patched = (tag: string, options?: ElementCreationOptions) => {
    if (tag.toLowerCase() !== 'style') return create(tag, options)
    // Até um <style> vazio conta como estilo inline para a CSP, então entra um elemento neutro no lugar.
    const element = create('template')
    const sheet = new CSSStyleSheet()
    let text = ''
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
    Object.defineProperty(element, 'textContent', { configurable: true, get: () => text, set(value: string) { text = value; sheet.replaceSync(value) } })
    const remove = element.remove.bind(element)
    element.remove = () => { document.adoptedStyleSheets = document.adoptedStyleSheets.filter(item => item !== sheet); remove() }
    return element
  }
  document.createElement = patched as typeof document.createElement
  try { return run() } finally { Reflect.deleteProperty(document, 'createElement') }
}
