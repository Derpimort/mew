/* Task 174 (A): a series' weekday moves. "move gym to friday from now on" or
   "… across the whole series" on a weekly series moves every open
   occurrence in scope by the same number of days (the one asked about lands
   on the day asked) and the rule's BYDAY names the new weekday in place of
   the old one. "from now on" (scope 'following') splits the series as a
   time change does (splitSeriesFrom): the earlier ones keep the old id under
   a rule that ends the day before; the ones in scope, on either weekday,
   take `newId` and the new rule. Pure: the executor writes the week it
   returns.

   Null where the weekday cannot simply move, and the caller moves the one
   day as before: no weekly rule, a rule every N weeks (its weeks' phase), a
   COUNT, a rule that already fires on the new day (two a day), or a move of
   a week or more. */

import { splitSeriesFrom, type Rrule, type Weekday } from './recurrence'
import { addDaysKey, fromDayKey } from './time'
import type { Block } from './types'

const CODES: Weekday[] = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const codeOf = (key: string): Weekday => CODES[fromDayKey(key).getDay()]

export interface SeriesDayMove {
  /** the week after the move */
  blocks: Block[]
  /** the occurrences that moved day, where they landed */
  moved: Block[]
  /** open occurrences before the one asked about, which keep their day */
  earlier: Block[]
  /** the rule the occurrences in scope carry now */
  rule: Rrule
}

export function moveSeriesDay(
  blocks: readonly Block[],
  target: Block,
  toKey: string,
  toStartMin: number | undefined,
  scope: 'following' | 'series',
  newId: string
): SeriesDayMove | null {
  const rule = target.rrule
  const rid = target.recurringBlockId
  const delta = Math.round(
    (fromDayKey(toKey).getTime() - fromDayKey(target.dayKey).getTime()) / 864e5
  )
  const from = codeOf(target.dayKey)
  const to = codeOf(toKey)
  const days = rule?.byday?.length ? rule.byday : [from]
  if (
    !rid ||
    rule?.freq !== 'WEEKLY' ||
    (rule.interval || 1) > 1 ||
    rule.count != null ||
    !delta ||
    Math.abs(delta) > 6 ||
    !days.includes(from) ||
    days.includes(to)
  )
    return null
  const split = scope === 'following' ? splitSeriesFrom(rule, target.dayKey) : null
  const base = split ? split.tail : rule
  const next: Rrule = {
    ...base,
    byday: days.map((d) => (d === from ? to : d)),
    /* a later weekday keeps its last occurrence inside the rule's end */
    ...(base.until ? { until: addDaysKey(base.until, Math.max(0, delta)) } : {}),
  }
  const id = scope === 'following' ? newId : rid
  const inScope = (b: Block) =>
    b.recurringBlockId === rid &&
    b.status === 'open' &&
    (scope === 'series' || b.dayKey >= target.dayKey)
  const moved: Block[] = []
  const out = blocks.map((b) => {
    if (inScope(b)) {
      const shift = codeOf(b.dayKey) === from
      const len = b.endMin - b.startMin
      const nb: Block = {
        ...b,
        ...(shift
          ? {
              dayKey: addDaysKey(b.dayKey, delta),
              ...(toStartMin != null ? { startMin: toStartMin, endMin: toStartMin + len } : {}),
            }
          : {}),
        recurringBlockId: id,
        rrule: next,
      }
      if (shift) moved.push(nb)
      return nb
    }
    /* the surviving head ends where the tail now starts */
    if (split && b.recurringBlockId === rid && b.status !== 'rolled' && b.dayKey < target.dayKey)
      return { ...b, rrule: split.head }
    return b
  })
  const earlier = blocks.filter(
    (b) => b.recurringBlockId === rid && b.status === 'open' && b.dayKey < target.dayKey
  )
  return { blocks: out, moved, earlier: scope === 'following' ? earlier : [], rule: next }
}
