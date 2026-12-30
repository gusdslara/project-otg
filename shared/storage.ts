import type { Capability, Rule, Text } from './contract.ts'

/** The folder the OTG keeps inside the Drive. What the person already had there stays where it is, and is only read. */
export const DRIVE_ROOT = 'Project OTG'
/** Copies of the OTG, what left the disk of a machine, documents, and the files other projects hand out. */
export const DRIVE_FOLDERS = { backups: 'Backups', machines: 'Máquinas', documents: 'Documentos', releases: 'Lançamentos' } as const
/** The name of the Drive in rclone, the same in every machine. */
export const REMOTE = 'otg'

/** ok; refused: Google does not take the access any more, and it has to be connected again. */
export type DriveState = 'ok' | 'refused'
export interface StorageReport {
  drive?: { state: DriveState; account: string; since: number; used: number | null; total: number | null; link: string }
  /** The app of Google that was used the last time, so that connecting again does not ask for it. */
  app?: { tail: string }
  /** The files of the folder of releases have an address anybody can download from. */
  public: boolean
  machines: DriveMachine[]
  /** The last copy of the panel that went to the Drive. why: what stops it. */
  backup?: { at?: number; why?: Text }
}
export interface DriveMachine { id: string; state: 'ready' | 'preparing' | 'failed' | 'away' | 'old'; why?: Text; path?: string; seenAt?: number; /** Apps of Google already in the rclone of that machine. */ apps?: DriveApp[] }
export interface DriveApp { name: string; tail: string }
export interface DriveFile { id: string; name: string; folder: boolean; bytes: number | null; at: number; link: string }
export interface DriveList { path: string; items: DriveFile[]; /** Only the first ones are here. */ cut?: true; /** Where anybody downloads from, when this folder is public. */ address?: string }

/** What a machine tells of the Drive in it. */
export interface HostDrive { state: 'off' | 'preparing' | 'ready' | 'failed'; why?: Text; /** The folder of the Drive. Absent where the system cannot mount it: rclone still works. */ path?: string; backupAt?: number; apps: DriveApp[] }

const rule = (can: Capability, more: Omit<Rule, 'can'> = {}): Rule => ({ can, account: true, ...more })
export const STORAGE_ROUTES = {
  'GET storage': rule('machines.manage'), 'GET storage/files': rule('machines.manage'),
  // Nenhuma resposta traz a chave. from: usa o app do Google que já está no rclone daquela máquina.
  'POST storage/begin': rule('machines.manage', { elevate: 'fresh', audit: true }), 'POST storage/finish': rule('machines.manage', { elevate: 'hour', audit: true }),
  'PATCH storage': rule('machines.manage', { elevate: 'fresh', audit: true }), 'POST storage/machines': rule('machines.manage', { elevate: 'hour', audit: true }),
  'DELETE storage': rule('machines.manage', { elevate: 'fresh', audit: true }),
} satisfies Record<string, Rule>
