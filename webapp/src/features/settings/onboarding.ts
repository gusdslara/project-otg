import { installCommand, withOptions } from '@/features/machines/add/install'

export type Env = 'termux' | 'linux'
export const isTermux = (id: string, name: string) => /termux|celular|android/.test((id + ' ' + name).toLowerCase())

/** O que se cola no terminal da máquina. Nenhum comando leva código nem credencial. */
export function onboardingCommands(origin: string, id: string, env: Env) {
  const phone = env === 'termux'
  return {
    install: withOptions(installCommand(origin, id), { phone }),
    // Uma máquina já configurada sabe o próprio endereço e a credencial.
    update: withOptions(installCommand(origin), { phone }),
    start: phone ? 'otg-host start\notg-host status' : 'systemctl --user restart otg-host\nsystemctl --user status otg-host',
    check: 'otg doctor',
  }
}
