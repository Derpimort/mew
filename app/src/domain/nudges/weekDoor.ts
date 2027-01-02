/* The Week's summary points at one nudge in the chat: "<day> wants a kinder
   shape — nudge in chat", or "something is waiting — nudge in chat". The tap
   opens the chat on that nudge (scrollToMsgId). */

import type { ChatMessage } from '../types'

export interface WeekDoor {
  /** the chat message the tap opens */
  id: string
  /** the day the words name, or null for "something is waiting" */
  dayKey: string | null
}

/** a nudge still waiting on the owner, with something to tap */
const waiting = (m: ChatMessage) =>
  m.role === 'nudge' && !m.resolved && (m.actions?.length ?? 0) > 0

/** What the summary's door names and opens, given the week's heavy day (the
    heaviest of the next three, or null). One nudge gives both, so the words
    never name a day whose nudge the tap does not open: the newest waiting
    right-size nudge for the heavy day, named by that day; with none, the
    newest waiting nudge of any kind, with no day named. It runs in a store
    selector on every change, so it walks the chat once, from the newest,
    without copying it. */
export function weekDoor(
  chat: readonly ChatMessage[],
  heavyDayKey: string | null
): WeekDoor | null {
  let newest: ChatMessage | null = null
  for (let i = chat.length - 1; i >= 0; i--) {
    const m = chat[i]
    if (!waiting(m)) continue
    if (
      heavyDayKey !== null &&
      m.nudgeType === 'right-size' &&
      String(m.payload?.dayKey) === heavyDayKey
    )
      return { id: m.id, dayKey: heavyDayKey }
    newest ??= m
  }
  return newest ? { id: newest.id, dayKey: null } : null
}
