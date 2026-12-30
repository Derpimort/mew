/* PERF 8 (task 119): the tool arguments' number readers, which the tool
   registry (tools.ts, in the first load) and the rules floor (rules.ts, in
   the keyless floor's chunk) share. */

export function clampInt(v: unknown, min: number, max: number, dflt: number): number {
  const n = typeof v === 'number' ? Math.round(v) : Number.NaN
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : dflt
}

/** A list_blocks `day` arg (from a tool call or a model intent) → the scope
    execListBlocks reads: a 0–13 day offset, or the whole week ahead. 'week' →
    the week; 'today'/'' → 0; 'tomorrow' → 1; a number (or numeric string) is a
    day offset; anything unrecognized falls to today (#333). */
export function parseListDay(v: unknown): number | 'week' {
  if (v === 'week') return 'week'
  if (typeof v === 'number') return clampInt(v, 0, 13, 0)
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase()
    if (s === 'week' || s === 'this week') return 'week'
    if (s === '' || s === 'today') return 0
    if (s === 'tomorrow') return 1
    const n = Number(s)
    if (Number.isFinite(n)) return clampInt(n, 0, 13, 0)
  }
  return 0
}
export function optInt(v: unknown, min: number, max: number): number | undefined {
  const n = typeof v === 'number' ? Math.round(v) : Number.NaN
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : undefined
}
