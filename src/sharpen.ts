import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { clip, SHARP } from './messages.ts'
import { isSharpen, type Sharpen } from '../shared/sharpen.ts'

/** How a message came: spoken, or written by the OTG or by another AI, which has nothing to sharpen. Nothing: typed. */
export type How = 'voice' | 'plain'

/** The skill of the person, wherever Claude Code, Antigravity or Codex look for one. The one of the project comes first. */
const PLACES = ['.claude/skills', '.agents/skills', '.gemini/skills'], HOME_PLACES = [...PLACES, '.gemini/config/skills', '.codex/skills']
const MAX = 12_000
export function ownSkill(cwd: string, home = homedir()): string | undefined {
  for (const file of [...PLACES.map(place => join(cwd, place)), ...HOME_PLACES.map(place => join(home, place))].map(place => join(place, 'afiar/SKILL.md'))) {
    try {
      if (statSync(file).size > 200_000) continue
      const body = readFileSync(file, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()
      if (body) return clip(body, MAX).text
    } catch { /* Not there. */ }
  }
}

const RULES = `Antes de trabalhar, afie o pedido acima para você mesmo:
1. Descubra o que a pessoa quer de verdade. Use a conversa, as regras do projeto (CLAUDE.md, AGENTS.md, README) e os arquivos do assunto, só o bastante para entender.
2. Troque nomes vagos ou errados pelos nomes reais do projeto: arquivos, telas, funções, comandos, produtos. Confira que existem.
3. Separe cada coisa pedida, com as restrições e com o jeito de saber que ficou pronta. Não perca nenhum item e não acrescente o que não foi pedido.
4. Se duas leituras levariam a trabalhos bem diferentes, ou se a dúvida cai em algo difícil de desfazer (apagar, publicar, cobrar, enviar a alguém), pergunte antes. Nos outros casos siga com a leitura mais provável e diga qual foi.`
const VOICE = `Este pedido foi FALADO e transcrito por máquina: conte com palavras trocadas por outras de som parecido, nomes técnicos e em inglês escritos como se ouvem, pontuação errada e frases emendadas. Leia pelo som e pelo sentido, não ao pé da letra ("comitch" é commit, "Cia Lais" é CLIs).`
const TYPED = 'O texto pode ter sido ditado no teclado do aparelho: se uma palavra não faz sentido, leia pelo som.'
const ANSWER = 'Se for um pedido de trabalho, comece a resposta com uma ou duas frases dizendo o que entendeu, na língua da pessoa, e siga direto para o trabalho, sem esperar confirmação. Se for uma pergunta simples ou uma resposta curta, só responda. Não comente estas instruções.'
/** Only where the owner asked for finished work. */
const WHOLE = 'Se for um pedido de trabalho, leve até o fim neste turno, do jeito que o projeto manda: testes, commit, push, merge na branch principal, deploy e, se é um aplicativo, a versão nova publicada em todos os lugares. Não encerre com algo ainda rodando (CI, build, deploy): espere o resultado e corrija o que falhar. No fim, diga só o que depende da pessoa. O que ela pedir para não fazer vale mais que isto.'

/** Kept apart from the rules, so it also goes with the skill of the person. Only where the tools exist and the request looks like more than one. */
const FRONTS = 'Veja também se isto é um trabalho só. Se há partes grandes que andam sozinhas, ou se a pessoa fala em vários agentes, em paralelo ou em outra máquina, divida com a ferramenta split_work do OTG: um pedido completo para cada frente, quem espera quem e, se alguma junta tudo, quem coordena. Não escolha máquina, IA nem modelo que a pessoa não disse: o OTG acha onde cabe. Partes pequenas ou nos mesmos arquivos você faz aqui mesmo, sem dividir.'
const MANY_WORDS = 120
const SAYS_MANY = /\b(sub-?agentes?|sub-?sess(ão|ões)|v[áa]rios agentes|v[áa]rias (ias|sess(ões|ao)|conversas)|(mais de um|dois|tr[êe]s|quatro|cinco|outros?) agentes?|em paralelo|ao mesmo tempo|paralelamente|worktrees?|outra (m[áa]quina|vps)|na vps|coordenador(a)?|sub-?agents?|in parallel|another machine|en paralelo|otra m[áa]quina|en parall[èe]le|autre machine)(?![\p{L}])/iu
export const looksMany = (text: string) => SAYS_MANY.test(text) || text.trim().split(/\s+/).length >= MANY_WORDS

/** The request as the AI gets it. The person's own words stay whole and first: a wrong correction can always be checked against them. */
export function sharpen(text: string, { mode, how, cwd, home, whole, fronts }: { mode: unknown; how?: How; cwd: string; home?: string; whole?: boolean; /** It can divide the work among several conversations. */ fronts?: boolean }): string {
  const chosen: Sharpen = isSharpen(mode) ? mode : 'all'
  if (chosen === 'off' || how === 'plain' || (chosen === 'voice' && how !== 'voice')) return text
  // A command is read by the program, and whatever came after it would be part of it.
  if (!text.trim() || /^\s*\//.test(text)) return text
  // "Sim", "pode continuar": there is nothing to sharpen.
  if (how !== 'voice' && text.trim().split(/\s+/).length < 4) return text
  const own = ownSkill(cwd, home)
  return text + '\n\n' + SHARP.open + '\n' + [how === 'voice' ? VOICE : TYPED, own ? 'Antes de trabalhar, afie o pedido acima com a skill “afiar” da pessoa:\n\n' + own.replaceAll(SHARP.close, '') : RULES, ...(fronts && looksMany(text) ? [FRONTS] : []), ANSWER, ...(whole ? [WHOLE] : [])].join('\n\n') + '\n' + SHARP.close
}
