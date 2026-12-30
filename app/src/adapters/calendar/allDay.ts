/* All-day ingest rules (#27), shared by every calendar adapter so Google and
   ICS classify an entry the same way. An all-day entry is a fact about the
   day, not a claim on time: it rides the wire as dayKey (+ an inclusive
   endDayKey for a multi-day span) with a zero clock span. Exactly two shapes
   qualify — a date-only event, and a timed span from local midnight to a
   LATER day's local midnight (the corporate/imported OOO shape the old
   first-day clamp minted into 0:00–23:59). A timed span that runs into the
   next day holds that morning too (timedDays); a longer one keeps the
   first-day clamp. */

import { addDaysKey } from '../../domain/time'

/** The wire fields for an all-day entry covering firstKey … lastKey (inclusive). */
export function allDaySpan(
  firstKey: string,
  lastKey: string
): { dayKey: string; startMin: number; endMin: number; allDay: true; endDayKey?: string } {
  return {
    dayKey: firstKey,
    startMin: 0,
    endMin: 0,
    allDay: true,
    ...(lastKey > firstKey ? { endDayKey: lastKey } : {}),
  }
}

/** A local wall-clock point: the day it falls on and its minute of that day. */
export interface LocalPoint {
  dayKey: string
  min: number
}

/** The covered days of a timed span that runs from local midnight to a later
    day's local midnight — the end is exclusive, so the last covered day is the
    one before it. Null for every other span. */
export function midnightSpan(
  start: LocalPoint,
  end: LocalPoint
): { firstKey: string; lastKey: string } | null {
  if (start.min !== 0 || end.min !== 0 || end.dayKey <= start.dayKey) return null
  return { firstKey: start.dayKey, lastKey: addDaysKey(end.dayKey, -1) }
}

/** The id a timed span's next-morning piece takes: its event's own, marked,
    so each pull finds the same piece again and the two never fold together. */
export const MORNING_PIECE = '~morning'

/** The days a timed span holds, as wire pieces (task 82). Its own day from its
    start; a span that runs into the next day holds its evening to 24:00 and
    that morning from 0:00 until it ends, the way a typed range past midnight
    lands (an overnight flight leaves the next morning busy). One that ends at
    the next midnight holds its own day alone. A longer span keeps its first
    day alone, to 23:59, as before. */
export function timedDays(
  start: LocalPoint,
  end: LocalPoint
): { dayKey: string; startMin: number; endMin: number; morning?: true }[] {
  if (end.dayKey === start.dayKey)
    return [{ dayKey: start.dayKey, startMin: start.min, endMin: end.min }]
  if (end.dayKey !== addDaysKey(start.dayKey, 1))
    return [{ dayKey: start.dayKey, startMin: start.min, endMin: 23 * 60 + 59 }]
  const evening = { dayKey: start.dayKey, startMin: start.min, endMin: 24 * 60 }
  return end.min === 0
    ? [evening]
    : [evening, { dayKey: end.dayKey, startMin: 0, endMin: end.min, morning: true }]
}
