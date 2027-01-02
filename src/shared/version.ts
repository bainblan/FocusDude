/** Compares versions such as 0.1.10 and 0.1.9 by their numbers. Anything that isn't a version is never newer. */
export function isNewer(version: string, than: string): boolean {
  const [a, b] = [version, than].map((v) => /^(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number))
  if (!a || !b) return false
  const i = a.findIndex((n, at) => n !== b[at])
  return i >= 0 && a[i] > b[i]
}
