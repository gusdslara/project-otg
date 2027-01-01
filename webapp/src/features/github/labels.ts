import { Bug, CircleHelp, Lightbulb, MessageCircleQuestion, type LucideIcon } from 'lucide-react'
import type { AnalysisResult, Level } from '../../../../shared/github'
import type { ToneName } from '@/lib/situations'
import { msg } from '@/lib/i18n'

export const kinds: Record<AnalysisResult['kind'], { label: string; icon: LucideIcon }> = { bug: { label: msg('Defeito'), icon: Bug }, improvement: { label: msg('Melhoria'), icon: Lightbulb }, question: { label: msg('Pergunta'), icon: MessageCircleQuestion }, other: { label: msg('Outro assunto'), icon: CircleHelp } }
/** Sem porcentagem: a IA dá uma opinião, e a prova é o lugar no código, conferido pela máquina. */
export const verdicts: Record<AnalysisResult['verdict'], { label: string; tone: ToneName }> = {
  confirmed: { label: msg('Defeito encontrado no código'), tone: 'danger' }, likely: { label: msg('Defeito provável'), tone: 'warn' }, not_found: { label: msg('O código não mostra o defeito'), tone: 'muted' },
  worth: { label: msg('Vale a pena'), tone: 'ok' }, not_worth: { label: msg('Não vale a pena'), tone: 'muted' }, unsure: { label: msg('Sem conclusão'), tone: 'muted' },
}
export const levels: Record<Level, string> = { low: msg('baixo'), medium: msg('médio'), high: msg('alto') }
