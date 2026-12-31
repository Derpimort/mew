/* Task 90 item 6: a block placed inside the window the owner taught for a
   meal says so, and why the meal still fits there. Task 255: the meal's
   taught rule in any of its shapes (the one reader, taughtMealRule), so a
   taught time is named too. Pure; it rides the planner chunk (dayProposal
   re-exports it), and the receipt leaves the note out while that chunk is
   out. */

import { proposalDay } from './plannerTerms'
import { matchesPref, parseDurationValue, type LearnedRule } from './prefs'
import type { PlacementNote } from './preview'
import { mealClassOf, mealLengthFor, mealWindowFor, taughtMealRule } from './sustenance'
import { fmtTime } from './time'
import {
  DEFAULT_SUSTENANCE_MEALS,
  type Block,
  type PrefPayload,
  type ScaffoldMealId,
  type ScaffoldMealPlan,
} from './types'

/** What a meal's taught rule gives the note: where the meal may start
    (`lo`–`hi`), its shortest and longest length, the span a placed block
    sits in to be named, and the words for it. A window's room is its first
    clear start; a time's (a said time, or an anchor's) the clear start
    nearest it. A said time's meal is as long as the morning pass makes it
    (review M1). Null for a rule that is not its meal's taught one (a newer
    rule holds), or a said time with no length to look for room by. */
type Room = {
  lo: number
  hi: number
  minLen: number
  maxLen: number
  span: { startMin: number; endMin: number }
  /** the said time, for a time: the room nearest it */
  atMin: number | null
  where: string
}

function roomOf(p: PrefPayload, prefs: readonly PrefPayload[], sizes: MealSizes): Room | null {
  const cls = mealClassOf(p.match)
  const taught = cls ? taughtMealRule(prefs, cls) : null
  if (!cls || !taught || taught.rule !== p) return null
  if (taught.t === 'window') {
    const f = taught.spec
    return {
      lo: f.earliestStartMin,
      hi: f.latestStartMin,
      minLen: f.minMin,
      maxLen: f.maxMin,
      span: { startMin: f.earliestStartMin, endMin: f.latestStartMin },
      atMin: null,
      where: `in your ${fmtTime(f.earliestStartMin)}–${fmtTime(f.latestStartMin)} window for ${p.match}`,
    }
  }
  const at = taught.t === 'anchor' ? taught.spec.atMin : taught.atMin
  /* a said time's length is the morning pass's (lunch and dinner): a taught
     or learned length, else the owner's Settings length; another meal's is
     a taught length */
  const told = prefs.find((x) => x.kind === 'duration-default' && mealClassOf(x.match) === cls)
  const len =
    taught.t === 'anchor'
      ? taught.spec.durationMin
      : cls === 'lunch' || cls === 'dinner'
        ? mealLengthFor(cls, prefs, sizes.meals ?? DEFAULT_SUSTENANCE_MEALS, sizes.learned)
        : told
          ? parseDurationValue(told.value)
          : null
  if (len == null) return null
  const wins = mealWindowFor(cls, [p])
  const span = wins.find((w) => w.startMin <= at && at <= w.endMin) ?? wins[0]
  return {
    lo: span.startMin,
    hi: span.endMin - len,
    minLen: len,
    maxLen: len,
    span,
    atMin: at,
    where: `near your usual ${fmtTime(at)} for ${p.match}`,
  }
}

/** What sizes a said time's meal as the morning pass sizes it (review M1):
    the owner's Settings meals, and the learned rules. Absent, the defaults. */
export type MealSizes = {
  meals?: Record<ScaffoldMealId, ScaffoldMealPlan>
  learned?: LearnedRule[]
}

/** One note for each meal rule the owner taught (the meal's taught rule, in
    any of its shapes) that a placed block sits in, while the day has yet to
    hold that meal: the rule, and the room in it where the meal runs its
    shortest clear of the day's blocks, said at its longest that room holds.
    `blocks` holds the placed block. `fromMin`: the minute the room starts
    from (now, today). `sizes`: what sizes a said time's meal. A day that
    holds the meal (the placed block may be it) gets none. */
export function mealRoomNotes(
  placed: Block,
  blocks: readonly Block[],
  prefs: readonly PrefPayload[],
  fromMin = 0,
  sizes: MealSizes = {}
): PlacementNote[] {
  const day = proposalDay(blocks, placed.dayKey)
  return prefs.flatMap((p): PlacementNote[] => {
    const r = roomOf(p, prefs, sizes)
    if (!r) return []
    if (placed.startMin >= r.span.endMin || placed.endMin <= r.span.startMin) return []
    if (day.some((b) => matchesPref(b.title, p.match))) return []
    const busy = (s: number, e: number) => day.some((b) => b.startMin < e && s < b.endMin)
    /* a time's room may also end as a block begins (review M2) */
    const near = r.atMin
    const roomFrom = (min: number) => {
      const clear = [
        r.lo,
        ...(near != null ? [near, ...day.map((b) => b.startMin - r.minLen)] : []),
        ...day.map((b) => b.endMin),
      ]
        .map((s) => Math.max(s, min))
        .filter((s) => s >= r.lo && s <= r.hi && !busy(s, s + r.minLen))
      return near == null
        ? clear.sort((a, b) => a - b)[0]
        : clear.sort((a, b) => Math.abs(a - near) - Math.abs(b - near) || a - b)[0]
    }
    const from = Math.ceil(fromMin / 5) * 5
    const at = roomFrom(from)
    const time = r.atMin != null
    if (at == null) {
      /* today, the room may lie behind now: say that, true first (review
         round 1, n1), and "full" only for a window with room nowhere */
      const why =
        roomFrom(0) == null
          ? time
            ? 'there is no room near it that day'
            : 'that window is full that day'
          : from > r.hi
            ? time
              ? 'that time has passed for today'
              : 'that window has passed for today'
            : time
              ? 'the room near it is taken for the rest of today'
              : 'the rest of that window is taken today'
      return [{ kind: 'window', text: `it sits ${r.where}, and ${why}` }]
    }
    const next = Math.min(
      r.maxLen,
      ...day.filter((b) => b.startMin >= at).map((b) => b.startMin - at)
    )
    return [
      {
        kind: 'window',
        text: `it sits ${r.where}, and ${p.match} still fits${time ? '' : ' there'} at ${fmtTime(at)}–${fmtTime(at + next)}`,
      },
    ]
  })
}
