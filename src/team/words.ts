import type { FrontRole } from '../../shared/team.ts'
import { clip } from '../messages.ts'
import { brief as oneLine } from '../situation.ts'

/** What goes to another conversation about the fronts. It is for the AI, so it is in the language of the other instructions of the OTG. */
export interface Done { title: string; state: 'done' | 'failed' | 'stopped' | 'cancelled'; machine: string; branch: string | null; commit: string | null; pushed: boolean | null; dirty: number; empty?: boolean; answer: string }
export interface Brief {
  title: string; role: FrontRole
  /** The other fronts, and who joins everything at the end. */
  others: { title: string; machine: string | null }[]; joiner: string | null
  results: Done[]
}
/** Where it works, known only by the machine where it began. */
export interface Where { branch: string | null; from: string; missing: boolean }

const STATE = { done: 'terminou', failed: 'parou sem terminar', stopped: 'foi parada pela pessoa', cancelled: 'foi cancelada' }
/** All of them together still fit in what the AI reads at once. */
const EACH = 6000, ALL = 48_000
export function resultText(done: Done, _at?: number, all: unknown[] = []): string {
  const at = done.branch ? '\nBranch ' + done.branch + (done.empty ? ', sem nenhum commit próprio' : (done.commit ? ', commit ' + done.commit.slice(0, 10) : '') + (done.pushed === false ? '. NÃO foi enviada: só existe em ' + done.machine : done.pushed ? ', enviada ao repositório' : '')) + (done.dirty ? '. Há ' + done.dirty + ' arquivos sem commit na pasta dela' : '') + '.' : ''
  return '## ' + done.title + ' (' + done.machine + '): ' + STATE[done.state] + at + '\n' + (clip(done.answer.trim(), Math.min(EACH, Math.floor(ALL / Math.max(1, all.length)))).text || '(sem resposta escrita)')
}

export function briefText({ title, role, others, joiner, results }: Brief, where: Where): string {
  const last = role === 'coordinator', list = others.map(item => '“' + item.title + '”' + (item.machine ? ' (' + item.machine + ')' : '')).join(', ')
  return [
    `Aviso do OTG, não da pessoa: um pedido foi dividido em frentes, e você é a frente “${title}”${last ? ', que junta o trabalho das outras' : ''}. O pedido acima é só desta frente.` + (list ? ' As outras: ' + list + '.' : ''),
    where.branch ? `Você está em um worktree só seu, na branch ${where.branch}, criada a partir de ${where.from}. Outras IAs trabalham no mesmo repositório em outras pastas: não mexa fora da sua nem troque a branch dela. Um worktree novo não traz o que fica fora do git, como dependências instaladas e arquivos .env: instale ou recrie o que precisar.`
      : 'Você trabalha na pasta do projeto, que pode ter outras conversas. Mude só o que é desta frente.',
    ...(where.missing ? ['O ponto de partida pedido não existe nesta máquina nem no repositório remoto. Confira se falta algo de que você depende e, se faltar, pare e diga.'] : []),
    ...(where.branch ? [last ? 'Junte as branches das outras nesta, resolva os conflitos e prove que tudo funciona junto. Siga o que o pedido diz sobre merge, deploy e publicação. Branch que não foi enviada e está em outra máquina não chega aqui: diga isso em vez de refazer o trabalho.'
      : 'Faça commits na sua branch e envie com git push -u origin ' + where.branch + ', se o repositório tiver um remoto. Sem fazer merge, deploy nem release: ' + (joiner ? 'quem junta tudo é ' + joiner + '.' : 'a pessoa decide isso depois.')] : []),
    'Quando acabar, chame report_front: ok true com o que entregou, onde ficou e o que foi provado; ok false com o motivo, se não der para terminar. Quem espera por esta frente lê isso, e só isso. Não termine com algo ainda rodando.',
    ...(results.length ? ['O que as frentes que você esperava entregaram:\n\n' + results.map(resultText).join('\n\n')] : []),
  ].join('\n\n')
}

/** The conversation that divided the work is called back. */
export function endText(title: string, results: Done[], joined: boolean): string {
  const bad = results.filter(item => item.state !== 'done').length
  return [`Aviso do OTG, não da pessoa: as frentes de “${oneLine(title, 100)}” acabaram${bad ? ', e ' + (bad === 1 ? 'uma não terminou' : bad + ' não terminaram') + ' o que devia' : ''}. Este aviso vem uma vez só.`,
    results.map(resultText).join('\n\n'),
    joined ? 'Uma das frentes já juntou o trabalho. Confira o resultado dela, complete o que faltar e conte à pessoa como ficou.'
      : 'Agora é com você: confira o que cada uma entregou, junte as branches, prove que tudo funciona junto, termine o que a pessoa pediu e conte a ela como ficou. Branch que não foi enviada e está em outra máquina não chega aqui: diga isso em vez de refazer o trabalho.'].join('\n\n')
}
export function fallText(fallen: (Done & { id: string })[], held: string[]): string {
  return [`Aviso do OTG, não da pessoa: ${fallen.length === 1 ? 'uma frente parou' : fallen.length + ' frentes pararam'} sem terminar, e ${held.map(title => '“' + title + '”').join(', ')} ${held.length === 1 ? 'espera' : 'esperam'} por isso sem começar.`,
    fallen.map((item, at, all) => resultText(item, at, all) + '\nId: ' + item.id).join('\n\n'),
    'Veja o que aconteceu e decida com decide_front: retry (de novo, com um pedido corrigido se for o caso), without (as que esperavam seguem sem ela) ou cancel. Se a decisão for da pessoa, explique e pergunte a ela.'].join('\n\n')
}
export const lostText = (title: string, machine: string, minutes: number) => `Aviso do OTG, não da pessoa: a frente “${title}” está em ${machine}, que não responde há ${minutes} min. Ela pode continuar trabalhando lá, e o OTG segue tentando. Não refaça o trabalho dela por conta própria: conte à pessoa. Se ela quiser, decide_front com retry começa de novo em outro lugar.`
