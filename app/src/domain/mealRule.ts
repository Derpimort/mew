/* Task 106 (item 2, from task 90 item 5): Settings' meal row reads what the
   owner taught. The rule the day planner places a meal by (the newest flex
   rule, anchor with a length, or said time whose name is the meal: task
   255's one reader) gives the row its window and length, and a tap on the
   row writes that same rule again, its kind and name kept, so the newest
   record holds: one source for the chat, the row and the planner. Pure; it
   rides the Settings page's chunk. */

import { specValueText } from './planPrefs'
import { parseTimeValue } from './prefs'
import { taughtMealRule } from './sustenance'
import { fmtTime } from './time'
import type { PrefPayload, PrefSpec, ScaffoldMealId } from './types'

type MealSpec = Extract<PrefSpec, { t: 'flex' } | { t: 'anchor' }>
/** a flex window or an anchor with a length (its spec), or a said time (a
    time-default, task 255) */
export type TaughtMeal = PrefPayload & ({ spec: MealSpec } | { kind: 'time-default' })

/** the starts a tap on the row steps through, per meal */
const STARTS: Record<ScaffoldMealId, number[]> = {
  lunch: [11.5 * 60, 12 * 60, 12.5 * 60, 13 * 60],
  dinner: [18 * 60, 18.5 * 60, 19 * 60],
}
/** the lengths a tap on the row steps through: the Settings row's own */
export const MEAL_LENGTHS: Record<ScaffoldMealId, number[]> = {
  lunch: [30, 45, 60],
  dinner: [45, 60, 90],
}

/** The meal's taught rule, newest first as the rulebook comes (task 255:
    the one reader every meal placer reads, taughtMealRule); null when the
    Settings knobs hold. */
export function taughtMeal(prefs: readonly PrefPayload[], meal: ScaffoldMealId): TaughtMeal | null {
  return (taughtMealRule(prefs, meal)?.rule as TaughtMeal | undefined) ?? null
}

/** The row's two buttons, in the rule's own terms. A said time holds no
    length (`length` null): the row's own length knob stays (task 255). */
export function taughtMealText(t: TaughtMeal): { starts: string; length: string | null } {
  const s = t.spec
  if (s?.t === 'anchor' && s.durationMin != null)
    return { starts: `at ${fmtTime(s.atMin)}`, length: `${s.durationMin} min` }
  if (s?.t === 'flex')
    return {
      starts: `starts ${fmtTime(s.earliestStartMin)} – ${fmtTime(s.latestStartMin)}`,
      length: s.minMin === s.maxMin ? `${s.minMin} min` : `${s.minMin}–${s.maxMin} min`,
    }
  const at = parseTimeValue(t.value)
  return { starts: at == null ? t.value : `at ${fmtTime(at)}`, length: null }
}

/** a said time's value, as the keyless floor writes it ("starts 11:30") */
const startsValue = (min: number) =>
  `starts ${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

/** A tap on the row: the same rule with its start (the window keeps its
    width) or its length stepped to the next one in the list. A value off the
    list steps to the list's first. A said time steps its time, kind and name
    kept; it holds no length, so a length step leaves it as it is (the row's
    own length knob is the tap there, task 255). */
export function taughtMealNext(
  t: TaughtMeal,
  meal: ScaffoldMealId,
  which: 'starts' | 'length'
): PrefPayload {
  const step = (list: number[], now: number) => list[(list.indexOf(now) + 1) % list.length]
  const s = t.spec
  if (s?.t !== 'flex' && !(s?.t === 'anchor' && s.durationMin != null)) {
    if (which === 'length') return t
    const value = startsValue(step(STARTS[meal], parseTimeValue(t.value) ?? -1))
    return {
      kind: t.kind,
      match: t.match,
      value,
      stated: `${t.match} ${value}`,
      source: 'stated',
    }
  }
  let spec: MealSpec
  if (which === 'starts' && s.t === 'anchor') spec = { ...s, atMin: step(STARTS[meal], s.atMin) }
  else if (which === 'starts' && s.t === 'flex') {
    const from = step(STARTS[meal], s.earliestStartMin)
    spec = {
      ...s,
      earliestStartMin: from,
      latestStartMin: from + s.latestStartMin - s.earliestStartMin,
    }
  } else if (s.t === 'anchor')
    spec = { ...s, durationMin: step(MEAL_LENGTHS[meal], s.durationMin ?? -1) }
  else {
    const len = step(MEAL_LENGTHS[meal], s.minMin === s.maxMin ? s.minMin : -1)
    spec = { ...s, minMin: len, maxMin: len }
  }
  const value = specValueText(spec)
  return {
    kind: t.kind,
    match: t.match,
    value,
    stated: `${t.match} ${value}`,
    spec,
    source: 'stated',
  }
}
