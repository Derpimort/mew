/* Task 106 (item 2, from task 90 item 5): Settings' meal row reads what the
   owner taught. The rule the day planner places a meal by (the newest flex
   rule, or an anchor with a length, whose name is the meal) gives the row its
   window and length, and a tap on the row writes that same rule again, its
   kind and name kept, so the newest record holds: one source for the chat,
   the row and the planner. Pure; it rides the Settings page's chunk. */

import { specValueText } from './planPrefs'
import { mealClassOf } from './sustenance'
import { fmtTime } from './time'
import type { PrefPayload, PrefSpec, ScaffoldMealId } from './types'

type MealSpec = Extract<PrefSpec, { t: 'flex' } | { t: 'anchor' }>
export type TaughtMeal = PrefPayload & { spec: MealSpec }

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

/** The meal's taught rule, newest first as the rulebook comes; null when the
    Settings knobs hold. */
export function taughtMeal(prefs: readonly PrefPayload[], meal: ScaffoldMealId): TaughtMeal | null {
  const hit = prefs.find(
    (p) =>
      mealClassOf(p.match) === meal &&
      (p.spec?.t === 'flex' || (p.spec?.t === 'anchor' && p.spec.durationMin != null))
  )
  return hit ? (hit as TaughtMeal) : null
}

/** The row's two buttons, in the rule's own terms. */
export function taughtMealText(t: TaughtMeal): { starts: string; length: string } {
  const s = t.spec
  if (s.t === 'anchor') return { starts: `at ${fmtTime(s.atMin)}`, length: `${s.durationMin} min` }
  return {
    starts: `starts ${fmtTime(s.earliestStartMin)} – ${fmtTime(s.latestStartMin)}`,
    length: s.minMin === s.maxMin ? `${s.minMin} min` : `${s.minMin}–${s.maxMin} min`,
  }
}

/** A tap on the row: the same rule with its start (the window keeps its
    width) or its length stepped to the next one in the list. A value off the
    list steps to the list's first. */
export function taughtMealNext(
  t: TaughtMeal,
  meal: ScaffoldMealId,
  which: 'starts' | 'length'
): PrefPayload {
  const step = (list: number[], now: number) => list[(list.indexOf(now) + 1) % list.length]
  const s = t.spec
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
