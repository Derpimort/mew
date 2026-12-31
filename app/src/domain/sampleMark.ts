/* Task 233's mark on a sample block, and task 87's read of it. The seed
   (state/seed.ts) writes each block of the sample week with `sample`: the
   block's own print as seeded. A block whose print is still that one is the
   sample's; anything the owner changes on it makes it theirs. The calendar's
   push keeps the sample's blocks off a real calendar (domain/sampleWeek), and
   the Week, a block's card and its name show them marked as a sample (task
   87). This module is in main, for the marks the views draw; the sample
   week's plans stay in their own chunk with the seed (domain/sampleWeek). */

import type { Block } from './types'

/** What a block says that the owner can change: where and when it is, what
    it is called and tagged, whether it is held, and whether and when it was
    done. A field MEW writes by itself (its calendar refs, its estimate's
    source) is not in it, so no change of MEW's makes a sample block the
    owner's. */
export function samplePrint(
  b: Pick<
    Block,
    'title' | 'tag' | 'dayKey' | 'startMin' | 'endMin' | 'status' | 'protected' | 'completedAt'
  >
): string {
  return JSON.stringify([
    b.title,
    b.tag,
    b.dayKey,
    b.startMin,
    b.endMin,
    b.status,
    b.protected,
    b.completedAt ?? null,
  ])
}

/** A block of the sample week that still reads as it was seeded: the
    sample's, shown marked. One the owner moved, resized, renamed, retagged,
    held or finished is theirs, and shows no mark. A carry forward (task 87,
    review m2) leaves the original where it was, marked rolled, and the copy
    it makes on the new day is the owner's: the original stays the sample's,
    so "clear the sample" takes it and the owner's week never reads it. */
export const isSampleBlock = (b: Block): boolean =>
  b.sample !== undefined &&
  (b.sample === samplePrint(b) ||
    (b.status === 'rolled' && b.sample === samplePrint({ ...b, status: 'open' })))
