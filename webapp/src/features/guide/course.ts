import { FolderGit2, House, KeyRound, MessagesSquare, Mic, Server, ShieldCheck, SquareKanban, SquareTerminal, type LucideIcon } from 'lucide-react'
import type { Capability } from '@/lib/contract'
import { msg } from '@/lib/i18n'

/**
 * O curso, só em dados. Um passo novo é uma linha aqui e as traduções dela em shared/i18n/<idioma>/guia.json; o progresso vem do id,
 * que por isso nunca muda. Tirar um passo não estraga o progresso de ninguém: o que não existe mais não conta.
 */
export interface Step {
  /** "módulo.passo", em minúsculas. É o que o servidor guarda. */
  id: string
  title: string
  /** Um parágrafo por item. */
  text: readonly string[]
  /** A tela em que isto acontece. */
  route: string
  /** O elemento de que o passo fala: o data-tutorial="..." dele. Sem ele, o passo é da tela inteira. */
  target?: string
  /** O exemplo que o palco (stage.ts) pode pôr na tela enquanto mostra este passo. */
  demo?: string
}
export interface Module { id: string; title: string; about: string; icon: LucideIcon; /** Quem não pode isto não vê o módulo. */ needs?: Capability; /** O que se ganha ao terminar. */ badge: string; steps: readonly Step[] }

export const COURSE: readonly Module[] = [
  { id: 'painel', title: msg('A Home'), about: msg('O que está acontecendo e o que espera você, em uma tela.'), icon: House, badge: msg('Visão geral'), steps: [
    { id: 'painel.home', title: msg('Comece por aqui'), route: '/', target: 'menu.home', text: [msg('A Home junta todas as máquinas ligadas, com as medidas e os atalhos de cada uma. É a tela para abrir primeiro e ver se algo precisa de você.'), msg('No celular ela está na barra de baixo, com o número de coisas que esperam você.')] },
    { id: 'painel.espera', title: msg('O que espera você'), route: '/', target: 'painel.espera', demo: 'espera', text: [msg('Perguntas da IA, permissões, conversas que pararam e cards para decidir aparecem juntos na Home. Dá para responder dali mesmo, sem abrir a conversa.')] },
    { id: 'painel.nova', title: msg('Começar uma sessão'), route: '/', target: 'nova', text: [msg('Nova abre o pedido: escolha o projeto, a máquina e a IA, e escreva o que quer. A máquina vem escolhida, mas você pode trocar.'), msg('Uma conversa geral não precisa de projeto: serve para perguntar e para cuidar da máquina.')] },
    { id: 'painel.busca', title: msg('Achar qualquer coisa'), route: '/', target: 'busca', text: [msg('A busca acha conversas, projetos, máquinas, telas e ações. No computador, abre com Ctrl K; no celular, nos três pontinhos do topo.')] },
  ] },
  { id: 'maquinas', title: msg('Máquinas'), about: msg('Os computadores em que as IAs trabalham.'), icon: Server, needs: 'machines.view', badge: msg('Casa em ordem'), steps: [
    { id: 'maquinas.lista', title: msg('Todas as suas máquinas'), route: '/maquinas', target: 'menu.maquinas', demo: 'maquinas', text: [msg('Uma máquina é um computador com o OTG instalado: o seu, um servidor ou um celular. Em Máquinas aparecem todas, também as desligadas.')] },
    { id: 'maquinas.medidas', title: msg('Medidas e avisos'), route: '/maquinas', text: [msg('Cada máquina mostra processador, memória e disco. Um toque em uma medida abre o histórico e o que mais está usando.'), msg('Quando algo sai do normal, como pouco espaço ou um serviço caído, a máquina mostra um aviso com o que fazer.')] },
    { id: 'maquinas.adicionar', title: msg('Adicionar outra'), route: '/maquinas', target: 'maquinas.adicionar', text: [msg('Adicionar máquina mostra um comando para colar no terminal dela e um código que vale 10 minutos. Com uma máquina já conectada, dá para instalar por ssh, sem abrir o terminal da nova.')] },
    { id: 'maquinas.ferramentas', title: msg('Ferramentas e ajustes'), route: '/maquinas', text: [msg('Ao abrir uma máquina, a aba Ferramentas instala e atualiza programas, e a aba Ajustes muda o nome, as permissões das IAs e a versão do OTG.'), msg('Toda mudança mostra antes o que vai rodar e o que sai do ar. Nada roda sem você confirmar.')] },
  ] },
  { id: 'sessoes', title: msg('Sessões'), about: msg('As conversas com a IA, do pedido ao resultado.'), icon: MessagesSquare, needs: 'sessions.view', badge: msg('Boa conversa'), steps: [
    { id: 'sessoes.lista', title: msg('Uma lista para tudo'), route: '/sessoes', target: 'menu.sessoes', demo: 'sessoes', text: [msg('Cada sessão é uma conversa com uma IA em uma máquina. A lista mostra as abertas aqui e as abertas no terminal, com a situação de cada uma.')] },
    { id: 'sessoes.pedido', title: msg('Escrever um bom pedido'), route: '/sessoes', text: [msg('Diga o resultado que quer e como saber que ficou pronto. Anexe imagens e arquivos pelo clipe, ou cole direto no campo.'), msg('Digite / para ver os comandos da IA e os do seu projeto.')] },
    { id: 'sessoes.fila', title: msg('Mandar mais enquanto ela trabalha'), route: '/sessoes', text: [msg('Uma mensagem enviada com a IA trabalhando entra na fila e sai sozinha na vez dela. Enviar agora passa na frente, sem perder o pedido que estava em curso.'), msg('Para só tirar uma dúvida, use o balão com interrogação: a resposta vem à parte e não interrompe nada.')] },
    { id: 'sessoes.gerados', title: msg('Ver o que foi feito'), route: '/sessoes', text: [msg('O painel ao lado da conversa mostra os arquivos mudados, as tarefas da IA e, em Gerados, as imagens e os documentos que ela produziu.')] },
    { id: 'sessoes.agentes', title: msg('Quem está trabalhando agora'), route: '/escritorio', target: 'menu.agentes', text: [msg('Agentes mostra o mesmo trabalho por máquina: quem trabalha, quem espera a vez e quem terminou há pouco. Mão levantada é quem espera você.')] },
  ] },
  { id: 'permissoes', title: msg('Permissões'), about: msg('Quanto a IA pode fazer sem perguntar.'), icon: ShieldCheck, needs: 'sessions.view', badge: msg('No controle'), steps: [
    { id: 'permissoes.modos', title: msg('Os modos da conversa'), route: '/sessoes', text: [msg('Por padrão a IA trabalha sem pedir permissão, com o usuário da máquina. Ao lado do campo de mensagem você troca o modo da conversa: planejar antes, pedir permissão, aceitar só edições ou seguir sem pedir.')] },
    { id: 'permissoes.pedido', title: msg('Responder a um pedido'), route: '/', target: 'painel.espera', demo: 'espera', text: [msg('Quando ela pede, você escolhe entre permitir desta vez, nesta conversa ou sempre, ou negar. O pedido aparece na conversa, na Home e nas notificações.')] },
    { id: 'permissoes.maquina', title: msg('O padrão de cada máquina'), route: '/maquinas', text: [msg('Em Ajustes da máquina, Permissões dos agentes muda o modo em que as conversas novas começam. Num servidor importante, prefira Pedir permissão.')] },
  ] },
  { id: 'kanban', title: msg('Kanban'), about: msg('Tarefas que a IA pega, faz e entrega sozinha.'), icon: SquareKanban, needs: 'cards.view', badge: msg('Linha de montagem'), steps: [
    { id: 'kanban.quadro', title: msg('O quadro'), route: '/kanban', target: 'menu.kanban', demo: 'kanban', text: [msg('Cada card é uma tarefa. Ele anda pelas colunas conforme a IA programa, outra IA revisa e o resultado entra no projeto.'), msg('Espera você junta os cards que pararam e precisam de uma decisão.')] },
    { id: 'kanban.card', title: msg('Criar um card'), route: '/kanban', target: 'kanban.novo', text: [msg('Escreva a ideia como vier: a IA pode transformar em um card com título, descrição e critérios de pronto. Em Ideias nada começa; em A fazer, o card entra na fila.')] },
    { id: 'kanban.revisao', title: msg('Revisão e entrega'), route: '/kanban', text: [msg('Quem revisa é outra IA, que só lê. Aprovado, o card abre o pull request, espera os testes e faz o merge. Nos ajustes do projeto você escolhe o que é automático e o que espera o seu sim.')] },
    { id: 'kanban.sequencia', title: msg('Um depois do outro'), route: '/kanban', text: [msg('Um card pode esperar outro terminar: escolha em Vem depois de. Ele começa sozinho quando o anterior é concluído.')] },
  ] },
  { id: 'voz', title: msg('Voz'), about: msg('Falar em vez de digitar, e ouvir a resposta.'), icon: Mic, needs: 'sessions.write', badge: msg('Alto e claro'), steps: [
    { id: 'voz.ditar', title: msg('Ditar'), route: '/sessoes', text: [msg('O microfone, no campo de mensagem e em outros campos, transcreve o que você fala. Por padrão a transcrição roda na sua máquina, sem mandar o áudio para fora.'), msg('O texto entra no campo para você conferir antes de enviar.')] },
    { id: 'voz.ouvir', title: msg('Conversar por voz'), route: '/sessoes', text: [msg('Conversar por voz, no campo da conversa, deixa o microfone aberto: a mensagem vai quando você para de falar, e a resposta vem em voz alta. Bom para acompanhar longe da tela.')] },
    { id: 'voz.preparar', title: msg('Preparar a voz'), route: '/ajustes/maquinas', text: [msg('Em Ajustes, Máquinas, o campo Transcrição e ditado por voz diz quem transcreve: um programa na própria máquina, sem chave, ou um serviço com a sua chave. Se o da máquina não está instalado, a opção avisa.')] },
  ] },
  { id: 'projetos', title: msg('Projetos'), about: msg('As pastas e os repositórios em que a IA trabalha.'), icon: FolderGit2, needs: 'tests.run', badge: msg('Tudo no lugar'), steps: [
    { id: 'projetos.lista', title: msg('Um projeto, várias máquinas'), route: '/projetos', target: 'menu.projetos', demo: 'projetos', text: [msg('O mesmo repositório aparece uma vez só, mesmo que esteja em várias máquinas. Ao abrir, você vê a branch, o que falta enviar, as conversas e os cards dele.')] },
    { id: 'projetos.adicionar', title: msg('Pôr um projeto no painel'), route: '/projetos', target: 'projetos.adicionar', text: [msg('Clone um repositório do GitHub ou do GitLab, ou use uma pasta que já está na máquina. As dependências são instaladas sozinhas quando a primeira conversa começa.')] },
    { id: 'projetos.producao', title: msg('O que está no ar'), route: '/projetos', text: [msg('O grupo Em produção mostra se cada projeto publicado está no ar, e quem disse. O que caiu vem primeiro, aqui e na Home.')] },
  ] },
  { id: 'terminal', title: msg('Terminal'), about: msg('O terminal e a tela da máquina, no navegador.'), icon: SquareTerminal, needs: 'terminal.open', badge: msg('Mãos na massa'), steps: [
    { id: 'terminal.abrir', title: msg('Abrir o terminal'), route: '/maquinas', text: [msg('O ícone de terminal de cada máquina abre o terminal dela aqui, também no celular. Ele pede a sua senha, porque dali se faz tudo o que o usuário da máquina pode.')] },
    { id: 'terminal.rapido', title: msg('Pedir em uma frase'), route: '/', text: [msg('Comando rápido, no menu da conta ou na busca, entende o que você quer fazer: abrir um projeto, criar um card, responder a uma conversa. Ele mostra o que entendeu antes de fazer.')] },
    { id: 'terminal.conversa', title: msg('Ir e voltar'), route: '/sessoes', text: [msg('Uma conversa aberta no terminal da máquina aparece em Sessões e continua por aqui. O menu dela mostra o comando para voltar ao terminal.')] },
  ] },
  { id: 'contas', title: msg('Contas'), about: msg('As IAs, o código, os avisos e quem mais usa.'), icon: KeyRound, badge: msg('Tudo conectado'), steps: [
    { id: 'contas.ias', title: msg('As contas das IAs'), route: '/ajustes/contas', target: 'contas.ias', text: [msg('Claude Code, Codex e Antigravity usam a sua conta de cada um. Em Ajustes, Contas e Drive, você conecta cada máquina pelo navegador, e vê quando uma conta venceu.')] },
    { id: 'contas.codigo', title: msg('GitHub, GitLab e Drive'), route: '/ajustes/contas', text: [msg('Com o GitHub ou o GitLab conectado, a IA baixa repositórios privados, envia o que fez e abre pull requests. O Google Drive vira uma pasta em todas as máquinas.')] },
    { id: 'contas.avisos', title: msg('Receber avisos'), route: '/ajustes', text: [msg('Ligue as notificações em cada aparelho. Elas chegam quando a IA termina, pergunta ou para, e dá para responder por elas.')] },
    { id: 'contas.seguranca', title: msg('Proteger a sua conta'), route: '/ajustes/conta', text: [msg('Ligue o segundo fator em Minha conta: com ele, a senha sozinha não abre as suas máquinas. Ali também ficam os aparelhos que entraram com a sua conta.')] },
  ] },
]
/** O curso desta pessoa: o que ela não alcança não entra, nem na conta. */
export const courseFor = (may: (can: Capability) => boolean): readonly Module[] => COURSE.filter(module => !module.needs || may(module.needs))
