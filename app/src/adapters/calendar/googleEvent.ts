/* Google Calendar event → RemoteEvent, pure (#27). The network shell
   (google.ts) is an I/O edge with no unit seam, so the mapping rules live here
   where they are tested: cancelled events drop, a date-only event arrives as
   an all-day entry (never skipped), a local midnight→midnight span is all-day
   too, an overnight span holds its evening and the next morning (two pieces),
   and only longer timed spans clamp to their first day. */

import { addDaysKey, dayKey, minOfDay } from '../../domain/time'
import { allDaySpan, midnightSpan, MORNING_PIECE, timedDays, type LocalPoint } from './allDay'
import type { RemoteEvent } from './types'

/** The slice of a Google Calendar v3 event MEW reads. */
export interface GEvent {
  id: string
  iCalUID?: string
  status?: string
  summary?: string
  start?: { dateTime?: string; date?: string }
  end?: { dateTime?: string; date?: string }
  extendedProperties?: { private?: Record<string, string> }
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/** An RFC3339 instant → the local day and minute it lands on. */
function fromISO(iso: string): LocalPoint {
  const d = new Date(iso)
  return { dayKey: dayKey(d), min: minOfDay(d) }
}

/** The event as the week holds it: none (cancelled, unreadable), one entry, or
    for an overnight span its evening and its next morning. */
export function mapGoogleEvent(e: GEvent, calId: string): RemoteEvent[] {
  if (e.status === 'cancelled') return []
  const base = {
    eventId: e.id,
    calId,
    title: e.summary ?? '(untitled)',
    mewBlockId: e.extendedProperties?.private?.mewBlockId,
    ...(e.iCalUID ? { iCalUID: e.iCalUID } : {}),
  }

  /* date-only: start.date is a calendar DATE, never an instant — parsed as ISO
     it is UTC midnight, which lands on the PREVIOUS day west of UTC. The key is
     the string itself. end.date is exclusive: the last covered day is the one
     before it (a missing or non-later end covers the start day alone). */
  if (!e.start?.dateTime && e.start?.date) {
    const first = e.start.date
    if (!DATE_ONLY.test(first)) return []
    const end = e.end?.date
    const last = end && DATE_ONLY.test(end) && end > first ? addDaysKey(end, -1) : first
    return [{ ...base, ...allDaySpan(first, last) }]
  }

  if (!e.start?.dateTime || !e.end?.dateTime) return []
  const start = fromISO(e.start.dateTime)
  const end = fromISO(e.end.dateTime)
  const midnight = midnightSpan(start, end)
  if (midnight) return [{ ...base, ...allDaySpan(midnight.firstKey, midnight.lastKey) }]
  const days = timedDays(start, end)
  /* MEW's own event comes back as itself: the week already holds its block,
     and the ledger reads the event's own id */
  const held = base.mewBlockId ? days.slice(0, 1) : days
  return held.map(({ morning, ...span }) => ({
    ...base,
    ...(morning ? { eventId: `${e.id}${MORNING_PIECE}` } : {}),
    ...span,
  }))
}
