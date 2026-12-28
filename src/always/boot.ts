import { readFileSync } from 'node:fs'

/**
 * Which start of the machine this is: Linux makes a new one at each boot. Two services with the same one are in the same machine. Nothing is
 * made up where it cannot be read. OTG_BOOT_ID_FILE only exists for the tests, which cannot restart a machine.
 */
export function bootId(file = process.env.OTG_BOOT_ID_FILE || '/proc/sys/kernel/random/boot_id'): string | undefined {
  try {
    const id = readFileSync(file, 'utf8').trim()
    return /^[0-9a-f-]{8,64}$/i.test(id) ? id : undefined
  } catch { return undefined }
}
