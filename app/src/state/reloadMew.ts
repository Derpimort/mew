/* "reload MEW" (lazy-load rule 7). A part of MEW that loads on first use and
   did not arrive comes back with a reload; trying again in the same page may
   fetch the same failure. One chip on the line that says so, shared by every
   first-use chunk (the calendar file, the palette, the review, the first-run
   seed, and the day planner's line). The tap waits for the store's pending
   writes before it reloads, so the week and the chats are kept. */

import type { ChatMessage, NudgeAction } from '../domain/types'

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

/** Wait for the writes, then reload. */
export async function reloadMew(
  settled: () => Promise<void>,
  reload: () => void = () => location.reload()
): Promise<void> {
  await settled()
  reload()
}
