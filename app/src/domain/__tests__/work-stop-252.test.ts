/* Task 252: a work stop said in plain words ("I stop work at 16:45", a time-default the keyless
   floor writes, plainRules.ts parseWorkStop) is read by the planner's terms as its documented
   form is (the anchor the remember tool writes), so MEW's own moves keep it; and a standing time
   with a length and a weight is held where the day proposal holds it. Pure, keyless.

   Each claim has its guard: the documented form already gives the same answer, so a red at a
   claim is the plain form alone. Neutral fixtures. */

import { describe, expect, it } from 'vitest'
import type { PrefPayload } from '../types'
import { ownStarts, ruleBentBy } from '../mover'
import { plannerTermsFor, workStopMin } from '../plannerTerms'
import { parseWorkStop } from '../plainRules'
import { priorityPref } from '../planPrefs'
import { ritualTasks } from '../nudges/weekly'
import { localPrefState } from '../prefMerge'
import { asPlannerPrefs } from '../standing'

const STOP = 16 * 60 + 45
/* the plain form, as the keyless floor writes it */
const SAID = parseWorkStop('I stop work at 16:45')!
/* the documented form, as the remember tool writes it */
const DOCUMENTED: PrefPayload = {
  kind: 'anchor',
  match: 'work stop',
  value: 'starts 16:45',
  stated: 'work stop starts 16:45',
  spec: { t: 'anchor', atMin: STOP, toleranceMin: 0 },
}
/* an hour of work, 15:00–16:00 */
const REPORT = { title: 'report', tag: 'work' as const, startMin: 15 * 60, endMin: 16 * 60 }

describe('task 252: a work stop said in plain words is the one the planner reads (pure)', () => {
  it('(precondition) the plain form is what the floor writes: a time-default with no spec', () => {
    expect(SAID).toMatchObject({ kind: 'time-default', match: 'work stop', value: 'starts 16:45' })
    expect(SAID.spec).toBeUndefined()
  })

  it('the planner’s terms read it, as they read the documented form', () => {
    expect(workStopMin([DOCUMENTED]), '(guard) the documented form').toBe(STOP)
    expect(workStopMin([SAID]), 'the plain form: the same minute').toBe(STOP)
    expect(plannerTermsFor(REPORT, [SAID]), 'its terms for a work item').toEqual(
      plannerTermsFor(REPORT, [DOCUMENTED])
    )
  })

  it('a drag past the stop asks about it, as the documented form asks', () => {
    /* report dropped at 16:00, to run to 17:00 */
    expect(ruleBentBy(REPORT, 16 * 60, [DOCUMENTED]), '(guard) the documented form').toBe(
      'work stops at 16:45'
    )
    expect(ruleBentBy(REPORT, 16 * 60, [SAID]), 'the plain form asks the same').toBe(
      'work stops at 16:45'
    )
  })

  it('a drift keeps the work inside the stop: every start it allows ends the hour by 16:45', () => {
    const documented = ownStarts(REPORT, [DOCUMENTED])
    expect(documented, '(guard) the documented form').not.toBe('held')
    expect(
      (documented as { to: number }[]).every((r) => r.to + 60 <= STOP),
      '(guard) the documented form ends by 16:45'
    ).toBe(true)
    expect(ownStarts(REPORT, [SAID]), 'the plain form allows the same starts').toEqual(documented)
  })
})

describe('task 252: a standing time with a length and a weight is held by a drift (pure)', () => {
  /* "gym is always at 9am", "gym takes 60 min", and gym is the owner's first priority */
  const GYM = { title: 'gym', tag: 'health' as const, startMin: 9 * 60, endMin: 10 * 60 }
  const AT_NINE: PrefPayload = {
    kind: 'time-default',
    match: 'gym',
    value: 'starts 09:00',
    stated: 'gym is always at 9am',
  }
  const LENGTH: PrefPayload = {
    kind: 'duration-default',
    match: 'gym',
    value: '60m',
    stated: 'gym takes 60 min',
  }
  const FIRST = priorityPref('gym', 1, 'gym is my top priority')

  it('the day proposal’s standing time stays where it is', () => {
    expect(ownStarts(GYM, [AT_NINE, LENGTH, FIRST]), 'a drift leaves it at 9:00').toBe('held')
  })

  it('(guard) a usual time with no weight is a default, so a drift may move it', () => {
    expect(ownStarts(GYM, [AT_NINE, LENGTH])).not.toBe('held')
  })
})

describe('task 252: "plan my week" offers no block named for the work stop (pure)', () => {
  const titles = (prefs: PrefPayload[]) =>
    ritualTasks({ realisticBestH: 3, captures: [], prefs }).map((t) => t.title)
  const GYM: PrefPayload = {
    kind: 'time-default',
    match: 'gym',
    value: 'starts 07:00',
    stated: 'gym is always at 7am',
  }
  const READING: PrefPayload = {
    kind: 'time-default',
    match: 'reading',
    value: 'starts 21:00',
    stated: 'reading is always at 9pm',
  }

  it('(guard) the documented form is no habit', () => {
    expect(titles([DOCUMENTED])).not.toContain('Work stop')
  })

  it('the plain form is no habit either', () => {
    expect(titles([SAID]), 'no "Work stop" task').not.toContain('Work stop')
  })

  it('the stop takes none of the two habit places: two real habits keep both', () => {
    expect(titles([SAID, GYM, READING]), 'gym and reading are both offered').toEqual(
      expect.arrayContaining(['Gym', 'Reading'])
    )
  })
})

describe('task 252, review m1: the stop taught in both forms reads as the newer one (pure)', () => {
  /* the rulebook as the store builds it, newest first (prefMerge.ts localPrefState): the
     documented form at 18:00 and the plain words at 16:45, in the order given */
  const AT_SIX: PrefPayload = {
    ...DOCUMENTED,
    value: 'starts 18:00',
    stated: 'work stop starts 18:00',
    spec: { t: 'anchor', atMin: 18 * 60, toleranceMin: 0 },
  }
  const rulebook = (...told: PrefPayload[]) =>
    localPrefState(
      told.map((pref, n) => ({
        id: `told-${n}`,
        ts: n,
        kind: 'preference' as const,
        dayKey: '2026-06-09',
        pref: { source: 'stated' as const, ...pref },
      }))
    ).live
  const read = (prefs: PrefPayload[]) => ({
    terms: workStopMin(prefs),
    planner: workStopMin(asPlannerPrefs(prefs)),
  })

  it('the documented form first, the plain words after: every reader keeps 16:45', () => {
    expect(read(rulebook(AT_SIX, SAID)), 'the newer, plain words').toEqual({
      terms: STOP,
      planner: STOP,
    })
  })

  it('(guard) the plain words first, the documented form after: every reader keeps 18:00', () => {
    expect(read(rulebook(SAID, AT_SIX))).toEqual({ terms: 18 * 60, planner: 18 * 60 })
  })
})
