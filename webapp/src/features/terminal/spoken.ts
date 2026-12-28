import type { IDockviewReactProps } from 'dockview-react'
import { tr } from '@/lib/i18n'

/** As frases que as divisões dizem ao leitor de tela. Sem isto o dockview fala em inglês em qualquer idioma. */
export type Spoken = Required<NonNullable<IDockviewReactProps['messages']>>
type Place = Parameters<Spoken['movePickEdge']>[0]

const edge: Record<Place, (target: string) => string> = {
  center: target => tr('Como aba de {{target}}.', { target }), left: target => tr('À esquerda de {{target}}.', { target }), right: target => tr('À direita de {{target}}.', { target }),
  top: target => tr('Acima de {{target}}.', { target }), bottom: target => tr('Abaixo de {{target}}.', { target }),
}
export const spoken: Spoken = {
  panelOpened: name => tr('{{name}}: aberto', { name }), panelClosed: name => tr('{{name}}: fechado', { name }),
  groupMaximized: name => tr('{{name}}: em tela cheia', { name }), groupRestored: name => tr('{{name}}: no tamanho de antes', { name }),
  groupFloated: name => tr('{{name}}: solto sobre as divisões', { name }), groupDocked: name => tr('{{name}}: de volta às divisões', { name }), groupPoppedOut: name => tr('{{name}}: aberto em outra janela', { name }),
  closeTab: name => tr('Encerrar {{name}}', { name }), closeTabPlain: () => tr('Encerrar'),
  movePickTarget: (name, target, current, total) => tr('Mudando {{name}} de lugar. Destino: {{target}}, {{current}} de {{total}}. Enter escolhe onde, Escape cancela.', { name, target, current, total }),
  movePickEdge: (place, target) => edge[place](target) + ' ' + tr('As setas mudam, Enter confirma, Escape volta.'),
  moveCommitted: (name, target, place) => name + ': ' + edge[place](target),
  moveCancelled: () => tr('Continua onde estava.'), moveNotAllowed: () => tr('Não dá para pôr aí.'), moveFloated: name => tr('{{name}}: solto sobre as divisões', { name }),
}
