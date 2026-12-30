/* Task 106 (item 2): a stub for the red rows; the change fills it in. */

import type { PrefPayload, PrefSpec, ScaffoldMealId } from './types'

type MealSpec = Extract<PrefSpec, { t: 'flex' } | { t: 'anchor' }>
export type TaughtMeal = PrefPayload & { spec: MealSpec }

export function taughtMeal(
  _prefs: readonly PrefPayload[],
  _meal: ScaffoldMealId
): TaughtMeal | null {
  return null
}

export function taughtMealText(_t: TaughtMeal): { starts: string; length: string } {
  return { starts: '', length: '' }
}

export function taughtMealNext(
  t: TaughtMeal,
  _meal: ScaffoldMealId,
  _which: 'starts' | 'length'
): PrefPayload {
  return t
}
