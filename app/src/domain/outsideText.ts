/* SEC 5 (task 120): a calendar event's title as the model reads it. Someone other
   than the owner wrote it (an invite, a shared or an imported calendar), so it names
   its calendar and arrives as one quoted line (quoted.ts). The calendar's own name is
   quoted the same way, since an imported .ics names itself. A block the owner made
   reads exactly as it is. Only what the model is sent changes: every screen and the
   keyless floor read titles as written. */

import { quoted } from './quoted'
import type { Block, ConnectedCalendar } from './types'

/* quoted()'s own quoting, without its bracketed source: `"Work"` */
const named = (name: string) => quoted('', name).slice('[] '.length)

/** `[calendar "Work"] "Quarterly review"` for a calendar's event; the owner's block
    as it is. `title` is the words to show (the whole title unless a reader shortens
    it). */
export function modelTitle(
  b: Block,
  calendars: readonly ConnectedCalendar[],
  title = b.title
): string {
  if (!b.external) return title
  const name = calendars.find((c) => c.id === b.external!.calId)?.name
  return quoted(name == null ? 'calendar' : `calendar ${named(name)}`, title)
}
