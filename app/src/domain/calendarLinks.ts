/* A calendar block's links (#80): the event it follows plus the copies of the
   same meeting on the other connected calendars. Every place that tombstones
   an imported block, lifts a tombstone or names the calendars reads them here,
   so a meeting on two calendars is taken over, brought back and named whole. */

import type { Block, CalendarLink, ConnectedCalendar } from './types'

/** Every link of a calendar block, the followed copy first. */
export function linksOf(external: Block['external']): CalendarLink[] {
  if (!external) return []
  return [
    { calId: external.calId, eventId: external.eventId },
    ...(external.alsoOn ?? []).map(({ calId, eventId }) => ({ calId, eventId })),
  ]
}

/** `calId:eventId` for each link: the key the sync's tombstones use. */
export function linkKeys(external: Block['external']): string[] {
  return linksOf(external).map((l) => `${l.calId}:${l.eventId}`)
}

/** A calendar's name as a block reads it: "Google · Work (primary)" → "Work". */
function shortName(cal: ConnectedCalendar): string {
  return cal.name
    .replace(/^google\s*·\s*/i, '')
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
