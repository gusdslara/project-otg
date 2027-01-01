import { once } from 'node:events'
import { chmodSync, rmSync, writeFileSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { temporaryFolder } from '../temporary.ts'

/** What one call of adb got: the arguments, as the system shows them to every user, and the standard input. */
export interface Call { args: string[]; input: string }

/**
 * A pretend adb. The program only hands what it got to this process, which plays the server of adb: it keeps the connections, and knows
 * the state of each address. It never reaches the real one.
 */
export async function pretendAdb() {
  const path = temporaryFolder('otg-adb-'), file = join(path, 'adb'), socket = join(path, 's')
  // /proc/self/cmdline is what ps shows.
  writeFileSync(join(path, 'adb.cjs'), `const fs = require('node:fs'), line = require('node:net').connect(${JSON.stringify(socket)});
const args = fs.readFileSync('/proc/self/cmdline', 'utf8').split('\\0').slice(2, -1);
const send = input => line.write(JSON.stringify({ args, input }) + '\\n');
if (args[0] === 'pair') process.stdin.once('data', data => send(String(data))); else send('');
let said = ''; line.on('data', data => { said += data }); line.on('end', () => { process.stdout.write(said); process.exit(0) });`)
  writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${join(path, 'adb.cjs')}" "$@"\n`)
  chmodSync(file, 0o700)
  const calls: Call[] = [], lines = new Map<string, Socket>(), states = new Map<string, string>()
  const world = { code: '482913', /** What get-state says of a device that answered. */ state: 'device', /** How long a disconnect takes. */ slow: 0 }
  /** Writes to the port and waits for what the phone says back. */
  const talk = (address: string, text: string): Promise<{ line: Socket; said: string }> => new Promise(done => {
    const [host, port] = address.split(':'), line = connect(Number(port), host), end = (said = '') => done({ line, said })
    line.on('error', () => {})
    line.once('connect', () => line.write(text))
    line.once('data', data => end(String(data)))
    line.once('close', () => { end(); if (lines.get(address) === line) states.set(address, 'offline') })
  })
  async function answer({ args, input }: Call): Promise<string> {
    const [name, address] = args
    if (name === 'pair') {
      const { line, said } = await talk(address, 'PAIR ' + input.trim())
      line.destroy()
      // The real one ends with 0 both ways.
      return said === 'YES' ? `Enter pairing code: Successfully paired to ${address} [guid=adb-x]\n` : 'Enter pairing code: Failed: Wrong password or connection was dropped.\n'
    }
    if (name === 'connect') {
      if (states.has(address)) return 'already connected to ' + address + '\n'
      const { line, said } = await talk(address, 'CNXN')
      if (said !== 'OKAY') { line.destroy(); return 'failed to connect to ' + address + '\n' }
      lines.set(address, line)
      states.set(address, world.state)
      return 'connected to ' + address + '\n'
    }
    if (name === '-s') return states.has(address) ? states.get(address) + '\n' : `error: device '${address}' not found\n`
    if (name === 'disconnect') { await wait(world.slow); const line = lines.get(address); lines.delete(address); states.delete(address); line?.destroy(); return 'disconnected ' + address + '\n' }
    return ''
  }
  const server = createServer(socket => {
    let heard = ''
    socket.on('error', () => {})
    socket.on('data', data => {
      heard += data
      if (!heard.endsWith('\n')) return
      const call = JSON.parse(heard) as Call
      calls.push(call)
      void answer(call).then(said => socket.end(said))
    })
  }).listen(socket)
  await once(server, 'listening')
  return {
    path, file, calls, lines, states, world,
    /** Since the last time it was asked. */
    said: () => calls.splice(0).map(({ args }) => args.join(' ')),
    close() { for (const line of lines.values()) line.destroy(); server.close(); rmSync(path, { recursive: true, force: true }) },
  }
}
