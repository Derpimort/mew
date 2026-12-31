/* Task 107: a block keeps why it stands where it is (BlockWhy, types.ts).
   RED stub: the rows name what withWhy and stampNew write. */

import type { Block, BlockWhy } from './types'

/** The reason on block `id`, for the place it stands at now. */
export function withWhy(
  blocks: readonly Block[],
  _id: string,
  _why: Omit<BlockWhy, 'day' | 'start'>
): Block[] {
  return [...blocks]
}

/** A block new to the week with no reason gets the day it came. */
export function stampNew(_prev: readonly Block[], next: Block[], _todayKey: string): Block[] {
  return next
}
