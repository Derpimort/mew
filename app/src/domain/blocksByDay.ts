import type { Block } from './types'

/** blocksForDay (week.ts) for every day at once (PERF 13): one pass over
    `blocks`, each day's list in blocksForDay's order. The Week reads its
    seven days from this, so a render costs one pass, not one per day. Its
    own module, so it rides the Week's chunk and main stays as it was. */
export function blocksByDay(blocks: readonly Block[]): Map<string, Block[]> {
  const days = new Map<string, Block[]>()
  for (const b of blocks) {
    if (b.status === 'rolled') continue
    const day = days.get(b.dayKey)
    if (day) day.push(b)
    else days.set(b.dayKey, [b])
  }
  for (const day of days.values())
    day.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin)
  return days
}
