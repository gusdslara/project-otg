import { Archive, Bot, Boxes, Cloud, Globe, Package, Server, Wifi, Wrench, Zap, type LucideIcon } from 'lucide-react'
import type { Category, Counted, FinanceLevel, Origin, Recurrence } from '../../../../shared/finance'
import { msg } from '@/lib/i18n'

export const categories: Record<Category | 'energy' | 'account', { label: string; icon: LucideIcon }> = {
  server: { label: msg('Servidor'), icon: Server }, domain: { label: msg('Domínio'), icon: Globe }, ai: { label: msg('Assinatura de IA'), icon: Bot }, internet: { label: msg('Internet'), icon: Wifi },
  software: { label: msg('Programa ou serviço'), icon: Package }, backup: { label: msg('Backup'), icon: Archive }, maintenance: { label: msg('Manutenção'), icon: Wrench }, other: { label: msg('Outro custo'), icon: Boxes },
  energy: { label: msg('Energia'), icon: Zap }, account: { label: msg('Outros da conta'), icon: Cloud },
}
export const sources: Record<Counted, string> = { informed: msg('O informado'), measured: msg('O medido') }
export const recurrences: Record<Recurrence, string> = { monthly: msg('Todo mês'), yearly: msg('Todo ano'), once: msg('Uma vez') }
export const origins: Record<Origin, string> = { free: msg('Grátis'), bought: msg('Comprado'), built: msg('Montado') }
export const levels: Record<FinanceLevel, string> = { none: msg('Não vê'), view: msg('Só vê'), manage: msg('Vê e muda') }

/** O que o servidor diz sobre custos, para as recusas terem tradução. */
export const refusals = [
  msg('O Financeiro fica no Postgres. Configure o banco do intermediador para usar isto.'), msg('O banco do Financeiro está fora do ar. Tente de novo em um minuto.'),
  msg('Este custo não existe mais.'), msg('Este aparelho não existe mais.'), msg('Esta máquina já tem a compra informada. Mude a que existe.'), msg('O custo precisa de pelo menos um preço.'), msg('Esta mudança altera meses que já passaram. Confirme a correção, ou informe o fim deste custo e crie outro.'),
  msg('A energia desta máquina não foi informada.'), msg('Só um administrador decide quem vê o Financeiro.'), msg('Um administrador já vê e muda o Financeiro.'), msg('Pessoa não encontrada.'), msg('Máquina indisponível.'),
  msg('O valor precisa ser um número inteiro de centavos.'), msg('Data inválida.'), msg('Moeda inválida.'), msg('Categoria inválida.'), msg('Recorrência inválida.'), msg('Data de início inválida.'), msg('Data de fim inválida.'),
  msg('O dia de vencimento vai de 1 a 31.'), msg('Lista de peças inválida.'), msg('Situação inválida.'), msg('Diga se foi grátis, comprado ou montado.'), msg('O fim não pode ser antes do início.'),
  msg('Um aparelho planejado ainda não é uma máquina. Marque que ele chegou para ligar os dois.'), msg('A potência vai de 1 a 100.000 watts.'), msg('As horas por dia vão de 1 a 24.'), msg('Tarifa inválida.'), msg('Cotação inválida.'), msg('Só uma cotação por moeda.'), msg('Acesso inválido.'),
  msg('A troca vale deste mês em diante: os meses que já passaram não mudam.'), msg('Diga se conta o informado ou o medido.'), msg('Só um administrador liga a consulta de custo cobrada.'), msg('Diga se a consulta fica ligada.'), msg('Esta conta de nuvem não está conectada a nenhuma máquina.'),
]
