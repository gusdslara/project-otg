import type { Ready } from '../../shared/contract.ts'
import { distro, type Family } from '../system/distro.ts'
import { which } from '../system/exec.ts'

/** The desktops the OTG knows how to open, in the order it prefers them: one that was already there comes before the light one it installs. */
const DESKTOPS = [
  { id: 'plasma', name: 'KDE Plasma', commands: ['startplasma-x11'], ramBytes: 1100 * 1024 ** 2 },
  { id: 'xfce', name: 'XFCE', commands: ['startxfce4', 'xfce4-session'], ramBytes: 500 * 1024 ** 2 },
] as const
export type Desktop = { id: 'plasma' | 'xfce'; name: string; command: string; ramBytes: number }
export const XFCE_RAM = DESKTOPS[1].ramBytes

/** The same list is in scripts/otg-admin (desktop_packages), and a test compares both. */
const PACKAGES: Partial<Record<Family, { vnc: string[]; xfce: string[] }>> = {
  debian: { vnc: ['tigervnc-standalone-server', 'tigervnc-common'], xfce: ['xfce4', 'xfce4-terminal', 'dbus-x11', 'xfonts-base'] },
  fedora: { vnc: ['tigervnc-server'], xfce: ['xfce4-session', 'xfce4-panel', 'xfdesktop', 'xfwm4', 'xfce4-terminal', 'dbus-x11'] },
  suse: { vnc: ['xorg-x11-Xvnc'], xfce: ['xfce4-session', 'xfce4-panel', 'xfdesktop', 'xfwm4', 'xfce4-terminal', 'dbus-1-x11'] },
  arch: { vnc: ['tigervnc'], xfce: ['xfce4', 'xfce4-terminal'] },
  alpine: { vnc: ['tigervnc'], xfce: ['xfce4', 'xfce4-terminal', 'dbus-x11'] },
}

export interface Look {
  /** TigerVNC, which draws a screen that does not exist and hands it over. */
  server?: string; desktop?: Desktop
  /** Plasma is here, but only with the Wayland session, which a VNC server cannot open. */
  waylandOnly: boolean
  /** What is missing, by the names of this system. Absent when it is not possible to install from here. */
  packages?: string[]
  ready: Ready
}

/** What this machine has to show a screen. It only looks for programs, so it is cheap enough to be asked all the time. */
export function look(): Look {
  const system = distro(), missing = (reason: string, more: Partial<Look> = {}): Look => ({ waylandOnly: false, ...more, ready: { ready: false, reason } })
  if (system.family === 'termux') return missing('No Android a área de trabalho não abre por aqui: o Termux não tem sessão gráfica do sistema. Use o terminal.')
  if (system.family === 'brew') return missing('No macOS a área de trabalho não abre por aqui. Use o Compartilhamento de Tela do próprio sistema.')
  // Debian calls it Xtigervnc; "Xvnc" there may be another program.
  const server = which('Xtigervnc') ?? which('Xvnc')
  const desktop = DESKTOPS.flatMap(({ commands, ...item }) => { const command = commands.map(which).find(Boolean); return command ? [{ ...item, command }] : [] })[0]
  const waylandOnly = !which('startplasma-x11') && Boolean(which('startplasma-wayland')), found = { server, desktop, waylandOnly }
  if (server && desktop) return { ...found, ready: { ready: true } }
  const names = PACKAGES[system.family], packages = names && [...(server ? [] : names.vnc), ...(desktop ? [] : names.xfce)], more = { ...found, packages }
  if (!packages) return missing('Ainda não sei instalar a área de trabalho neste sistema.', more)
  if (desktop) return missing(desktop.id === 'plasma' ? 'O KDE Plasma desta máquina será usado. Falta só o TigerVNC, que mostra a tela aqui.' : 'O XFCE desta máquina será usado. Falta só o TigerVNC, que mostra a tela aqui.', more)
  if (waylandOnly) return missing('O KDE Plasma desta máquina só tem a sessão Wayland, que não abre por aqui. Com a sessão X11 do Plasma ele é usado; sem ela, o OTG instala o XFCE ao lado, sem mexer no Plasma.', more)
  return missing(server ? 'Falta uma área de trabalho. O OTG instala o XFCE, que é leve.' : 'Faltam o XFCE, uma área de trabalho leve, e o TigerVNC, que mostra a tela aqui.', more)
}
