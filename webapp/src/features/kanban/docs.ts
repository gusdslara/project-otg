import { tr } from '@/lib/i18n'
import type { Card } from '@/lib/types'

/** O card que completa a documentação do projeto inteiro: um card comum, que a pessoa edita, põe em A fazer e revisa como os outros. */
export const docsCard = (project: string) => ({
  title: tr('Completar a documentação do projeto'), project, column: 'ideas', priority: 'normal',
  spec: tr('Leia o código e compare com a documentação que existe. Escreva o que falta e corrija o que não vale mais, só com o que o código confirma. Siga a organização que o projeto já usa; onde não houver, README e docs/ para pessoas, docs/ia/ para IA e docs/README.md como índice.') + '\n\n'
    + tr('Só documentação: não mude código, configuração nem testes. AGENTS.md, CLAUDE.md e .claude/ são protegidos: se falta uma linha que aponte para docs/ia/, sugira o texto dela no resumo.') + '\n\n'
    + tr('Nunca escreva senha, token, chave, dado pessoal, endereço IP nem conteúdo de .env.'),
  acceptance: [tr('Uma pessoa que chega agora consegue instalar, rodar, testar e publicar só pela documentação'), tr('docs/ia/ diz onde fica cada parte, as regras do projeto e os comandos de conferência'), tr('docs/README.md leva a todos os documentos')].map(text => ({ text, done: false })),
})
/** O mesmo pedido que ainda está em aberto: outro igual faria o trabalho duas vezes. */
export const openDocsCard = (cards: Card[], project: string) => cards.find(card => card.project.id === project && !card.archivedAt && card.column !== 'delivered' && card.title === tr('Completar a documentação do projeto'))
