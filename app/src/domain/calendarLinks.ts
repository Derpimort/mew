/* A calendar block's links (#80): the event it follows plus the copies of the
   same meeting on the other connected calendars. Every place that tombstones
   an imported block, lifts a tombstone or names the calendars reads them here,
   so a meeting on two calendars is taken over, brought back and named whole. */

import type { Block, CalendarLink, ConnectedCalendar } from './types'

/** Every link of a calendar block, the followed copy first, each with the
    UID it holds (task 263). */
export function linksOf(external: Block['external']): CalendarLink[] {
  if (!external) return []
  const link = ({ calId, eventId, iCalUID }: CalendarLink): CalendarLink => ({
    calId,
    eventId,
    ...(iCalUID ? { iCalUID } : {}),
  })
  return [link(external), ...(external.alsoOn ?? []).map(link)]
}

/** `calId:eventId` for each link: the key the sync's tombstones use. */
export function linkKeys(external: Block['external']): string[] {
  return linksOf(external).map((l) => `${l.calId}:${l.eventId}`)
}

/** The id a timed event's next-morning piece takes (adapters/calendar/allDay.ts):
    its event's own, marked, so each pull finds the same piece again and the two
    never fold together. */
export const MORNING_PIECE = '~morning'

/** An overnight event is one thing to the owner, held as two pieces: its
    evening, and its next morning (`MORNING_PIECE`). A delete takes it whole
    (task 82): `targets` plus every piece of the same events that `blocks` holds,
    and the tombstone keys of both pieces, the evening's morning included when
    that morning lies past the week MEW holds. A move or an edit stays per piece. */
export function wholeEvents(
  blocks: Block[],
  targets: Block[]
): { blocks: Block[]; keys: string[] } {
  const base = (key: string) =>
    key.endsWith(MORNING_PIECE) ? key.slice(0, -MORNING_PIECE.length) : key
  const pieced = (b: Block) =>
    linkKeys(b.external).some((k) => k.endsWith(MORNING_PIECE)) || b.endMin === 24 * 60
  const events = new Set(targets.filter(pieced).flatMap((b) => linkKeys(b.external).map(base)))
  const ids = new Set(targets.map((b) => b.id))
  const siblings = blocks.filter(
    (b) => !ids.has(b.id) && pieced(b) && linkKeys(b.external).some((k) => events.has(base(k)))
  )
  const all = [...targets, ...siblings]
  const keys = all.flatMap((b) => linkKeys(b.external))
  for (const e of events) keys.push(e, `${e}${MORNING_PIECE}`)
  return { blocks: all, keys: [...new Set(keys)] }
}

/** A calendar's name as a block reads it: "Google · Work (primary)" → "Work",
    and an imported file's "ICS · Family" → "Family" (task 99). */
export function shortName(cal: ConnectedCalendar): string {
  return cal.name
    .replace(/^(?:google|ics)\s*·\s*/i, '')
    .replace(/\s*\(primary\)\s*$/i, '')
    .trim()
}

/** "on Work and Family": the calendars carrying a meeting that sits on more
    than one of them, in the order Settings lists them; null for one. */
export function carriedBy(
  b: Pick<Block, 'external'>,
  calendars: readonly ConnectedCalendar[]
): string | null {
  const ids = new Set(linksOf(b.external).map((l) => l.calId))
  if (ids.size < 2) return null
  const names = calendars.filter((c) => ids.has(c.id)).map(shortName)
  if (names.length < 2) return null
  const last = names.pop()!
  return `on ${names.join(', ')} and ${last}`
}
