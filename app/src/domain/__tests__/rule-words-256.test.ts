/* Task 256: a rule kept with words only is read from its words, so no kept
   rule is one the planner cannot read; an anchor standing time is a habit
   for "plan my week" as a plain one is. The model's remember tool can keep
   these shapes (its spec refused or left out); keyless talk writes none of
   them. Neutral fixtures. Rows red first; the guards hold on the head. */

import { describe, expect, it } from 'vitest'
import { ritualTasks } from '../nudges/weekly'
import { parseBudget, priorityPref } from '../planPrefs'
import { orderFor, plannerTermsFor, rankFor } from '../plannerTerms'
import { weightOf } from '../standing'
import type { PrefPayload } from '../types'

const words = (kind: PrefPayload['kind'], match: string, value: string): PrefPayload => ({
  kind,
  match,
  value,
  stated: `${match} ${value}`,
})
const GYM = { title: 'gym', tag: 'health' as const }

describe('task 256 (8a): a budget kept with words only is read from its words', () => {
  const BUDGET = words('budget', 'gym', '3 sessions a week')

  it('the planner terms carry it', () => {
    expect(plannerTermsFor(GYM, [BUDGET])?.budget).toEqual({
      match: 'gym',
      spec: { t: 'budget', unit: 'count', target: 3 },
    })
  })

  it('it gives the thing weight, as a budget with a spec does', () => {
    expect(weightOf('gym', [BUDGET])?.budget).toEqual({ t: 'budget', unit: 'count', target: 3 })
  })

  it('(guard) a budget with a spec reads as before', () => {
    const kept = parseBudget('about 3 sessions of gym a week')!
    expect(plannerTermsFor(GYM, [kept])?.budget).toEqual({ match: kept.match, spec: kept.spec })
  })

  it('(guard) words that hold no budget give none', () => {
    expect(plannerTermsFor(GYM, [words('budget', 'gym', 'when I can')])).toBeNull()
  })
})

describe('task 256 (8b): an ordering in other words is read from its words', () => {
  it('"comes after walk" follows the walk', () => {
    expect(orderFor('paperwork', [words('ordering', 'paperwork', 'comes after walk')])).toEqual({
      match: 'paperwork',
      after: 'walk',
    })
  })

  it('"should go before lunch" comes before lunch', () => {
    expect(orderFor('stretch', [words('ordering', 'stretch', 'should go before lunch')])).toEqual({
      match: 'stretch',
      before: 'lunch',
    })
  })

  it('(guard) "after walk" reads as before', () => {
    expect(orderFor('paperwork', [words('ordering', 'paperwork', 'after walk')])).toEqual({
      match: 'paperwork',
      after: 'walk',
    })
  })

  it('(guard) words that name no order give none', () => {
    expect(orderFor('paperwork', [words('ordering', 'paperwork', 'whenever it suits')])).toBeNull()
  })
})

describe('task 256 (8c): a priority with no number takes the next rank', () => {
  const MOST = words('priority', 'gym', 'matters most')

  it('alone, it is first', () => {
    expect(rankFor(GYM, [MOST])).toBe(1)
  })

  it('after the numbered ones, it is the next', () => {
    const prefs = [
      MOST,
      priorityPref('paperwork', 1, 'paperwork first'),
      priorityPref('reading', 2, 'reading second'),
    ]
    expect(rankFor(GYM, prefs)).toBe(3)
    /* (guard) the numbered ones keep their numbers */
    expect(rankFor({ title: 'paperwork', tag: 'work' }, prefs)).toBe(1)
    expect(rankFor({ title: 'reading', tag: 'private' }, prefs)).toBe(2)
  })

  it('(guard) a number in the words is its rank, as before', () => {
    expect(rankFor(GYM, [words('priority', 'gym', 'priority 2')])).toBe(2)
  })
})

describe('task 256 (8d): an anchor standing time is a habit for "plan my week"', () => {
  const anchor = (match: string, at: string, atMin: number): PrefPayload => ({
    ...words('anchor', match, `at ${at}`),
    spec: { t: 'anchor', atMin, toleranceMin: 15 },
  })
  const titles = (prefs: PrefPayload[]) =>
    ritualTasks({ realisticBestH: 3, captures: [], prefs }).map((t) => t.title)

  it('an anchor at 9:00 names a Gym task', () => {
    expect(titles([anchor('gym', '09:00', 540)])).toContain('Gym')
  })

  it('(guard) a plain time names one, as before', () => {
    expect(titles([words('time-default', 'gym', 'starts 07:00')])).toContain('Gym')
  })

  it('(guard) the work stop is no habit in either form', () => {
    expect(titles([anchor('work stop', '16:45', 1005)])).not.toContain('Work stop')
    expect(titles([words('time-default', 'work stop', 'starts 16:45')])).not.toContain('Work stop')
  })
})
