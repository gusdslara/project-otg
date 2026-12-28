/**
 * Watches what a viewer sends, only to know when somebody last used the keyboard or the mouse: the viewer asks for a new image all the
 * time, so counting bytes would say that everybody is always there. Nothing is changed or kept.
 */
export function watchInput(): (chunk: Buffer) => boolean {
  // The greeting of version 3.8 without a password: the version, the kind of security and whether to share.
  let left = Buffer.alloc(0), skip = 12 + 1 + 1, lost = false

  /** Size of the message at the start, 0 when more bytes are needed to know, -1 when this is not a message we know. */
  function size(data: Buffer): number {
    const needs = (bytes: number, of: () => number) => data.length < bytes ? 0 : of()
    switch (data[0]) {
      case 0: return 20
      case 2: return needs(4, () => 4 + 4 * data.readUInt16BE(2))
      case 3: return 10
      case 4: return 8
      // With more than eight buttons there is one byte more, and the first bit says so.
      case 5: return needs(2, () => data[1] & 0x80 ? 7 : 6)
      // A negative size is the extended clipboard.
      case 6: return needs(8, () => 8 + Math.abs(data.readInt32BE(4)))
      case 150: return 10
      case 248: return needs(9, () => 9 + data[8])
      case 250: return 4
      case 251: return needs(8, () => 8 + 16 * data[6])
      case 255: return 12
      default: return -1
    }
  }

  return chunk => {
    // Out of step, everything counts: better a desktop open for too long than one closed on somebody who is working.
    if (lost) return true
    let data = left.length ? Buffer.concat([left, chunk]) : chunk, used = false
    left = Buffer.alloc(0)
    while (data.length) {
      if (skip) { const cut = Math.min(skip, data.length); skip -= cut; data = data.subarray(cut); continue }
      const bytes = size(data)
      if (bytes < 0) { lost = true; return true }
      if (!bytes) break
      if ([4, 5, 6, 255].includes(data[0])) used = true
      skip = bytes
    }
    left = Buffer.from(data)
    return used
  }
}
