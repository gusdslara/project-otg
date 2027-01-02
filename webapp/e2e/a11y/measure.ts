// Medidas de acessibilidade feitas dentro da página, sobre o que o navegador realmente desenhou (R41).
// install() é injetado pelo Playwright antes de a página carregar e deixa window.otgA11y pronto; por isso não usa nada de fora dela.
export interface Finding { rule: string; where: string; detail: string }
export interface FocusReport { stops: string[]; findings: Finding[] }
export interface Measured { findings: Finding[]; measured: number }
export interface A11y {
  /** Espera fontes, transições e animações acabarem: medir no meio de uma troca de tema daria cores que ninguém vê. */
  settled(): Promise<void>
  /** Contraste do texto (4,5:1, ou 3:1 no texto grande) e de ícones, marcas de estado e bordas de campos (3:1), com o fundo composto. */
  visual(): Measured
  /** Área de toque de cada controle, medida pelo que o ponteiro acerta (conta pseudo-elemento e rótulo). */
  targets(min: number): Measured
  /** Página ou área que rola para o lado sem ter pedido isso, e conteúdo cortado na lateral. */
  sideways(): Finding[]
  /** Começa a anotar por onde o Tab passa. */
  watchFocus(): void
  /** Quantas paradas até agora, e se o Tab já deu a volta. */
  focusState(): { count: number; cycled: boolean }
  /** O que o Tab alcançou, com o indicador de foco medido, e os controles que ficaram de fora. */
  focusReport(scope?: string): FocusReport
  /** Mede de novo o indicador de foco de cada parada (para o outro tema). */
  focusRings(): Finding[]
}
declare global { interface Window { otgA11y: A11y } }

export function install() {
  type Rgb = [number, number, number]
  type Rgba = [number, number, number, number]
  type Point = { x: number; y: number }
  const CONTROLS = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=switch], [role=checkbox], [role=radio], [role=slider]'
  const COMPOSITE = '[role=tablist], [role=menu], [role=menubar], [role=radiogroup], [role=listbox], [role=toolbar], [role=grid], [role=tree]'
  // [data-over-scroll]: flutua sobre o que rola por baixo, como o botão que leva ao fim da conversa.
  const PASSING = '[data-over-scroll], [role=menu], [role=listbox], [role=alert], [role=status], [role=tooltip], [data-radix-popper-content-wrapper]'
  const INACTIVE = ':disabled, [aria-disabled=true], [data-disabled]'

  // ---------- cor ----------
  let context: CanvasRenderingContext2D | undefined
  const parsed = new Map<string, Rgba>()
  /** Qualquer cor do CSS (oklch, color-mix já resolvido, rgb) em sRGB de 8 bits, como a tela mostra. */
  function rgba(text: string): Rgba {
    let color = parsed.get(text)
    if (color) return color
    context ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!
    context.clearRect(0, 0, 1, 1); context.fillStyle = '#000'; context.fillStyle = text; context.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data
    color = [r! / 255, g! / 255, b! / 255, a! / 255]
    parsed.set(text, color)
    return color
  }
  const over = (top: Rgba, bottom: Rgb, share = 1): Rgb => { const a = top[3] * share; return [top[0] * a + bottom[0] * (1 - a), top[1] * a + bottom[1] * (1 - a), top[2] * a + bottom[2] * (1 - a)] }
  const linear = (channel: number) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  const luminance = (c: Rgb) => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2])
  const contrast = (a: Rgb, b: Rgb) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]; return (hi + 0.05) / (lo + 0.05) }
  const hex = (c: Rgb) => '#' + c.map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('')
  const fixed = (value: number) => (Math.floor(value * 100) / 100).toFixed(2)

  // ---------- o que está na tela ----------
  const styles = new WeakMap<Element, CSSStyleDeclaration>()
  const css = (el: Element) => { let found = styles.get(el); if (!found) styles.set(el, found = getComputedStyle(el)); return found }
  const inView = (p: Point) => p.x >= 0 && p.y >= 0 && p.x < innerWidth && p.y < innerHeight
  const center = (r: DOMRect): Point => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 })
  /** Escondido de propósito (só para leitor de tela) ou recortado até sumir. */
  function clippedAway(el: Element): boolean {
    for (let node: Element | null = el; node; node = node.parentElement) {
      const cs = css(node)
      if (cs.clipPath !== 'none' && cs.position === 'absolute') return true
      if (cs.overflowX !== 'visible' && (node.clientWidth <= 2 || node.clientHeight <= 2)) return true
    }
    return false
  }
  const shown = (el: Element) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) && !clippedAway(el)
  const inactive = (el: Element) => Boolean(el.closest(INACTIVE)) || (el instanceof HTMLLabelElement && Boolean(el.control?.matches(INACTIVE)))
  function describe(el: Element): string {
    const name = (el.getAttribute('aria-label') || (el as HTMLInputElement).placeholder || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 48)
    const role = el.getAttribute('role')
    const classes = (typeof el.className === 'string' ? el.className : el.getAttribute('class') ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 8).join('.')
    return el.tagName.toLowerCase() + (role ? '[' + role + ']' : '') + (classes ? '.' + classes : '') + ' "' + name + '"'
  }

  // ---------- fundo composto ----------
  /**
   * A cor que se vê num ponto de um elemento: as camadas pintadas ali, de baixo para cima (elementsFromPoint), com a
   * transparência de cada fundo e a opacidade de cada grupo. Com ink, a tinta do texto entra por cima, dentro do grupo dele.
   * Fora da tela o ponto não pode ser sondado: valem os fundos dos ancestrais.
   */
  function layersAt(el: Element, point: Point | null): { paint(ink: Rgba | null, self?: boolean): Rgb; unknown: boolean; covered: boolean } {
    const chain: Element[] = []
    for (let node: Element | null = el; node; node = node.parentElement) chain.unshift(node)
    const stack = point && inView(point) ? document.elementsFromPoint(point.x, point.y) : null
    const at = stack ? stack.indexOf(el) : -1
    const below = at < 0 ? chain : stack!.slice(at).reverse()
    const image = (node: Element) => css(node).backgroundImage !== 'none' || /^(IMG|VIDEO|CANVAS)$/.test(node.tagName)
    // O que está por cima sem ser parente: opaco, esconde; translúcido (um véu), tinge o texto e o fundo juntos.
    const above = at > 0 ? stack!.slice(0, at).filter(top => !el.contains(top) && !top.contains(el)) : []
    const veils = above.map(top => { const color = rgba(css(top).backgroundColor); let share = color[3]; for (let node: Element | null = top; node; node = node.parentElement) share *= Number(css(node).opacity); return [color[0], color[1], color[2], share] as Rgba }).filter(color => color[3] > 0.02).reverse()
    // Atrás do véu de um diálogo modal a página está inerte: é medida nas telas em que está em uso.
    const covered = above.some(image) || veils.some(color => color[3] > 0.995) || (veils.length > 0 && modal)
    const present = new Set(below)
    const last = chain.length - 1
    // Quem não é ancestral entra no grupo do ancestral comum mais próximo, por cima do fundo dele.
    const guests = new Map<number, Element[]>()
    for (const node of below) {
      if (chain.includes(node)) continue
      let depth = last
      while (depth > 0 && !chain[depth]!.contains(node)) depth--
      guests.set(depth, [...guests.get(depth) ?? [], node])
    }
    const result = {
      unknown: false, covered,
      paint(ink: Rgba | null, self = true): Rgb {
        let unknown = false
        const layer = (node: Element, share: number, base: Rgb): Rgb => {
          const color = rgba(css(node).backgroundColor)
          let next = base
          if (color[3] > 0) { next = over(color, base, share); if (color[3] * share > 0.995) unknown = false }
          if (image(node)) unknown = true
          return next
        }
        const shareUpTo = (node: Element, group: Element) => { let share = 1; for (let n: Element | null = node; n && n !== group; n = n.parentElement) share *= Number(css(n).opacity); return share }
        const paint = (depth: number, backdrop: Rgb): Rgb => {
          const node = chain[depth]!
          let color = backdrop
          if (present.has(node) && (self || depth < last)) color = layer(node, 1, color)
          for (const guest of guests.get(depth) ?? []) color = layer(guest, shareUpTo(guest, node), color)
          if (depth < last) color = paint(depth + 1, color)
          else if (ink) color = over(ink, color)
          const opacity = Number(css(node).opacity)
          return opacity >= 1 ? color : over([color[0], color[1], color[2], opacity], backdrop)
        }
        let rgb = paint(0, [1, 1, 1])
        for (const veil of veils) rgb = over(veil, rgb)
        result.unknown = unknown
        return rgb
      },
    }
    return result
  }
  const seen = (el: Element, point: Point | null, ink: Rgba | null, self = true) => { const layers = layersAt(el, point), rgb = layers.paint(ink, self); return { rgb, unknown: layers.unknown, covered: layers.covered } }
  /** elementsFromPoint ignora o que tem pointer-events: none; durante a medida de cor tudo volta a contar. */
  function everyLayer<T>(work: () => T): T {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync('*, *::before, *::after { pointer-events: auto !important }')
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
    try { return work() } finally { document.adoptedStyleSheets = document.adoptedStyleSheets.filter(item => item !== sheet) }
  }

  /** Medir rola a página para alcançar cada controle; no fim tudo volta ao lugar (um menu aberto acompanha quem o abriu). */
  function keepScroll<T>(work: () => T): T {
    const places = [...document.querySelectorAll('*')].filter(el => el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth).map(el => [el, el.scrollTop, el.scrollLeft] as const)
    try { return work() } finally { for (const [el, top, left] of places) if (el.scrollTop !== top || el.scrollLeft !== left) el.scrollTo({ top, left, behavior: 'instant' }) }
  }

  // ---------- contraste ----------
  /** Um diálogo modal aberto tira o ponteiro do resto da página (a Radix põe pointer-events: none no body). */
  let modal = false
  function visual(): Measured {
    modal = getComputedStyle(document.body).pointerEvents === 'none'
    return everyLayer(() => {
      const findings: Finding[] = []
      let measured = 0
      const fail = (rule: string, el: Element, detail: string) => findings.push({ rule, where: describe(el), detail })
      const judge = (rule: string, el: Element, point: Point, ink: Rgba, need: number, note = '') => {
        const layers = layersAt(el, point)
        if (layers.covered) return
        measured++
        const back = layers.paint(null), unknown = layers.unknown, front = layers.paint(ink)
        const ratio = contrast(front, back)
        if (unknown) fail(rule + ': fundo com imagem', el, hex(front) + note)
        else if (ratio < need) fail(rule, el, fixed(ratio) + ':1 (pede ' + need + ':1) ' + hex(front) + ' sobre ' + hex(back) + note)
      }
      /** O limite de um controle: a borda mais forte de qualquer lado (um sublinhado serve) ou o preenchimento, contra o que está em volta. */
      const edgeOf = (el: Element) => {
        const cs = css(el), point = center(el.getBoundingClientRect())
        const layers = layersAt(el, point)
        const outside = { rgb: layers.paint(null, false), covered: layers.covered }, fill = { rgb: layers.paint(null) }
        let border = 1, plain = rgba(cs.backgroundColor)[3] === 0
        for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) {
          if (!(parseFloat(cs[('border' + side + 'Width') as 'borderTopWidth']) > 0) || cs[('border' + side + 'Style') as 'borderTopStyle'] === 'none') continue
          const color = rgba(cs[('border' + side + 'Color') as 'borderTopColor'])
          if (color[3] > 0) plain = false
          border = Math.max(border, contrast(over(color, outside.rgb), outside.rgb))
        }
        return { ratio: Math.max(border, contrast(fill.rgb, outside.rgb)), outside: outside.rgb, fill: fill.rgb, covered: outside.covered, plain }
      }
      const largeText = (cs: CSSStyleDeclaration) => { const size = parseFloat(cs.fontSize); return size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700) }

      // Texto: um nó por elemento basta, o estilo é o mesmo.
      const done = new Set<Element>()
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      const range = document.createRange()
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = node.parentElement
        if (!el || done.has(el) || !node.nodeValue!.trim() || el.closest('script, style, noscript, option, svg')) continue
        done.add(el)
        if (!shown(el) || inactive(el)) continue
        range.selectNodeContents(node)
        const box = [...range.getClientRects()].find(rect => rect.width > 1 && rect.height > 1)
        if (!box) continue
        const cs = css(el)
        judge('texto', el, center(box), rgba(cs.webkitTextFillColor && cs.webkitTextFillColor !== cs.color ? cs.webkitTextFillColor : cs.color), largeText(cs) ? 3 : 4.5, ' · ' + Math.round(parseFloat(cs.fontSize) * 10) / 10 + 'px/' + cs.fontWeight)
      }
      // Campos: o valor digitado, o texto de exemplo e a borda que diz onde o campo está.
      for (const el of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select')) {
        if (/^(hidden|checkbox|radio|file|range|color)$/.test(el.type) || !shown(el) || inactive(el)) continue
        const box = el.getBoundingClientRect(), cs = css(el)
        if (box.width <= 2 || box.height <= 2) continue
        const point = center(box)
        judge('texto de campo', el, point, rgba(cs.color), 4.5)
        if ('placeholder' in el && el.placeholder && !el.value) judge('texto de exemplo', el, point, rgba(getComputedStyle(el, '::placeholder').color), 4.5)
        // Campo sem borda nem fundo próprios (o da mensagem): quem desenha o limite é a moldura em volta dele.
        let frame: Element = el
        for (let up = 0; up < 3 && frame.parentElement && edgeOf(frame).plain; up++) frame = frame.parentElement
        const edge = edgeOf(frame)
        if (edge.covered) continue
        measured++
        if (edge.ratio < 3) fail('borda de campo', el, fixed(edge.ratio) + ':1 (pede 3:1) sobre ' + hex(edge.outside))
      }
      // Ícones.
      for (const el of document.querySelectorAll('svg')) {
        if (el.parentElement?.closest('svg') || !shown(el) || inactive(el)) continue
        const box = el.getBoundingClientRect()
        if (box.width <= 2 || box.height <= 2) continue
        // Um desenho com mais de uma tinta (o anel de progresso tem trilho e arco) vale pela mais forte.
        const paintOf = (style: CSSStyleDeclaration) => style.stroke !== 'none' && parseFloat(style.strokeWidth) > 0 ? style.stroke : style.fill !== 'none' ? style.fill : ''
        const paints = new Set([...el.querySelectorAll('path, circle, rect, line, polyline, polygon, ellipse')].map(shape => paintOf(css(shape))).filter(paint => /^(rgb|oklch|oklab|color|lab|lch|hsl|#)/.test(paint)))
        if (!paints.size) continue
        const point = center(box)
        let best = rgba([...paints][0]!)
        if (paints.size > 1) { const layers = layersAt(el, point), back = layers.paint(null); best = [...paints].map(paint => rgba(paint)).sort((a, b) => contrast(layers.paint(b), back) - contrast(layers.paint(a), back))[0]! }
        judge('ícone', el, point, best, 3)
      }
      // Marcas de estado sem texto (ponto colorido, trilho): a cor do próprio elemento contra o que está atrás dele.
      for (const el of document.querySelectorAll('[data-tone], [role=switch], [role=progressbar]')) {
        if (el instanceof SVGElement || el.textContent?.trim() || el.querySelector('svg') || !shown(el) || inactive(el)) continue
        const box = el.getBoundingClientRect()
        if (box.width <= 2 || box.height <= 2) continue
        const edge = edgeOf(el)
        if (edge.covered) continue
        measured++
        const part = el.firstElementChild
        // Numa barra de progresso o que informa é a parte cheia contra o trilho; num interruptor, o botão contra o trilho.
        if (el.getAttribute('role') === 'progressbar') {
          if (!part || part.getBoundingClientRect().width <= 2) continue
          // Um menu aberto pode cobrir só a parte cheia: ali a cor medida seria a dele.
          const middle = part.getBoundingClientRect(), top = document.elementFromPoint(middle.x + middle.width / 2, middle.y + middle.height / 2)
          if (top && !el.contains(top) && !top.contains(el)) continue
          const full = contrast(seen(part, center(part.getBoundingClientRect()), null).rgb, edge.fill)
          if (full < 3) fail('marca de estado', el, 'parte cheia da barra ' + fixed(full) + ':1 contra o trilho (pede 3:1)')
          continue
        }
        if (edge.ratio < 3) fail('marca de estado', el, fixed(edge.ratio) + ':1 (pede 3:1) ' + hex(edge.fill) + ' sobre ' + hex(edge.outside))
        if (el.getAttribute('role') === 'switch' && part) { const knob = contrast(seen(part, center(part.getBoundingClientRect()), null).rgb, edge.fill); if (knob < 3) fail('marca de estado', el, 'botão do interruptor ' + fixed(knob) + ':1 contra o trilho (pede 3:1)') }
      }
      return { findings, measured }
    })
  }

  // ---------- alvos de toque ----------
  /** Link ou ação no meio de uma frase: a exceção "inline" do critério de tamanho de alvo. */
  function inSentence(el: Element): boolean {
    for (let node: Element = el; css(node).display.startsWith('inline') && node.parentElement; node = node.parentElement) {
      for (const sibling of node.parentElement.childNodes) if (sibling !== node && sibling.nodeType === Node.TEXT_NODE && sibling.nodeValue!.trim().length > 1) return true
    }
    return false
  }
  const owns = (el: Element, hit: Element | null) => Boolean(hit) && (el === hit || el.contains(hit) || hit!.closest('label')?.control === el || Boolean((el as HTMLInputElement).labels && [...(el as HTMLInputElement).labels!].some(label => label.contains(hit))))
  /** A parte da tela em que o elemento rola: perto da borda dela a barra de baixo cobre a sonda, e rolar resolve. */
  function scroller(el: Element): { top: number; bottom: number } {
    for (let node = el.parentElement; node; node = node.parentElement) if (/auto|scroll/.test(css(node).overflowY) && node.scrollHeight > node.clientHeight + 1) { const box = node.getBoundingClientRect(); return { top: Math.max(0, box.top), bottom: Math.min(innerHeight, box.bottom) } }
    return { top: 0, bottom: innerHeight }
  }
  const targets = (min: number) => keepScroll(() => targetsIn(min))
  function targetsIn(min: number): Measured {
    const findings: Finding[] = []
    let measured = 0
    for (const el of document.querySelectorAll<HTMLElement>(CONTROLS)) {
      if (!shown(el) || inactive(el) || el.closest('svg')) continue
      if (el.getBoundingClientRect().width <= 2 && !(el as HTMLInputElement).labels?.length) continue
      // Rolar custa um layout: só para o que não está inteiro à vista com folga para a sonda.
      let box = el.getBoundingClientRect()
      const frame = scroller(el)
      if (box.top < frame.top + min || box.left < min || box.bottom > frame.bottom - min || box.right > innerWidth - min) { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); box = el.getBoundingClientRect() }
      const middle = center(box)
      if (!inView(middle) || !owns(el, document.elementFromPoint(middle.x, middle.y))) continue
      if (inSentence(el)) continue
      measured++
      // Até onde o toque ainda acerta este controle, em cada direção, a partir do centro.
      const reach = (dx: number, dy: number) => {
        let low = 0, high = min
        const hit = (d: number) => owns(el, document.elementFromPoint(middle.x + dx * d, middle.y + dy * d))
        if (hit(high)) return high
        while (high - low > 0.5) { const mid = (low + high) / 2; if (hit(mid)) low = mid; else high = mid }
        return low
      }
      const spans = [reach(-1, 0), reach(1, 0), reach(0, -1), reach(0, 1)] as const
      let width = Math.min(min, spans[0] + spans[1]), height = Math.min(min, spans[2] + spans[3])
      // Uma camada passageira (aviso, menu aberto) ou a borda de uma área de rolagem pode cobrir parte do controle: aí vale
      // a caixa dele. Outro controle por cima (a área de toque ampliada do vizinho) é defeito e fica na conta.
      const cover = (dx: number, dy: number, span: number) => {
        if (span >= min / 2) return null
        const x = middle.x + dx * (span + 2), y = middle.y + dy * (span + 2)
        if (x < box.left || x > box.right || y < box.top || y > box.bottom) return null
        return document.elementFromPoint(x, y)
      }
      const covers = [cover(-1, 0, spans[0]), cover(1, 0, spans[1]), cover(0, -1, spans[2]), cover(0, 1, spans[3])]
      // Um menu aberto ou um aviso por cima, dentro ou fora da caixa: não dá para julgar o alvo agora (ele é medido nas telas em que nada o cobre).
      const beyond = ([[-1, 0], [1, 0], [0, -1], [0, 1]] as const).map(([dx, dy], side) => spans[side]! >= min / 2 ? null : document.elementFromPoint(middle.x + dx * (spans[side]! + 2), middle.y + dy * (spans[side]! + 2)))
      if (beyond.some(other => { const layer = other?.closest(PASSING); return Boolean(layer && !layer.contains(el)) })) { measured--; continue }
      const rival = covers.map(other => other?.closest(CONTROLS + ', [role=separator]')).find(other => other && other !== el && !other.contains(el))
      if (!rival) {
        if (covers[0] || covers[1]) width = Math.min(min, box.width)
        if (covers[2] || covers[3]) height = Math.min(min, box.height)
      }
      const taker = () => rival ? ', encoberto por ' + describe(rival).slice(0, 90) : ''
      // Com o mouse (24 px) vale a exceção de espaçamento: o alvo pode ser menor se um círculo de 24 px no centro dele não toca outro controle.
      const near = (hit: Element | null) => { const other = hit?.closest(CONTROLS); return Boolean(other && other !== el && !other.contains(el) && !el.contains(other)) }
      if (min <= 24 && ![0, 45, 90, 135, 180, 225, 270, 315].some(angle => near(document.elementFromPoint(middle.x + Math.cos(angle * Math.PI / 180) * min / 2, middle.y + Math.sin(angle * Math.PI / 180) * min / 2)))) continue
      // A busca para a meio pixel de cada lado.
      if (width < min - 1.5 || height < min - 1.5) findings.push({ rule: 'alvo', where: describe(el), detail: Math.round(width) + 'x' + Math.round(height) + ' px de toque (pede ' + min + 'x' + min + '), caixa ' + Math.round(box.width) + 'x' + Math.round(box.height) + taker() })
    }
    return { findings, measured }
  }

  // ---------- rolagem lateral ----------
  function sideways(): Finding[] {
    const findings: Finding[] = []
    const asked = (el: Element) => /(^|\s)(overflow-x-auto|overflow-x-scroll|overflow-auto|overflow-scroll)(\s|$)/.test(el.getAttribute('class') ?? '') || el.tagName === 'PRE' || Boolean(el.closest('.xterm'))
    const page = document.documentElement
    if (Math.max(page.scrollWidth, document.body.scrollWidth) > innerWidth + 1) findings.push({ rule: 'rolagem lateral', where: 'página', detail: Math.max(page.scrollWidth, document.body.scrollWidth) + ' > ' + innerWidth })
    for (const el of document.body.querySelectorAll('*')) {
      if (el instanceof SVGElement && el.tagName !== 'svg') continue
      if (!shown(el)) continue
      const cs = css(el)
      if (/auto|scroll/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1 && !asked(el)) findings.push({ rule: 'rolagem lateral', where: describe(el), detail: el.scrollWidth + ' > ' + el.clientWidth })
      const box = el.getBoundingClientRect()
      if (box.width <= 2 || box.height <= 2 || (box.right <= innerWidth + 1 && box.left >= -1)) continue
      // Dentro de uma área que rola para o lado de propósito, ou já recortado por um ancestral, não é corte da tela.
      let fine = false
      for (let node = el.parentElement; node && !fine; node = node.parentElement) {
        const outer = node.getBoundingClientRect(), style = css(node)
        if (style.overflowX !== 'visible' && outer.right <= innerWidth + 1 && outer.left >= -1) fine = asked(node) || style.overflowX === 'hidden' || style.overflowX === 'clip'
      }
      if (!fine) findings.push({ rule: 'cortado na lateral', where: describe(el), detail: Math.round(box.left) + '..' + Math.round(box.right) + ' numa tela de ' + innerWidth })
    }
    return findings
  }

  // ---------- teclado ----------
  let stops: HTMLElement[] = []
  let rings: Finding[] = []
  let before: HTMLElement[] = []
  let cycled = false
  let watching = false
  /** O indicador de foco existe, tem pelo menos 2 px e contrasta 3:1 com o que está em volta. */
  function ring(el: HTMLElement): Finding | null {
    if (!el.matches(':focus-visible')) return { rule: 'foco sem indicador', where: describe(el), detail: 'o navegador não trata como foco de teclado' }
    // O contorno pode estar no próprio controle ou na moldura que o contém (o campo de mensagem acende a moldura inteira).
    let color: Rgba | undefined, inside = false, marked: HTMLElement = el
    for (let node: HTMLElement | null = el, up = 0; node && up < 7 && !color; node = node.parentElement, up++) {
      if (up && !node.matches(':focus-within')) break
      const cs = getComputedStyle(node)
      // O contorno de um elemento transparente (a área de digitação escondida de um terminal) também não aparece.
      if (Number(cs.opacity) === 0) continue
      if (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 1.5) { color = rgba(cs.outlineColor); inside = parseFloat(cs.outlineOffset) < 0 }
      else for (const part of cs.boxShadow === 'none' ? [] : cs.boxShadow.split(/,(?![^(]*\))/)) {
        const lengths = part.replace(/(rgba?|oklch|oklab|color|hsla?|lab|lch)\([^)]*\)/, '').trim().split(/\s+/).map(parseFloat)
        const tint = rgba(/(rgba?|oklch|oklab|color|hsla?|lab|lch)\([^)]*\)|#[0-9a-f]+/i.exec(part)?.[0] ?? 'transparent')
        if ((lengths[3] ?? 0) >= 1.5 && tint[3] > 0) { color = tint; inside = /inset/.test(part); break }
      }
      if (color) marked = node
    }
    if (!color || color[3] === 0) return { rule: 'foco sem indicador', where: describe(el), detail: 'sem contorno nem anel ao receber o foco pelo teclado' }
    // O anel fica por fora (sobre o fundo dos ancestrais) ou por dentro (sobre o fundo do próprio controle).
    const around = seen(marked, null, null, inside).rgb
    const ratio = contrast(over(color, around), around)
    return ratio < 3 ? { rule: 'foco pouco visível', where: describe(el), detail: fixed(ratio) + ':1 (pede 3:1) ' + hex(over(color, around)) + ' sobre ' + hex(around) } : null
  }
  function watchFocus() {
    stops = []; rings = []; cycled = false
    // Só conta como fora do teclado o que já estava na tela antes do percurso (rolar faz surgir o botão de voltar ao fim, por exemplo).
    before = [...document.querySelectorAll<HTMLElement>(CONTROLS)].filter(el => shown(el) && !inactive(el))
    // Fora de uma camada o percurso começa do início da página; dentro dela, de onde o foco já está.
    const active = document.activeElement
    if (active instanceof HTMLElement && active !== document.body) { if (!active.closest('[role=dialog], [role=menu]')) active.blur(); else if (active.matches(CONTROLS)) stops.push(active) }
    if (watching) return
    watching = true
    document.addEventListener('focusin', event => {
      const el = event.target
      if (!(el instanceof HTMLElement)) return
      // O foco posto de novo no mesmo elemento (o Tab que aceita uma sugestão no campo) não é uma volta completa.
      if (el === stops.at(-1)) return
      if (stops.includes(el)) { cycled = true; return }
      // O contêiner de um diálogo recebe o foco ao abrir, mas não é uma parada do Tab.
      if (el.matches('[role=dialog], main, body')) return
      const stop = () => { stops.push(el); const found = ring(el); if (found) rings.push(found) }
      // Um grupo de opções pode só repassar o foco à opção marcada, no mesmo evento: é uma parada apenas se ficar com ele.
      if (el.matches('[role=radiogroup]')) setTimeout(() => { if (document.activeElement === el && !stops.includes(el)) stop() })
      else stop()
    }, true)
  }
  const focusReport = (scope?: string) => keepScroll(() => focusReportIn(scope))
  function focusReportIn(scope?: string): FocusReport {
    const findings = [...rings]
    const reached = new Set(stops)
    // Quem recebe o foco não pode ficar inteiro atrás de outra coisa (um painel por cima, uma barra fixa).
    const last = document.activeElement
    // Com um diálogo aberto por cima de outro, o Tab circula no de cima: os controles do de baixo não são desta camada.
    const top = scope ? last?.closest('[role=dialog]') : null
    for (const el of stops) {
      if (!el.isConnected) continue
      el.focus()
      const box = el.getBoundingClientRect()
      if (document.activeElement !== el || box.width <= 2 || box.height <= 2) continue
      // Quem não recebe o ponteiro (um botão desativado que mantém o foco) não tem como ser sondado.
      if (getComputedStyle(el).pointerEvents === 'none' && el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      const probes: Point[] = [center(box), { x: box.left + 2, y: box.top + 2 }, { x: box.right - 2, y: box.bottom - 2 }, { x: box.left + 2, y: box.bottom - 2 }, { x: box.right - 2, y: box.top + 2 }]
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !el.matches('textarea, input')) findings.push({ rule: 'foco invisível', where: describe(el), detail: 'recebe o foco pelo teclado mas não aparece (opacidade zero)' })
      else if (!probes.some(p => inView(p) && owns(el, document.elementFromPoint(p.x, p.y)))) findings.push({ rule: 'foco encoberto', where: describe(el), detail: 'recebe o foco pelo teclado mas está atrás de outra camada ou fora da tela' })
    }
    if (last instanceof HTMLElement && last.isConnected) last.focus()
    for (const el of document.querySelectorAll<HTMLElement>('[tabindex]')) if (el.tabIndex > 0) findings.push({ rule: 'ordem do teclado', where: describe(el), detail: 'tabindex positivo tira o foco da ordem da tela' })
    for (const el of before) {
      if (reached.has(el) || !el.isConnected || !shown(el) || inactive(el) || (scope && !el.closest(scope)) || (top && el.closest('[role=dialog]') && el.closest('[role=dialog]') !== top)) continue
      const box = el.getBoundingClientRect()
      if (box.width <= 2 || box.height <= 2) { if (!(el instanceof HTMLInputElement && el.type === 'file')) continue }
      // Só conta o que o ponteiro alcança agora: o que está atrás de um diálogo não é desta camada.
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
      const middle = center(el.getBoundingClientRect())
      if (box.width > 2 && (!inView(middle) || !owns(el, document.elementFromPoint(middle.x, middle.y)))) continue
      // Grupos com foco único (abas, menus, listas): as setas levam aos outros itens.
      const group = el.closest(COMPOSITE)
      if (group && [...reached].some(stop => group.contains(stop) || stop.getAttribute('aria-controls') === group.id || stop.getAttribute('role') === 'combobox')) continue
      if (el instanceof HTMLInputElement && el.type === 'radio' && [...reached].some(stop => stop instanceof HTMLInputElement && stop.type === 'radio' && stop.name === el.name)) continue
      // Um campo de arquivo escondido vale pelo botão que o abre.
      if (el instanceof HTMLInputElement && el.type === 'file' && box.width <= 2) continue
      findings.push({ rule: 'fora do teclado', where: describe(el), detail: 'o Tab não chega e não há grupo com setas' })
    }
    return { stops: stops.map(describe), findings }
  }
  /** Põe o foco de volta em cada parada e mede o indicador (para o outro tema). Depois de um Tab de verdade o navegador trata o foco por script como foco de teclado. */
  function focusRings(): Finding[] {
    const last = document.activeElement
    const findings: Finding[] = []
    for (const el of stops) {
      if (!el.isConnected) continue
      el.focus({ preventScroll: true })
      if (document.activeElement !== el) continue
      const found = ring(el)
      if (found) findings.push(found)
    }
    if (last instanceof HTMLElement && last.isConnected) last.focus({ preventScroll: true })
    return findings
  }
  async function settled() {
    await document.fonts.ready
    // Uma imagem que ainda carrega muda a altura da conversa depois da medida começar.
    const loading = [...document.images].filter(image => !image.complete && image.loading !== 'lazy')
    await Promise.all(loading.map(image => new Promise(resolve => { image.addEventListener('load', resolve, { once: true }); image.addEventListener('error', resolve, { once: true }); setTimeout(resolve, 3000) })))
    for (let frame = 0; frame < 2; frame++) await new Promise(resolve => requestAnimationFrame(resolve))
  }
  // A medida olha o estado final de cada tema. Sem isto, a troca de tema passaria por transições de cor em cascata
  // (cada nível da árvore começa a sua um quadro depois do pai) e a medida pegaria cores que ninguém vê.
  const still = new CSSStyleSheet()
  still.replaceSync('*, *::before, *::after { transition: none !important }')
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, still]
  window.otgA11y = { settled, visual, targets, sideways, watchFocus, focusState: () => ({ count: stops.length, cycled }), focusReport, focusRings }
}
