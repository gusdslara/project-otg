import { msg } from '@/lib/i18n'

/** O que o servidor diz ao instalar em outra máquina, em português: a tela e tr() do servidor traduzem com shared/i18n/<idioma>/instalar.json. */
export const said = [
  msg('Instalar o OTG em {{name}}'),
  msg('Instalar o OTG como {{machine}}'),
  msg('Conferir a impressão digital de {{name}}'),
  msg('Este destino não está cadastrado nesta máquina.'),
  msg('Esta máquina não está ligada a um relay com HTTPS, e a máquina nova precisa dele.'),
  msg('O OTG não roda como root. Escolha um usuário Linux só para ele.'),
  msg('Já existe um OTG neste usuário de lá. Atualize por ele, ou escolha um usuário Linux novo.'),
  msg('A conta {{user}} de lá não vira root sem senha. Sem isso não dá para criar usuário nem dar permissão com root por aqui: rode o comando no terminal dela.'),
  msg('{{system}}. Nada muda nesta máquina.'),
  msg('Cria o usuário Linux {{login}}, sem sudo e fora do grupo docker, e instala tudo na pasta dele.'),
  msg('Instala tudo na pasta do usuário {{user}}, sem mexer no resto.'),
  msg('Permissão com root: só ver contêineres, sites e logs.'),
  msg('Permissão com root: ver e também mudar a máquina, como atualizações, serviços, swap e firewall.'),
]
