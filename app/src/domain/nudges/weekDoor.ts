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
    heaviest of the next three, or null). It runs in a store selector on every
    change, so it walks the chat from the newest without copying it. */
export function weekDoor(
  chat: readonly ChatMessage[],
  heavyDayKey: string | null
): WeekDoor | null {
  for (let i = chat.length - 1; i >= 0; i--) {
    const m = chat[i]
    if (waiting(m))
      return { id: m.id, dayKey: heavyDayKey ? String(m.payload?.dayKey ?? heavyDayKey) : null }
  }
  return null
}
