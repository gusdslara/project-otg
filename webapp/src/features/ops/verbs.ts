import type { OpId } from '@/lib/contract'
import { msg } from '@/lib/i18n'

/** O verbo de cada operação: é o que o botão de confirmar diz, nunca "OK". */
export const opVerb: Record<OpId, string> = {
  'unit.start': msg('Iniciar'), 'unit.stop': msg('Parar'), 'unit.restart': msg('Reiniciar'),
  'updates.install': msg('Instalar'), 'updates.auto': msg('Mudar'), 'package.install': msg('Instalar'),
  'tool.install': msg('Instalar'), 'tool.update': msg('Atualizar'), 'tool.remove': msg('Remover'), 'tool.default': msg('Usar esta versão'),
  'agent.connect': msg('Conectar'), 'agent.disconnect': msg('Desconectar'),
  'swap.create': msg('Criar swap'), 'swap.remove': msg('Remover swap'), 'space.free': msg('Liberar'),
  'firewall.enable': msg('Ligar o firewall'), 'firewall.disable': msg('Desligar o firewall'), 'ssh.harden': msg('Mudar o ssh'),
  'machine.reboot': msg('Reiniciar'), 'machine.user': msg('Criar usuário'),
  'desktop.install': msg('Instalar'), 'desktop.remove': msg('Remover'), 'otg.update': msg('Atualizar'), 'remote.install': msg('Instalar'),
  'always.fix': msg('Corrigir'), 'unit.always': msg('Mudar'), 'dev.site': msg('Mudar'),
  'drive.offload': msg('Levar'), 'drive.recall': msg('Trazer de volta'),
}
