import type { DesktopState } from '../../shared/contract.ts'
import { distro, downloadOf } from '../system/distro.ts'
import { run } from '../system/exec.ts'
import { XFCE_RAM, type Look } from './look.ts'

export interface Cost { downloadBytes?: number; diskBytes?: number }
const UNITS: Record<string, number> = { B: 1, kB: 1000, KB: 1000, MB: 1e6, GB: 1e9 }

/** What apt says it would download and occupy, with what this machine already has. It answers "no" to itself, so nothing changes. */
export async function aptCost(packages: string[]): Promise<Cost> {
  if (distro().family !== 'debian' || !packages.length) return {}
  const { out } = await run('apt-get', ['install', '--assume-no', '--no-install-recommends', '--no-remove', '-o', 'Debug::NoLocking=true', ...packages], { timeout: 30_000 })
  const disk = /After this operation, ([\d,.]+) (B|kB|KB|MB|GB) of additional disk space/.exec(out)
  return { downloadBytes: downloadOf(out), diskBytes: disk ? Math.round(Number(disk[1].replaceAll(',', '')) * UNITS[disk[2]]) : undefined }
}

export const installable = (found: Look) => Boolean(found.packages?.length)
export const ramOf = (found: Look) => found.desktop?.ramBytes ?? XFCE_RAM

let kept: { key: string; at: number; cost: Cost } | undefined, asking = ''
/** What is known now; the first time it is asked in the background, and `later` is called when it comes. */
export function costOf(found: Look, later: () => void): NonNullable<DesktopState['install']> {
  const packages = found.packages ?? [], key = packages.join(' ')
  if ((kept?.key !== key || Date.now() - kept.at > 30 * 60_000) && asking !== key) {
    asking = key
    void aptCost(packages).then(cost => { kept = { key, at: Date.now(), cost }; if (cost.downloadBytes !== undefined) later() }).finally(() => { asking = '' })
  }
  const downloadBytes = kept?.key === key ? kept.cost.downloadBytes : undefined
  return { ...(downloadBytes === undefined ? {} : { downloadBytes }), ramBytes: ramOf(found) }
}
