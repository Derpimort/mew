/* Task 256 (8a, every reader): a budget kept with words only (the remember
   tool's spec refused or left out) is read as the same budget with its spec,
   by every place that reads a budget: the ledger and its lookup, the fit
   check's daily floor, the day proposal's daily share, its session caps (a
   piece left out, a float's title), the week plan and the budgets tap. Each
   row reads one budget twice, with its spec and as its twin (the spec's own
   words, no spec), and asks the same answer; a premise first shows the
   spec'd answer is not empty. Neutral fixtures, with lengths whose words read
   back whole ("1.5h", not "1.2h"). Rows red first. */

import { describe, expect, it } from 'vitest'
import { proposeDay, type DayCtx } from '../dayProposal'
import { fitCheck } from '../fit'
import { budgetFor, budgetLedger } from '../ledger'
import { budgetText } from '../planPrefs'
import { budgetsTap } from '../planningContext'
import { fromDayKey, weekKeys } from '../time'
import type { PrefPayload, PrefSpec } from '../types'
import { weekPlan } from '../weekProposal'
import { HOURS, SAT, TUE, at, block, rule } from './referenceDay'

type BudgetSpec = Extract<PrefSpec, { t: 'budget' }>
const MON = '2026-06-08'

/** the same budget kept with words only: its spec's own words, and no spec */
const twin = (p: PrefPayload): PrefPayload => {
  const { spec, ...rest } = p
  return { ...rest, value: budgetText(spec as BudgetSpec) }
}

const GAMING = rule('budget', 'gaming', { t: 'budget', unit: 'count', cap: 4 })
const PARTNER = rule('budget', 'partner time', {
  t: 'budget',
  unit: 'min',
  floor: 7 * 60,
  dailyFloorMin: 60,
  days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
})
const CAP_ONE = rule('budget', 'gaming', { t: 'budget', unit: 'count', cap: 1 })
const FITNESS = rule('budget', 'fitness', { t: 'budget', unit: 'count', floor: 3 })
const READING = rule('budget', 'reading', {
  t: 'budget',
  unit: 'min',
  floor: 90,
  dailyFloorMin: 30,
  days: ['sat', 'sun'],
})

const dinner = rule('anchor', 'dinner', {
  t: 'anchor',
  atMin: at(18, 45),
  durationMin: 45,
  toleranceMin: 0,
})
const ctx: DayCtx = { todayKey: MON, nowMin: 0, hours: HOURS, meals: null }
/** a gaming session already this week, on Monday evening */
const monday = block('Gaming', at(20), at(21), { dayKey: MON, tag: 'private' })
const day = (rules: PrefPayload[]) => proposeDay([monday], TUE, rules, ctx)?.recommended.pieces

describe('task 256 (8a): every budget reader reads a budget kept with words only', () => {
  it('the ledger counts it', () => {
    const week = weekKeys(fromDayKey(TUE))
    const kept = budgetLedger([], [GAMING, PARTNER], week, TUE)
    expect(kept.length, 'SPEC: each spec’d budget is a line').toBe(2)
    expect(budgetLedger([], [twin(GAMING), twin(PARTNER)], week, TUE)).toEqual(kept)
  })

  it('the ledger’s lookup finds it, with the spec its words hold', () => {
    expect(budgetFor([twin(GAMING)], 'gaming')?.spec).toEqual(GAMING.spec)
  })

  it('the fit check counts its daily floor', () => {
    const parts = (prefs: PrefPayload[]) => fitCheck([], TUE, prefs, HOURS).parts
    expect(parts([PARTNER]).length, 'SPEC: the spec’d floor is a part').toBe(1)
    expect(parts([twin(PARTNER)])).toEqual(parts([PARTNER]))
  })

  it('the day proposal gives it its daily share', () => {
    const share = (rules: PrefPayload[]) =>
      (day(rules) ?? []).filter((x) => x.from === 'budget').map((x) => [x.title, x.startMin])
    expect(share([dinner, PARTNER]).length, 'SPEC: the spec’d budget has a share').toBe(1)
    expect(share([dinner, twin(PARTNER)])).toEqual(share([dinner, PARTNER]))
  })

  it('a session budget at its cap leaves its piece out of the day', () => {
    const GAME = rule('flex', 'gaming', {
      t: 'flex',
      minMin: 45,
      maxMin: 45,
      earliestStartMin: at(19),
      latestStartMin: at(20),
    })
    const titles = (rules: PrefPayload[]) => (day(rules) ?? []).map((x) => x.title)
    expect(titles([dinner, GAME]), 'SPEC: with no cap, gaming has its piece').toContain('Gaming')
    expect(titles([dinner, GAME, CAP_ONE]), 'SPEC: at its cap, it has none').not.toContain('Gaming')
    expect(titles([dinner, GAME, twin(CAP_ONE)])).toEqual(titles([dinner, GAME, CAP_ONE]))
  })

  it('a float drops a use whose session budget is at its cap', () => {
    const FLOAT = rule('float', 'evening float', {
      t: 'float',
      startMin: at(20),
      endMin: at(21),
      uses: ['gaming', 'reading'],
    })
    const title = (rules: PrefPayload[]) => day(rules)?.find((x) => x.from === 'float')?.title
    expect(title([FLOAT, CAP_ONE]), 'SPEC: the cap changes the title').not.toBe(title([FLOAT]))
    expect(title([FLOAT, twin(CAP_ONE)])).toBe(title([FLOAT, CAP_ONE]))
  })

  it('the week plan places what it asks', () => {
    const tools = { proposeDay: () => null, tagOf: () => 'private' as const }
    const pieces = (prefs: PrefPayload[]) =>
      weekPlan(
        [],
        prefs,
        { todayKey: SAT, nowMin: 0, hours: HOURS, meals: null },
        { items: [] },
        tools
      )
        .all.filter((p) => /^reading$/i.test(p.title))
        .map((p) => [p.dayKey, p.startMin, p.endMin])
    expect(pieces([READING]).length, 'SPEC: the spec’d budget places pieces').toBeGreaterThan(0)
    expect(pieces([twin(READING)])).toEqual(pieces([READING]))
  })

  it('the budgets tap offers the week it still asks', () => {
    const tap = (prefs: PrefPayload[]) =>
      budgetsTap({ blocks: [], prefs, todayKey: TUE, hours: HOURS }, 'fitness')
    expect(tap([FITNESS]), 'SPEC: the spec’d budget still asks').not.toBeNull()
    expect(tap([twin(FITNESS)])).toEqual(tap([FITNESS]))
  })
})
