/* "reload MEW" (lazy-load rule 7). A part of MEW that loads on first use and
   did not arrive comes back with a reload; trying again in the same page may
   fetch the same failure. One chip on the line that says so, shared by every
   first-use chunk (the calendar file, the palette, the review, the first-run
   seed, and the day planner's line). The tap waits for the store's pending
   writes before it reloads, so the week and the chats are kept. Task 109:
   then it asks whether what the write keeper holds goes with it; while this
   device refuses that too, the page stays and the store's line offers a
   copy first. */

import type { ChatMessage, NudgeAction } from '../domain/types'
import { leaveHolds } from './pendingWrites'

export const RELOAD_ACTION: NudgeAction = { id: 'reload', label: 'reload MEW', kind: 'primary' }

/** The chat line for a part that did not arrive, with its one chip. */
export function reloadOffer(id: string, body: string, ts: number): ChatMessage {
  return {
    id,
    role: 'nudge',
    body,
    ts,
    nudgeType: 'reload',
    nudgeLabel: 'one reload away',
    actions: [RELOAD_ACTION],
  }
}

/** Wait for the writes, then reload: once what is held goes with it, or
    `anyway` (the tap that follows the copy, task 109). Task 273: `settled`
    answering false keeps the page (its copy was refused, and it said so). */
export async function reloadMew(
  settled: () => Promise<unknown>,
  reload: () => void = () => location.reload(),
  anyway = false
): Promise<void> {
  if ((await settled()) === false || (!anyway && !(await leaveHolds()))) return
  reload()
}
