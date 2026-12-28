import { msg } from '@/lib/i18n'

/** O que o servidor diz sobre terminais, em português: errorText e tr() do servidor traduzem com shared/i18n/<idioma>/terminal.json. */
export const said = [
  msg('A máquina reiniciou, e o programa que estava neste terminal terminou. Este é um terminal novo, na mesma pasta.'),
  msg('Aperte Enter para conectar de novo.'),
  msg('Aperte Enter para fechar este terminal.'),
  msg('Este destino de ssh não está cadastrado nesta máquina.'),
  msg('Este terminal é de outra pessoa. Pelo painel, você só pode encerrar.'),
  msg('O lugar deste terminal saiu do seu acesso. Dá para encerrar, não para ler.'),
  msg('O terminal não está mais aberto.'),
]
