import type { Capability } from '@/lib/contract'
import { msg } from '@/lib/i18n'
import type { Module, Step } from '../course'

/**
 * As telas que o tutorial mostra de uma vez só: o fundo escurece e todos os botões principais ficam em destaque juntos, cada um com a legenda dele.
 * Uma tela nova é um item aqui: a rota, os alvos (o data-tutorial="..." de cada um) e as legendas, com tradução em shared/i18n/<idioma>/guia.json.
 * step liga a legenda ao passo do curso que ela ensina: "Entendi" marca esses passos como vistos. Um alvo que a pessoa não alcança, ou que esta
 * largura de tela não mostra, fica de fora sozinho.
 */
export interface Mark { target: string; label: string; step?: string; /** O alvo é o primeiro item de dentro do elemento: o primeiro cartão de uma lista. */ first?: true }
export interface Screen { id: string; route: string; title: string; about: string; needs?: Capability; marks: readonly Mark[] }

export const SCREENS: readonly Screen[] = [
  { id: 'painel', route: '/', title: msg('Home'), about: msg('Tudo o que está ligado e o que espera você, em uma tela.'), marks: [
    { target: 'acao.session', label: msg('Nova sessão: um pedido a uma IA, nesta máquina'), step: 'painel.nova' },
    { target: 'acao.ask', label: msg('Pedir algo à IA direto no servidor, sem projeto') },
    { target: 'acao.terminal', label: msg('Abrir o terminal desta máquina'), step: 'terminal.abrir' },
    { target: 'medidas', label: msg('Carga, memória e disco: um toque abre o histórico'), step: 'maquinas.medidas' },
    { target: 'painel.espera', label: msg('O que espera você: dá para responder daqui'), step: 'painel.espera' },
    { target: 'painel.projetos', label: msg('Ver os projetos e o que está no ar') },
    { target: 'busca', label: msg('Buscar conversas, projetos, telas e ações'), step: 'painel.busca' },
    { target: 'nova', label: msg('Nova sessão em qualquer máquina'), step: 'painel.nova' },
    { target: 'menu.home', label: msg('A Home: por onde começar'), step: 'painel.home' },
  ] },
  { id: 'sessoes', route: '/sessoes', title: msg('Sessões'), about: msg('As conversas com as IAs, de todas as máquinas.'), needs: 'sessions.view', marks: [
    { target: 'sessoes.nova', label: msg('Começar uma sessão: projeto, máquina, IA e o pedido'), step: 'sessoes.pedido' },
    { target: 'sessoes.busca', label: msg('Achar uma conversa pelo título ou pelo que foi dito') },
    { target: 'sessoes.filtros', label: msg('Filtrar por máquina, IA, projeto e situação') },
    { target: 'sessoes.grupo', label: msg('Primeiro o que espera você; depois o que roda e o que terminou'), step: 'sessoes.lista' },
    { target: 'sessoes.lista', first: true, label: msg('Cada conversa mostra a situação: abra para ver o pedido, as respostas e o que mudou'), step: 'sessoes.gerados' },
    { target: 'nova', label: msg('Nova sessão, em qualquer tela'), step: 'sessoes.pedido' },
    { target: 'menu.sessoes', label: msg('Sessões fica sempre no menu'), step: 'sessoes.lista' },
  ] },
  { id: 'kanban', route: '/kanban', title: msg('Kanban'), about: msg('Tarefas que a IA pega, faz e entrega sozinha.'), needs: 'cards.view', marks: [
    { target: 'kanban.novo', label: msg('Criar um card: escreva a ideia como vier'), step: 'kanban.card' },
    { target: 'kanban.coluna', label: msg('As colunas: o card anda sozinho, da ideia à entrega'), step: 'kanban.quadro' },
    { target: 'kanban.colunas', label: msg('As colunas: o card anda sozinho, da ideia à entrega'), step: 'kanban.quadro' },
    { target: 'kanban.coluna.waiting', label: msg('Espera você: os cards que precisam de uma decisão'), step: 'kanban.quadro' },
    { target: 'kanban.card', label: msg('Um card: a situação, os testes e o pull request'), step: 'kanban.revisao' },
    { target: 'kanban.ajustes', label: msg('Escolher o que é automático em cada projeto'), step: 'kanban.revisao' },
    { target: 'menu.kanban', label: msg('O Kanban fica sempre no menu'), step: 'kanban.quadro' },
  ] },
  { id: 'maquinas', route: '/maquinas', title: msg('Máquinas'), about: msg('Os computadores em que as IAs trabalham.'), needs: 'machines.view', marks: [
    { target: 'maquinas.adicionar', label: msg('Conectar outra máquina com um comando'), step: 'maquinas.adicionar' },
    { target: 'maquina.abrir', label: msg('Abrir a máquina: ferramentas, segurança, rede e ajustes'), step: 'maquinas.ferramentas' },
    { target: 'acao.session', label: msg('Nova sessão nesta máquina') },
    { target: 'acao.ask', label: msg('Pedir algo à IA direto no servidor') },
    { target: 'acao.terminal', label: msg('Abrir o terminal desta máquina'), step: 'terminal.abrir' },
    { target: 'medidas', label: msg('As medidas de agora: um toque abre o histórico'), step: 'maquinas.medidas' },
    { target: 'maquina.aviso', label: msg('Um aviso, com o que fazer'), step: 'maquinas.medidas' },
    { target: 'menu.maquinas', label: msg('Todas as máquinas, também as desligadas'), step: 'maquinas.lista' },
  ] },
  { id: 'projetos', route: '/projetos', title: msg('Projetos'), about: msg('As pastas e os repositórios em que a IA trabalha.'), needs: 'tests.run', marks: [
    { target: 'projetos.adicionar', label: msg('Clonar um repositório ou usar uma pasta'), step: 'projetos.adicionar' },
    { target: 'projetos.busca', label: msg('Achar um projeto pelo nome') },
    { target: 'projetos.grupo', label: msg('Em produção: o que está no ar, e se responde'), step: 'projetos.producao' },
    { target: 'projetos.abrir', label: msg('Abrir o projeto: a branch, as conversas e os cards'), step: 'projetos.lista' },
    { target: 'projetos.sessao', label: msg('Nova sessão já neste projeto') },
    { target: 'projetos.medidas', label: msg('Ver as medidas e os serviços do projeto') },
    { target: 'menu.projetos', label: msg('Um projeto aparece uma vez só, mesmo em várias máquinas'), step: 'projetos.lista' },
  ] },
]

export const screenOf = (route: string | undefined) => SCREENS.find(screen => screen.route === route)
/** As telas desta pessoa, na ordem do tutorial: a que ela não alcança não entra. */
export const screensFor = (may: (can: Capability) => boolean) => SCREENS.filter(screen => !screen.needs || may(screen.needs))
/** O passo do curso que abre uma tela: o primeiro que acontece nela. */
export const entryOf = (screen: Screen, modules: readonly Module[]): Step | undefined => modules.flatMap(module => module.steps).find(step => step.route === screen.route)
/** Os passos que uma tela ensina, entre os do curso da pessoa. */
export const taughtBy = (screen: Screen, modules: readonly Module[]): string[] => { const known = new Set(modules.flatMap(module => module.steps.map(step => step.id))); return [...new Set(screen.marks.flatMap(mark => mark.step && known.has(mark.step) ? [mark.step] : []))] }
