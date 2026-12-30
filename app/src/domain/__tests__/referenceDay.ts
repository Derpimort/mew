/* The neutral reference day (PLANNER slice 3): a standard weekday from the
   reference scenario — anchors with tolerance, flexible pieces with ranges, a
   float, budgets with daily floors — against hours of 05:30–22:00. Shared by
   fit.test.ts and the store's planning-context test. Its sums: held 580 min;
   at the minimums 990 (the hours exactly), at the maximums 1110 (2h over). */

import type { Block, PlannableHours, PrefPayload, PrefSpec } from '../types'

export const TUE = '2026-06-09'
export const SAT = '2026-06-13'
export const HOURS: PlannableHours = { startMin: 5 * 60 + 30, endMin: 22 * 60 }
export const at = (h: number, m = 0) => h * 60 + m

let n = 0
export function block(
  title: string,
  startMin: number,
  endMin: number,
  over: Partial<Block> = {}
): Block {
  return {
    id: `b${n++}`,
    title,
    tag: 'work',
    dayKey: TUE,
    startMin,
    endMin,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}
export const rule = (kind: PrefPayload['kind'], match: string, spec: PrefSpec): PrefPayload => ({
  kind,
  match,
  value: match,
  stated: match,
  spec,
  source: 'stated',
})

/* the day's blocks: work either side of lunch, and the afternoon's personal time */
export const DAY: Block[] = [
  block('Work', at(8, 20), at(11)),
  block('Work', at(11, 45), at(16, 45)),
  block('Personal time', at(16, 45), at(18, 45), { tag: 'private' }),
]
/* the reference scenario's rules, neutral */
export const RULES: PrefPayload[] = [
  rule('priority', 'fitness', { t: 'priority', rank: 1 }),
  rule('priority', 'paperwork', { t: 'priority', rank: 2 }),
  rule('anchor', 'wake', { t: 'anchor', atMin: at(5, 30), durationMin: 15, toleranceMin: 30 }),
  rule('anchor', 'workout', { t: 'anchor', atMin: at(5, 45), durationMin: 60, toleranceMin: 15 }),
  rule('anchor', 'work start', { t: 'anchor', atMin: at(8, 20), toleranceMin: 0 }),
  rule('anchor', 'dinner', { t: 'anchor', atMin: at(18, 45), durationMin: 45, toleranceMin: 15 }),
  rule('anchor', 'screens off', {
    t: 'anchor',
    atMin: at(21, 15),
    durationMin: 45,
    toleranceMin: 15,
  }),
  rule('anchor', 'bedtime', { t: 'anchor', atMin: at(22), toleranceMin: 30 }),
  rule('flex', 'morning personal time', {
    t: 'flex',
    minMin: 75,
    maxMin: 125,
    earliestStartMin: at(6, 45),
    latestStartMin: at(7),
  }),
  rule('flex', 'breakfast', {
    t: 'flex',
    minMin: 20,
    maxMin: 30,
    earliestStartMin: at(7),
    latestStartMin: at(8),
  }),
  rule('flex', 'lunch', {
    t: 'flex',
    minMin: 45,
    maxMin: 60,
    earliestStartMin: at(11),
    latestStartMin: at(13, 30),
  }),
  rule('flex', 'gaming', {
    t: 'flex',
    minMin: 45,
    maxMin: 45,
    earliestStartMin: at(16, 45),
    latestStartMin: at(18),
    skippable: true,
  }),
  rule('float', 'evening float', {
    t: 'float',
    startMin: at(20, 30),
    endMin: at(21, 15),
    uses: ['paperwork', 'light personal tasks', 'gaming', 'partner time'],
  }),
  rule('budget', 'personal time', {
    t: 'budget',
    unit: 'min',
    floor: 21 * 60,
    target: 25 * 60,
    dailyFloorMin: 60,
  }),
  rule('budget', 'partner time', { t: 'budget', unit: 'min', floor: 7 * 60, dailyFloorMin: 60 }),
  rule('budget', 'gaming', { t: 'budget', unit: 'count', floor: 3, cap: 4 }),
  rule('if-then', 'open midday', {
    t: 'if-then',
    when: 'a full 12:00–13:30',
    then: 'lunch at 11:00',
  }),
]
