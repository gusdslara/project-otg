/** "1.10.0" is newer than "1.9.0", and "2.0.0-rc.1" is older than "2.0.0". A version that cannot be read is newer than nothing. */
export function isNewer(version: string | undefined, than: string | undefined): boolean {
  const [a, b] = [version, than].map(text => /^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(text ?? ''))
  if (!a || !b) return false
  const [mine, other] = [a, b].map(found => found[1]!.split('.').map(Number)) as [number[], number[]]
  for (let i = 0; i < Math.max(mine.length, other.length); i++) if ((mine[i] ?? 0) !== (other[i] ?? 0)) return (mine[i] ?? 0) > (other[i] ?? 0)
  if (!a[2] || !b[2]) return !a[2] && Boolean(b[2])
  return a[2].localeCompare(b[2], 'en', { numeric: true }) > 0
}
