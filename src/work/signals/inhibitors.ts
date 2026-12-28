import { run, which } from '../../system/exec.ts'
import type { Signal } from '../signal.ts'

const ABOUT = /shutdown|sleep|idle/
/** Somebody asked the system itself to stay on, such as a backup or `systemd-inhibit`. The ones that only delay the stop are always there and do not count. */
export const inhibitors: Signal = {
  everyMs: 60_000, failed: { text: 'Não deu para conferir quem pediu para a máquina ficar ligada.' },
  async read() {
    const program = which('systemd-inhibit')
    if (!program) return []
    const { code, out } = await run(program, ['--list', '--no-pager', '--json=short'])
    let rows: { who: string; what: string; mode: string }[]
    if (code === 0 && out.trim().startsWith('[')) rows = JSON.parse(out)
    else {
      // Before the version 248 there is only the table, and the names in it may have spaces.
      const table = await run(program, ['--list', '--no-pager'])
      if (table.code !== 0) throw new Error('systemd-inhibit')
      rows = table.out.split('\n').filter(line => /\sblock\s*$/.test(line)).map(line => ({ who: line.trim().split(/\s{2,}/)[0]!, what: ABOUT.exec(line)?.[0] ?? '', mode: 'block' }))
    }
    return rows.filter(({ mode, what }) => mode === 'block' && ABOUT.test(what)).map(({ who }) => ({ kind: 'hold' as const, what: { text: '{{name}} pediu para a máquina ficar ligada', params: { name: String(who).slice(0, 60) } }, project: null }))
  },
}
