import { spawn } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { Data } from '../common.ts'
import { cleanEnv, which } from '../system/exec.ts'

const runs = (file: string) => { try { accessSync(file, constants.X_OK); return statSync(file).isFile() } catch { return false } }
/** Where adb is: the one written in host.json, the one of the PATH, or the one of an Android SDK that nobody put in the PATH. */
export function findAdb({ adb }: Data): string | undefined {
  if (adb !== undefined) return typeof adb === 'string' && isAbsolute(adb) && runs(adb) ? adb : undefined
  const { ANDROID_HOME, ANDROID_SDK_ROOT } = process.env
  return which('adb') ?? [ANDROID_HOME, ANDROID_SDK_ROOT, join(homedir(), 'Android/Sdk')].filter(Boolean).map(folder => join(folder!, 'platform-tools/adb')).find(runs)
}

interface Limits { timeout: number; signal?: AbortSignal }
/** One call of adb. It never throws, and what goes in by `input` is in no argument, message or log. */
function call(file: string | undefined, args: string[], { timeout, signal, input = '' }: Limits & { input?: string }): Promise<string> {
  return new Promise(done => {
    if (!file || signal?.aborted) return done('')
    // The same server the agents of this machine talk to.
    const { ADB_SERVER_SOCKET, ADB_VENDOR_KEYS } = process.env
    const child = spawn(file, args, { env: cleanEnv({ ...(ADB_SERVER_SOCKET ? { ADB_SERVER_SOCKET } : {}), ...(ADB_VENDOR_KEYS ? { ADB_VENDOR_KEYS } : {}) }), stdio: 'pipe' })
    let said = ''
    const stop = () => { child.kill('SIGKILL') }, timer = setTimeout(stop, timeout)
    const end = () => { clearTimeout(timer); signal?.removeEventListener('abort', stop); for (const stream of [child.stdin, child.stdout, child.stderr]) stream.destroy(); done(said) }
    signal?.addEventListener('abort', stop, { once: true })
    for (const stream of [child.stdout, child.stderr]) { stream.setEncoding('utf8'); stream.on('data', (text: string) => { said = (said + text).slice(-4000) }) }
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    child.once('error', end)
    child.once('close', end)
    // The first call starts the server of adb, which may keep these pipes: what matters is that the call itself ended.
    child.once('exit', () => { setTimeout(end, 200).unref() })
  })
}

/** All that the OTG ever asks of adb. There is no kill-server here: it would take the emulators and the devices of everybody else. */
export const createAdb = (config: Data) => ({
  found: () => findAdb(config),
  /** adb ends well also when it did not pair, so what counts is what it says. The code goes by the standard input: the arguments are read by every user of the machine. */
  pair: async (address: string, code: string, limits: Limits) => /^(Enter pairing code: *)?Successfully paired/m.test(await call(findAdb(config), ['pair', address], { ...limits, input: code + '\n' })),
  /** A device that still has to accept the key of this machine is there, and get-state says when it does. */
  connect: async (address: string, limits: Limits) => /^((already )?connected to|failed to authenticate to) /m.test(await call(findAdb(config), ['connect', address], limits)),
  /** "device" is the only one that works. Nothing that adb writes goes on from here: only one of its own words. */
  state: async (address: string, limits: Limits) => /^(device|offline|unauthorized|authorizing|connecting|recovery|sideload|bootloader)\r?$/m.exec(await call(findAdb(config), ['-s', address, 'get-state'], limits))?.[1],
  disconnect: async (address: string, limits: Limits) => { await call(findAdb(config), ['disconnect', address], limits) },
})
