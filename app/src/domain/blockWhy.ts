/* Task 107: a block keeps why it stands where it is (BlockWhy, types.ts), so
   "why is X there?" answers after the receipt has scrolled away. The steps
   that place or move a block write it with withWhy. The store's write path
   gives a block new to the week that comes with none the day it came
   (stampNew), so a block from a step that keeps no reason yet never reads
   as one from before reasons were kept. Pure. */

import type { Block, BlockWhy } from './types'

/** The reason on block `id`, for the place it stands at now. */
export function withWhy(
  blocks: readonly Block[],
  id: string,
  why: Omit<BlockWhy, 'day' | 'start'>
): Block[] {
  return blocks.map((b) =>
    b.id === id ? { ...b, why: { ...why, day: b.dayKey, start: b.startMin } } : b
  )
}

/** A block new to the week with no reason gets the day it came and nothing
    it cannot know: who placed it, or why. A calendar's event is the
    calendar's, and a block already here keeps what it has. */
export function stampNew(prev: readonly Block[], next: Block[], todayKey: string): Block[] {
  const had = new Set(prev.map((b) => b.id))
  let out: Block[] | null = null
  next.forEach((b, i) => {
    if (b.why || b.external || had.has(b.id)) return
    out ??= [...next]
    out[i] = { ...b, why: { act: 'placed', on: todayKey, day: b.dayKey, start: b.startMin } }
  })
  return out ?? next
}
