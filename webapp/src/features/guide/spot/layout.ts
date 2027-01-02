/**
 * Onde cada legenda do destaque fica na tela larga. Só contas, sem tela: dados os alvos e o tamanho de cada legenda, acha um lugar ao lado do
 * alvo dela em que ela não cobre outro alvo, outra legenda nem o cabeçalho, e não sai da janela. Legenda e alvo ficam ligados por uma linha.
 */
export interface Box { x: number; y: number; w: number; h: number }
export interface Size { w: number; h: number }
export type Side = 'bottom' | 'top' | 'right' | 'left'
export interface Placed extends Box { side: Side; /** A linha: sai da borda do alvo e chega à borda da legenda. */ line: [number, number, number, number] }

const MARGIN = 8
export const grow = (box: Box, by: number): Box => ({ x: box.x - by, y: box.y - by, w: box.w + 2 * by, h: box.h + 2 * by })
export const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
/** O segmento passa por dentro da caixa? Serve para a linha de uma legenda não riscar outro alvo nem outra legenda. */
export function crosses([x1, y1, x2, y2]: readonly [number, number, number, number], box: Box): boolean {
  let from = 0, to = 1
  for (const [start, delta, low, high] of [[x1, x2 - x1, box.x, box.x + box.w], [y1, y2 - y1, box.y, box.y + box.h]] as const) {
    if (delta === 0) { if (start <= low || start >= high) return false; continue }
    const a = (low - start) / delta, b = (high - start) / delta
    from = Math.max(from, Math.min(a, b)); to = Math.min(to, Math.max(a, b))
    if (from >= to) return false
  }
  return true
}
const inside = (box: Box, view: Size) => box.x >= MARGIN && box.y >= MARGIN && box.x + box.w <= view.w - MARGIN && box.y + box.h <= view.h - MARGIN
const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high))

/** Por qual lado tentar primeiro: para dentro da tela. O que está numa coluna estreita encostada na borda (o menu) abre para o lado. */
function sides(target: Box, view: Size): Side[] {
  const tall = target.h >= target.w * 0.6, left = target.x + target.w / 2 < view.w * 0.22, right = target.x + target.w / 2 > view.w * 0.78
  const vertical: Side[] = target.y + target.h / 2 < view.h * 0.62 ? ['bottom', 'top'] : ['top', 'bottom']
  const horizontal: Side[] = target.x + target.w / 2 < view.w / 2 ? ['right', 'left'] : ['left', 'right']
  return (left || right) && (tall || target.w < view.w * 0.25) ? [...horizontal, ...vertical] : [...vertical, ...horizontal]
}
/** Os lugares possíveis, do mais perto para o mais longe: colada ao alvo, depois um andar acima (ou ao lado) de outra legenda, e assim por diante. */
function candidates(target: Box, size: Size, view: Size, lean: number): { box: Box; side: Side }[] {
  const list: { box: Box; side: Side }[] = []
  const along = (from: number, length: number, own: number) => {
    const middle = from + length / 2 - own / 2, start = from, end = from + length - own
    // Com um vizinho colado de um lado, a legenda se estende para o outro: as de uma fileira de botões se abrem em leque, sem uma linha cruzar a outra.
    const spots = lean > 0 ? [end, from + length - own * 0.8, middle, start] : lean < 0 ? [start, from - own * 0.2, middle, end] : [middle, start, end, from - own * 0.6, from + length - own * 0.4]
    // Num alvo comprido a legenda pode ficar em qualquer ponto da borda dele.
    for (let at = from + own + 12; at + own < from + length; at += own + 12) spots.push(at)
    return spots
  }
  for (let floor = 0; floor < 4; floor++) for (const side of sides(target, view)) {
    if (side === 'bottom' || side === 'top') {
      const gap = 14 + floor * (size.h + 10), y = side === 'bottom' ? target.y + target.h + gap : target.y - gap - size.h
      for (const x of along(target.x, target.w, size.w)) list.push({ side, box: { x: clamp(x, MARGIN, view.w - MARGIN - size.w), y, ...size } })
    } else {
      const gap = 14 + floor * 26, x = side === 'right' ? target.x + target.w + gap : target.x - gap - size.w
      for (const y of [...along(target.y, target.h, size.h), target.y - (size.h + 10) * (floor + 1), target.y + target.h + (size.h + 10) * floor + 10]) list.push({ side, box: { x, y: clamp(y, MARGIN, view.h - MARGIN - size.h), ...size } })
    }
  }
  return list
}
/** A linha mais curta entre a borda do alvo e a da legenda, pelo lado em que ela ficou. */
function link(target: Box, box: Box, side: Side): Placed['line'] {
  if (side === 'bottom' || side === 'top') {
    const x = clamp(box.x + box.w / 2, target.x + Math.min(12, target.w / 2), target.x + target.w - Math.min(12, target.w / 2)), to = clamp(x, box.x + 10, box.x + box.w - 10)
    return side === 'bottom' ? [x, target.y + target.h, to, box.y] : [x, target.y, to, box.y + box.h]
  }
  const y = clamp(box.y + box.h / 2, target.y + Math.min(12, target.h / 2), target.y + target.h - Math.min(12, target.h / 2)), to = clamp(y, box.y + 8, box.y + box.h - 8)
  return side === 'right' ? [target.x + target.w, y, box.x, to] : [target.x, y, box.x + box.w, to]
}

/**
 * Um lugar para cada legenda, na ordem dada. fixed: o que já ocupa a tela (o cabeçalho). Sem lugar livre, fica o que menos cobre: a tela é pequena
 * demais para todas, e quem chama troca para a lista (o modo do celular).
 */
export function place(targets: readonly Box[], sizes: readonly Size[], view: Size, fixed: readonly Box[] = []): { placed: Placed[]; crowded: boolean } {
  const taken: Box[] = fixed.map(box => grow(box, 6)), holes = targets.map(target => grow(target, 6))
  let crowded = false
  // Quem está colado à esquerda e à direita de cada alvo, na mesma altura.
  const beside = targets.map(target => {
    const level = targets.filter(other => other !== target && other.y < target.y + target.h && target.y < other.y + other.h)
    return { left: level.some(other => { const gap = target.x - (other.x + other.w); return gap > -4 && gap < 48 }), right: level.some(other => { const gap = other.x - (target.x + target.w); return gap > -4 && gap < 48 }) }
  })
  // Primeiro os que têm menos saída: os botões pequenos, que costumam vir juntos, e deles os das pontas. Um alvo grande tem borda de sobra para a legenda dele.
  const small = (index: number) => Math.round(targets[index]!.w * targets[index]!.h / 400) * 10 + Number(beside[index]!.left) + Number(beside[index]!.right)
  const order = targets.map((_, index) => index).sort((a, b) => small(a) - small(b))
  const placed: Placed[] = []
  for (const index of order) {
    const target = targets[index]!, size = sizes[index]!
    let best: { box: Box; side: Side; cost: number } | undefined
    const others = [...holes.filter((_, at) => at !== index), ...taken]
    for (const { box, side } of candidates(target, size, view, Number(beside[index]!.right) - Number(beside[index]!.left))) {
      const line = link(target, box, side)
      const cost = (inside(box, view) ? 0 : 1e9) + [...holes, ...taken].reduce((sum, other) => sum + overlap(box, other), 0) + others.filter(other => crosses(line, other)).length * 4000
      if (!best || cost < best.cost) best = { box, side, cost }
      if (cost === 0) break
    }
    if (!best) continue
    if (best.cost > 0) crowded = true
    taken.push(grow(best.box, 4))
    placed[index] = { ...best.box, side: best.side, line: link(target, best.box, best.side) }
  }
  return { placed, crowded }
}

/** O cabeçalho vai para o canto livre mais perto do meio de baixo; sem canto livre, para o que cobre menos. */
export function placeHead(size: Size, targets: readonly Box[], view: Size): Box {
  const xs = [(view.w - size.w) / 2, view.w - size.w - 20, 20], ys = [view.h - size.h - 20, 20, (view.h - size.h) / 2]
  let best: { box: Box; cost: number } | undefined
  for (const y of ys) for (const x of xs) {
    const box = { x, y, ...size }, cost = targets.reduce((sum, target) => sum + overlap(box, grow(target, 10)), 0)
    if (!best || cost < best.cost) best = { box, cost }
    if (cost === 0) return box
  }
  return best!.box
}
