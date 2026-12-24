export interface DiffLine { kind: 'add' | 'remove' | 'context' | 'hunk'; text: string; old?: number; new?: number }

/** Lê um patch unificado. Cabeçalhos de arquivo são descartados: o caminho já aparece no título. */
export function parsePatch(patch: string): DiffLine[] {
  const lines: DiffLine[] = []
  let old = 0, next = 0, inside = false
  for (const line of patch.replace(/\n$/, '').split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(line)
    if (hunk) { old = Number(hunk[1]); next = Number(hunk[2]); inside = true; lines.push({ kind: 'hunk', text: hunk[3] ?? '' }); continue }
    if (!inside || line.startsWith('\\')) continue
    if (line.startsWith('diff --git')) { inside = false; continue }
    if (line.startsWith('+')) lines.push({ kind: 'add', text: line.slice(1), new: next++ })
    else if (line.startsWith('-')) lines.push({ kind: 'remove', text: line.slice(1), old: old++ })
    else lines.push({ kind: 'context', text: line.slice(1), old: old++, new: next++ })
  }
  return lines
}
