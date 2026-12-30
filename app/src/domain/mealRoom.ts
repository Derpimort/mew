/* Task 90 item 6: a block placed inside the window the owner taught for a
   meal says so, and why the meal still fits there. Pure; it rides the planner
   chunk (dayProposal re-exports it), and the receipt leaves the note out
   while that chunk is out. */

import { proposalDay } from './plannerTerms'
import { matchesPref } from './prefs'
import type { PlacementNote } from './preview'
import { mealClassOf } from './sustenance'
import { fmtTime } from './time'
import type { Block, PrefPayload } from './types'

/** One note for each meal window the owner taught (a flexible rule whose
    match is a meal) that a placed block sits in, while the day has yet to
    hold that meal: the window, and the first room in it where the meal runs
    its shortest clear of the day's blocks, said at its longest that room
    holds. `blocks` holds the placed block. `fromMin`: the minute the room
    starts from (now, today). A day that holds the meal (the placed block
    may be it) gets none. */
export function mealRoomNotes(
  placed: Block,
  blocks: readonly Block[],
  prefs: readonly PrefPayload[],
  fromMin = 0
): PlacementNote[] {
  const day = proposalDay(blocks, placed.dayKey)
  return prefs.flatMap((p): PlacementNote[] => {
    const f = p.spec?.t === 'flex' ? p.spec : null
    if (!f || !mealClassOf(p.match)) return []
    if (placed.startMin >= f.latestStartMin || placed.endMin <= f.earliestStartMin) return []
    if (day.some((b) => matchesPref(b.title, p.match))) return []
    const busy = (s: number, e: number) => day.some((b) => b.startMin < e && s < b.endMin)
    const roomFrom = (min: number) =>
      [f.earliestStartMin, ...day.map((b) => b.endMin)]
        .map((s) => Math.max(s, min))
        .filter((s) => s >= f.earliestStartMin && s <= f.latestStartMin)
        .sort((a, b) => a - b)
        .find((s) => !busy(s, s + f.minMin))
    const from = Math.ceil(fromMin / 5) * 5
    const at = roomFrom(from)
    const window = `your ${fmtTime(f.earliestStartMin)}–${fmtTime(f.latestStartMin)} window for ${p.match}`
    if (at == null) {
      /* today, the room may lie behind now: say that, true first (review
         round 1, n1), and "full" only for a window with room nowhere */
      const why =
        roomFrom(0) == null
          ? 'that window is full that day'
          : from > f.latestStartMin
            ? 'that window has passed for today'
            : 'the rest of that window is taken today'
      return [{ kind: 'window', text: `it sits in ${window}, and ${why}` }]
    }
    const next = Math.min(
      f.maxMin,
      ...day.filter((b) => b.startMin >= at).map((b) => b.startMin - at)
    )
    return [
      {
        kind: 'window',
        text: `it sits in ${window}, and ${p.match} still fits there at ${fmtTime(at)}–${fmtTime(at + next)}`,
      },
    ]
  })
}
