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
  b: Pick<Block, 'title' | 'external' | 'takenFrom'>,
  calendars: readonly ConnectedCalendar[],
  title = b.title
): string {
  const from = wordsFrom(b)
  if (from == null) return title
  const name = calendars.find((c) => c.id === from)?.name
  return quoted(name == null ? 'calendar' : `calendar ${named(name)}`, title)
}

/** SEC 5b (task 163): the calendar a block's words came from: the one it follows, or
    the one MEW took it from as the owner's copy. */
export const wordsFrom = (b: Pick<Block, 'external' | 'takenFrom'>): string | undefined =>
  b.external?.calId ?? b.takenFrom

/** SEC 5b (task 163): a calendar's event as the owner's own copy: its link goes (the
    calendar keeps the original) and the copy keeps where its words came from. A block
    that is the owner's already comes back as it is. */
export const ownCopy = <T extends Block>(b: T): T =>
  b.external ? { ...b, external: undefined, takenFrom: b.external.calId } : b

/** The owner's copy back on its calendar ("put it back"): the link returns and the
    mark of where its words came from goes with it. */
export function relink<T extends Block>(b: T, link: NonNullable<Block['external']>): T {
  const { takenFrom: _from, ...rest } = b
  return { ...rest, external: { ...link } } as T
}
