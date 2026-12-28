// Casca: o comando em linguagem natural e os ajustes de uma máquina.
import { type Part, type Pc } from '../core'
import { type Row } from '../data'

/**
 * O que a máquina entenderia de um comando. Na máquina de verdade quem interpreta é uma IA (src/voice.ts); aqui bastam
 * palavras-chave, para cada tipo de ação poder ser testado. O que não casa com nada vira "iniciar uma conversa".
 */
export function understand(pc: Pc, spoken: unknown): Row {
  const said = String(spoken ?? '').trim(), low = said.toLowerCase()
  const pick = (pattern: RegExp) => pattern.exec(said)?.[1]?.trim() || undefined
  const project = pc.data.projects.find((p: Row) => low.includes(p.name.toLowerCase()))?.name
  const session = pc.data.sessions.find((s: Row) => low.includes(String(s.title).toLowerCase()))?.title
  const card = pick(/#(\d+)/) ?? pick(/\bcard\s+(?:de\s+|do\s+|da\s+)?(.+?)(?:\s+(?:para|pra)\s|$)/i)
  if (!/\p{L}{2}/u.test(said)) return { action: 'unknown' }
  if (/\bpend[eê]ncias?\b|precisa de mim/.test(low)) return { action: 'list_pending' }
  if (/^(crie|criar|cria|anote|anotar|novo)\b.*\bcard\b/.test(low)) return { action: 'card_create', project, text: pick(/\bcard\b\s*(?:para\s+|de\s+|com\s+)?:?\s*([\s\S]+)/i) ?? said }
  if (/^(mova|mover|move|passe|passar)\b.*\bcard\b/.test(low)) return { action: 'card_move', project, session: card, text: pick(/\b(?:para|pra)\s+(?:a\s+coluna\s+)?(.+)$/i) }
  if (/^(programe|programar|inicie|iniciar|comece|começar)\b.*\bcard\b/.test(low)) return { action: 'card_start', project, session: card }
  if (/^(diga|dizer|responda|responder|avise|mande|envie)\b.*\b(conversa|sessão)\b/.test(low)) return { action: 'message', session, text: pick(/:\s*([\s\S]+)$/) }
  if (/^(interrompa|interromper|pare|parar)\b/.test(low)) return { action: 'interrupt', session }
  if (/^(abra|abrir)\b.*\bprojeto\b/.test(low)) return { action: 'open_project', project }
  return { action: 'start', project: 'p-otg', agent: 'claude', text: said }
}

export const casca: Part = {
  host: {
    'POST command': ({ pc, body }) => understand(pc, body.text),
    'POST settings': ({ pc, body }) => {
      const set = new Set(pc.data.settings.configured)
      if (/Key$|Token$/.test(body.key)) { if (body.value) set.add(body.key); else set.delete(body.key); pc.data.settings.configured = [...set] } else pc.data.settings[body.key] = body.value
      return { ok: true }
    },
  },
}
