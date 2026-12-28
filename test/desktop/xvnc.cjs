#!/usr/bin/env node
// A pretend TigerVNC: it takes the same arguments and speaks just enough of RFB 3.8 to draw a plain screen. The first line of the file
// "modo", in the folder of this program, changes what it does: "eco", "despeja <MB>", "porta" or "falha".
const fs = require('node:fs'), net = require('node:net'), path = require('node:path')
const args = process.argv.slice(2), here = path.dirname(process.argv[1])
const mode = (() => { try { return fs.readFileSync(path.join(here, 'modo'), 'utf8').trim().split(' ') } catch { return [''] } })()
fs.appendFileSync(path.join(here, 'xvnc-args'), JSON.stringify(args) + '\n')
if (mode[0] === 'falha') { console.error('Fatal server error: could not open the keyboard'); process.exit(1) }
const after = name => args[args.indexOf(name) + 1], [width, height] = after('-geometry').split('x').map(Number)
if (!fs.readFileSync(after('-auth')).includes('MIT-MAGIC-COOKIE-1')) process.exit(2)

const screen = (left, top, wide, high, [r, g, b]) => {
  const head = Buffer.alloc(16)
  head.writeUInt16BE(1, 2); head.writeUInt16BE(left, 4); head.writeUInt16BE(top, 6); head.writeUInt16BE(wide, 8); head.writeUInt16BE(high, 10)
  const pixels = Buffer.alloc(wide * high * 4)
  for (let at = 0; at < pixels.length; at += 4) { pixels[at] = r; pixels[at + 1] = g; pixels[at + 2] = b }
  return Buffer.concat([head, pixels])
}
const server = net.createServer(socket => {
  socket.on('error', () => {})
  if (mode[0] === 'eco') return void socket.pipe(socket)
  if (mode[0] === 'despeja') {
    const block = Buffer.alloc(256 * 1024, 7)
    let left = Number(mode[1]) * 4
    const more = () => { while (left-- > 0) if (!socket.write(block)) return void socket.once('drain', more); socket.end() }
    return more()
  }
  let stage = 0, data = Buffer.alloc(0), drawn = false
  socket.write('RFB 003.008\n')
  socket.on('data', chunk => {
    data = Buffer.concat([data, chunk])
    for (;;) {
      const take = size => { if (data.length < size) return; const part = data.subarray(0, size); data = data.subarray(size); return part }
      if (stage === 0) { if (!take(12)) return; stage = 1; socket.write(Buffer.from([1, 1])) }
      else if (stage === 1) { if (!take(1)) return; stage = 2; socket.write(Buffer.alloc(4)) }
      else if (stage === 2) {
        if (!take(1)) return
        stage = 3
        const name = Buffer.from(after('-desktop')), init = Buffer.alloc(24)
        init.writeUInt16BE(width, 0); init.writeUInt16BE(height, 2)
        Buffer.from([32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 0, 8, 16]).copy(init, 4)
        init.writeUInt32BE(name.length, 20)
        socket.write(Buffer.concat([init, name]))
      } else {
        const type = data[0], size = type === 0 ? 20 : type === 2 ? data.length < 4 ? Infinity : 4 + 4 * data.readUInt16BE(2) : type === 3 ? 10 : type === 4 ? 8 : type === 5 ? data[1] & 0x80 ? 7 : 6 : type === 6 ? data.length < 8 ? Infinity : 8 + Math.abs(data.readInt32BE(4)) : 1
        const message = take(size)
        if (!message) return
        if (type === 3 && !drawn) { drawn = true; socket.write(screen(0, 0, width, height, [30, 90, 140])) }
        if (type === 4 || type === 5) fs.appendFileSync(path.join(here, 'entrada'), message.toString('hex') + '\n')
        if (type === 5 && message[1] & 5) socket.write(screen(Math.min(message.readUInt16BE(2), width - 20), Math.min(message.readUInt16BE(4), height - 20), 20, 20, message[1] & 1 ? [250, 200, 60] : [220, 60, 60]))
      }
    }
  })
})
if (mode[0] === 'porta') net.createServer().listen(0, '127.0.0.1')
server.listen(after('-rfbunixpath'), () => setTimeout(() => fs.writeSync(Number(after('-displayfd')), '7\n'), 30))
process.on('SIGTERM', () => process.exit(0))
