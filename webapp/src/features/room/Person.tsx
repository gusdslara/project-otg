import { Brand } from '@/components/Brand'
import { cn } from '@/lib/utils'
import { lookOf, type Look, type Pose } from './room'

const shade = (color: string, amount = 78) => `color-mix(in oklab, ${color} ${amount}%, black)`

/** O cabelo que fica atrás da cabeça e o que fica na frente, um par por corte. */
function Hair({ cut, color, back }: { cut: number; color: string; back?: boolean }) {
  if (back) return cut === 1 ? <path d="M47 42C44 20 55 17 64 17s20 3 17 25c-1 9 2 14 4 20-6 3-36 3-42 0 2-6 5-11 4-20Z" fill={shade(color, 88)} /> : cut === 2 ? <circle cx="64" cy="17" r="7.5" fill={color} /> : cut === 5 ? <path d="M47 38c-2 8-2 13 1 18h32c3-5 3-10 1-18Z" fill={shade(color, 88)} /> : null
  if (cut === 3) return <g fill={color}>{[[51, 33], [55, 25.5], [63, 22], [71.5, 24], [77, 31.5], [78.5, 38], [49.5, 39]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="6" />)}</g>
  if (cut === 4) return <path d="M49.5 36C50 25 56 22.5 64 22.500S78 25 78.5 36C75 30.5 70 29 64 29s-11 1.5-14.5 7Z" fill={color} />
  if (cut === 0) return <path d="M48.5 41C46 24 55 19 65 19c11 0 17 7 14.5 22-1.5-5-3-7.5-5-9-8 1.5-15 .5-19-2.5-3 2.5-5.5 6-7 11.500Z" fill={color} />
  return <path d="M48.5 42C46.5 25 55 20.5 64 20.500S81.5 25 79.5 42C77 34 73 31 66.5 28 62 32 53 33 48.5 42Z" fill={color} />
}

function Face({ look, pose }: { look: Look; pose: Pose }) {
  const down = pose === 'typing' ? 1.8 : pose === 'thinking' ? -1.2 : 0, ink = 'var(--room-ink)'
  return <>
    <path d="M59 50h10v13H59Z" fill={shade(`var(--skin-${look.skin})`, 88)} />
    <circle cx="49.5" cy="42" r="3" fill={`var(--skin-${look.skin})`} /><circle cx="78.5" cy="42" r="3" fill={`var(--skin-${look.skin})`} />
    <rect x="50" y="24" width="28" height="32" rx="14" fill={`var(--skin-${look.skin})`} />
    {pose === 'resting' ? <g fill="none" stroke={ink} strokeWidth="1.6" strokeLinecap="round"><path d="M56 42.500q2.5-2.5 5 0M67 42.500q2.5-2.5 5 0" /></g>
      : <g className="room-blink" fill={ink}><ellipse cx="58.5" cy={41.5 + down} rx="1.7" ry="2.1" /><ellipse cx="69.5" cy={41.5 + down} rx="1.7" ry="2.1" /></g>}
    {look.glasses ? <g fill="none" stroke={ink} strokeWidth="1.3"><circle cx="58.3" cy="42" r="4.7" /><circle cx="69.7" cy="42" r="4.7" /><path d="M63 41.500h2" /></g> : null}
    {pose === 'hand' ? <ellipse cx="64" cy="50" rx="2.6" ry="2" fill={ink} /> : <path d={pose === 'resting' ? 'M60 48.500q4 4 8 0' : pose === 'waiting' ? 'M61 50h6' : 'M61 49.200q3 1.8 6 0'} fill="none" stroke={ink} strokeWidth="1.5" strokeLinecap="round" />}
  </>
}

const Arm = ({ d, hand, color, skin, className }: { d: string; hand: [number, number]; color: string; skin: string; className?: string }) => <g className={className}>
  <path d={d} fill="none" stroke={color} strokeWidth="9.5" strokeLinecap="round" strokeLinejoin="round" /><circle cx={hand[0]} cy={hand[1]} r="4.8" fill={skin} /></g>
const Mug = ({ x, y }: { x: number; y: number }) => <g><path d={`M${x + 7} ${y + 2.5}h2.200a2.2 2.2 0 0 1 0 5H${x + 7}`} fill="none" stroke="var(--room-cup)" strokeWidth="1.8" /><rect x={x} y={y} width="8" height="9.5" rx="1.8" fill="var(--room-cup)" /></g>

/**
 * Uma conversa vista como alguém numa mesa, ou numa poltrona depois de terminar. Só desenho: quem o usa diz em palavras
 * quem é e o que faz. O notebook leva a marca do agente; a aparência sai do id e não muda.
 */
export function Person({ id, agent, pose, away, className }: { id: string; agent: string; pose: Pose; /** Máquina sem conexão. */ away?: boolean; className?: string }) {
  const look = lookOf(id), skin = `var(--skin-${look.skin})`, hair = `var(--hair-${look.hair})`, shirt = `var(--shirt-${look.shirt})`, sleeve = shade(shirt, 86)
  const head = <g className={pose === 'typing' ? 'room-nod' : 'room-breathe'}><Hair cut={look.cut} color={hair} back /><Face look={look} pose={pose} /><Hair cut={look.cut} color={hair} /></g>
  if (pose === 'resting') return (
    <span className={cn('relative block', className)}><svg viewBox="0 0 128 132" aria-hidden className="block w-full overflow-visible">
      <ellipse cx="64" cy="126" rx="46" ry="5" fill="var(--room-shadow)" />
      <rect x="28" y="40" width="72" height="72" rx="17" fill="var(--room-seat)" />
      <g className="room-breathe"><path d="M42 104c0-28 8-42 22-42s22 14 22 42Z" fill={shirt} /></g>{head}
      <path d="M51 106v16M77 106v16" fill="none" stroke="var(--room-trousers)" strokeWidth="11" strokeLinecap="round" /><path d="M47 125.5h7M74 125.5h7" stroke="var(--room-ink)" strokeWidth="5" strokeLinecap="round" />
      <rect x="35" y="99" width="58" height="9" rx="4.5" fill="var(--room-trousers)" />
      <rect x="18" y="74" width="18" height="46" rx="8" fill="var(--room-seat-deep)" /><rect x="92" y="74" width="18" height="46" rx="8" fill="var(--room-seat-deep)" />
      <Arm d="M46 74 42 90 54 91" hand={[56, 90.5]} color={sleeve} skin={skin} /><Arm d="M82 74 87 90 72 90" hand={[70, 89.5]} color={sleeve} skin={skin} /><Mug x={59} y={81} />
    </svg><span className="absolute left-[14%] top-[69%] grid size-[15%] place-items-center opacity-90"><Brand id={agent} className="size-full" /></span></span>
  )
  const closed = pose === 'waiting'
  return (
    <span className={cn('relative block', away && 'opacity-60 grayscale', className)}><svg viewBox="0 0 128 132" aria-hidden className="block w-full overflow-visible">
      <ellipse cx="64" cy="127" rx="60" ry="4.5" fill="var(--room-shadow)" />
      <rect x="40" y="56" width="48" height="52" rx="12" fill="var(--room-seat-deep)" />
      <g className="room-breathe"><path d="M40 104c0-29 8-42 24-42s24 13 24 42Z" fill={shirt} /><path d="M57 62.500q7 7 14 0" fill="none" stroke={sleeve} strokeWidth="2.5" strokeLinecap="round" /></g>
      {pose === 'hand' ? <Arm className="room-wave" d="M83 76 100 62 98 36" hand={[98, 31]} color={sleeve} skin={skin} /> : null}
      {head}
      {/* A mesa em perspectiva: o tampo, a borda e os pés. */}
      <path d="M14 109h7v18h-7ZM107 109h7v18h-7Z" fill="var(--room-wood-deep)" /><path d="M17 88h94l13 16H4Z" fill="var(--room-wood)" /><path d="M4 104h120v5.500a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" fill="var(--room-wood-deep)" />
      {pose === 'typing' ? <><Arm className="room-type" d="M45 76 36 90 47 95" hand={[49, 94.5]} color={sleeve} skin={skin} /><Arm className="room-type [animation-delay:-0.170s]" d="M83 76 92 90 81 95" hand={[79, 94.5]} color={sleeve} skin={skin} /></>
        : pose === 'thinking' ? <><Arm d="M45 76 35 91 48 95" hand={[50, 95]} color={sleeve} skin={skin} /><Arm d="M83 77 92 92 78 62" hand={[76, 57]} color={sleeve} skin={skin} /></>
        : pose === 'hand' ? <Arm d="M45 76 35 91 48 95" hand={[50, 95]} color={sleeve} skin={skin} />
        : <><Arm d="M45 76 34 91 58 96" hand={[62, 96]} color={sleeve} skin={skin} /><Arm d="M83 76 94 91 72 95" hand={[67, 94.5]} color={sleeve} skin={skin} /></>}
      {closed ? null : <><path d="M43 99.500h42l2.5 3h-47Z" fill="var(--room-metal-deep)" /><rect x="44" y="72" width="40" height="28" rx="3" fill="var(--room-metal)" /></>}
      {closed ? <Mug x={98} y={88} /> : look.cut % 2 ? <Mug x={99} y={88} /> : <g><path d="M104 88c-1-6-6-7-8-6 1 4 4 6 8 6Zm0 0c1-7 6-8 9-7-1 5-4 7-9 7Z" fill="var(--room-leaf)" /><path d="M99 88h10l-1.5 9h-7Z" fill="var(--room-pot)" /></g>}
    </svg>{closed ? null : <span className="absolute left-1/2 top-[65%] grid w-[14%] -translate-x-1/2 -translate-y-1/2 place-items-center"><Brand id={agent} className="size-full" /></span>}</span>
  )
}

/** Um subagente, menor, ao lado da mesa de quem o chamou. */
export function Helper({ id }: { id: string }) {
  const look = lookOf(id)
  return <svg viewBox="40 12 48 66" aria-hidden className="h-8 w-6 overflow-visible"><path d="M44 78c0-14 7-20 20-20s20 6 20 20Z" fill={`var(--shirt-${look.shirt})`} /><Hair cut={look.cut} color={`var(--hair-${look.hair})`} back /><Face look={look} pose="typing" /><Hair cut={look.cut} color={`var(--hair-${look.hair})`} /></svg>
}
