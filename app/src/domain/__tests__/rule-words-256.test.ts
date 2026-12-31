/* Task 256: a rule kept with words only is read from its words, so no kept
   rule is one the planner cannot read; an anchor standing time is a habit
   for "plan my week" as a plain one is. The model's remember tool can keep
   these shapes (its spec refused or left out); keyless talk writes none of
   them. Neutral fixtures. Rows red first; the guards hold on the head. */

import { describe, expect, it } from 'vitest'
import { ritualTasks } from '../nudges/weekly'
import { memoryConsole } from '../console'
import type { Insights } from '../insights'
import { parseBudget, priorityLine, priorityPref } from '../planPrefs'
import { orderFor, outranks, plannerTermsFor, rankFor } from '../plannerTerms'
import { seriesNamed } from '../seriesNamed'
import { weightOf } from '../standing'
import type { PrefPayload } from '../types'
import { block } from './referenceDay'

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

  /* review n3: the verbs skipped before "after"/"before" hold no negation */
  it.each(['should not go before lunch', 'never after walk'])(
    '(guard) "%s" gives none',
    (value) => {
      expect(orderFor('paperwork', [words('ordering', 'paperwork', value)])).toBeNull()
    }
  )
})

describe('task 256 (8c): a priority with no number reads its words: first words are rank 1, others the next rank', () => {
  const MOST = words('priority', 'gym', 'matters most')
  /** newest first, as the rulebook comes: the words-only rule beside two numbered ones */
  const beside = (p: PrefPayload) => [
    p,
    priorityPref('paperwork', 1, 'paperwork first'),
    priorityPref('reading', 2, 'reading second'),
  ]

  it('alone, it is first', () => {
    expect(rankFor(GYM, [MOST])).toBe(1)
  })

  /* review G1: this row read 3 (the next rank) before; "matters most" says first */
  it('"matters most", after the numbered ones, is rank 1', () => {
    const prefs = beside(MOST)
    expect(rankFor(GYM, prefs)).toBe(1)
    /* (guard) the numbered ones keep their numbers */
    expect(rankFor({ title: 'paperwork', tag: 'work' }, prefs)).toBe(1)
    expect(rankFor({ title: 'reading', tag: 'private' }, prefs)).toBe(2)
  })

  it.each(['is my top priority', 'comes first', 'is my number one', 'above all else'])(
    '"gym %s", after the numbered ones, is rank 1',
    (value) => {
      expect(rankFor(GYM, beside(words('priority', 'gym', value)))).toBe(1)
    }
  )

  it.each(['is a priority', 'matters least'])(
    '(guard) "gym %s", with no first word, takes the next rank',
    (value) => {
      expect(rankFor(GYM, beside(words('priority', 'gym', value)))).toBe(3)
    }
  )

  it('(guard) a number in the words is its rank, as before', () => {
    expect(rankFor(GYM, [words('priority', 'gym', 'priority 2')])).toBe(2)
  })

  /* review G2: a negation before the first words puts it first no more */
  it.each([
    'is not my top priority',
    'no longer matters most',
    "isn't the most important",
    'never comes first',
  ])('"gym %s", after the numbered ones, takes the next rank', (value) => {
    expect(rankFor(GYM, beside(words('priority', 'gym', value)))).toBe(3)
  })

  /* ruling: words that say first with a word of "no" in them are first */
  it('"nothing matters more" (than gym), after the numbered ones, is rank 1', () => {
    expect(rankFor(GYM, beside(words('priority', 'gym', 'nothing matters more')))).toBe(1)
  })

  it('(guard) "it is not true that nothing matters more" takes the next rank', () => {
    const value = 'it is not true that nothing matters more'
    expect(rankFor(GYM, beside(words('priority', 'gym', value)))).toBe(3)
  })

  it('(guard) a negation in an earlier part of the words leaves the first words first', () => {
    expect(rankFor(GYM, beside(words('priority', 'gym', 'is not optional, it comes first')))).toBe(
      1
    )
  })
})

/* review G3 (ruling): with no numbered priority, words that deny the lead
   hold no rank; the rule stays a note the lists do not rank. Beside numbered
   ones they read after them (the G2 rows above). Each "beside" row above has
   its "alone" row here. */
const DENIES_LEAD = [
  'is not my top priority',
  'no longer matters most',
  "isn't the most important",
  'never comes first',
  'matters least',
]

describe('task 256 (8c, review G3): alone, words that deny the lead hold no rank', () => {
  const WALK = { title: 'walk', tag: 'health' as const }

  it.each(DENIES_LEAD)('alone, "gym %s" holds no rank', (value) => {
    expect(rankFor(GYM, [words('priority', 'gym', value)])).toBeNull()
  })

  it.each(DENIES_LEAD)('alone, "gym %s" gives gym no lead in a plan', (value) => {
    const prefs = [words('priority', 'gym', value)]
    expect(rankFor(WALK, prefs), 'SPEC: the walk is unranked').toBeNull()
    expect(outranks(rankFor(GYM, prefs), rankFor(WALK, prefs))).toBe(false)
  })

  it.each([
    'is a priority',
    'matters most',
    'is my top priority',
    'comes first',
    'is my number one',
    'above all else',
    'nothing matters more',
    'is not optional, it comes first',
    'at least twice a week',
  ])('(guard) alone, "gym %s" is rank 1', (value) => {
    expect(rankFor(GYM, [words('priority', 'gym', value)])).toBe(1)
  })
})

describe('priority words read every lead phrase and its own negation', () => {
  const beside = (p: PrefPayload) => [
    p,
    priorityPref('paperwork', 1, 'paperwork first'),
    priorityPref('reading', 2, 'reading second'),
  ]
  const THIN: Insights = {
    weekdayLoad: [],
    heaviestDow: null,
    bands: [],
    bestBand: null,
    worstBand: null,
    chronicRollers: [],
    latenessMin: null,
    estimateFactor: null,
    driftBand: null,
    lines: [],
  }

  it.each([
    'is not the least important',
    'last but not least',
    'by no means the least of my priorities',
    'at the very least it matters',
  ])('alone, "gym %s" does not deny the lead', (value) => {
    expect(rankFor(GYM, [words('priority', 'gym', value)])).toBe(1)
    expect(rankFor(GYM, beside(words('priority', 'gym', value)))).toBe(3)
  })

  it('a later first-word phrase with no negation says first', () => {
    const pref = words('priority', 'gym', 'not the most urgent, but my top priority')
    expect(rankFor(GYM, [pref])).toBe(1)
  })

  it("a first-word phrase keeps the release's negation list", () => {
    const pref = words('priority', 'gym', 'there is no question gym is my top priority')
    expect(rankFor(GYM, [pref])).toBe(1)
  })

  it('an uncertain last-place phrase keeps its denial', () => {
    const pref = words('priority', 'gym', 'is no doubt the least of my priorities')
    expect(rankFor(GYM, [pref])).toBeNull()
  })

  it('memoryConsole marks an unranked priority for its note', () => {
    const prefs = [words('priority', 'gym', 'is not my top priority')]
    expect(memoryConsole({ events: [], prefs, insights: THIN }).standingRules[0]).toMatchObject({
      unranked: true,
    })
  })

  it.each(['matters most', 'priority 2'])('memoryConsole leaves ranked "%s" unmarked', (value) => {
    const prefs = [words('priority', 'gym', value)]
    expect(
      memoryConsole({ events: [], prefs, insights: THIN }).standingRules[0]
    ).not.toHaveProperty('unranked')
  })
})

/* 8c, the lists (ruling): a priority kept with words only is in the ranked
   list the console shows and in the model's priority line, at the rank its
   words read; of two on one rank the newer comes first */
describe('task 256 (8c): the ranked lists hold a priority kept with words only', () => {
  const THIN: Insights = {
    weekdayLoad: [],
    heaviestDow: null,
    bands: [],
    bestBand: null,
    worstBand: null,
    chronicRollers: [],
    latenessMin: null,
    estimateFactor: null,
    driftBand: null,
    lines: [],
  }
  /** newest first, as the rulebook comes */
  const beside = (p: PrefPayload) => [
    p,
    priorityPref('paperwork', 1, 'paperwork first'),
    priorityPref('reading', 2, 'reading second'),
  ]
  const MOST = words('priority', 'gym', 'matters most')
  const ranks = (prefs: PrefPayload[]) =>
    memoryConsole({ events: [], prefs, insights: THIN }).priorities?.map((p) => [p.rank, p.match])

  it('"matters most" leads the model\'s priority line, the newer of two on rank 1', () => {
    expect(priorityLine(beside(MOST))).toBe('1 gym · 2 paperwork · 3 reading')
  })

  it('the console ranks it first, the newer of two on rank 1', () => {
    expect(ranks(beside(MOST))).toEqual([
      [1, 'gym'],
      [2, 'paperwork'],
      [3, 'reading'],
    ])
  })

  it('"is a priority" comes after the numbered ones', () => {
    expect(priorityLine(beside(words('priority', 'gym', 'is a priority')))).toBe(
      '1 paperwork · 2 reading · 3 gym'
    )
  })

  it('(guard) numbered priorities list as before', () => {
    expect(priorityLine(beside(MOST).slice(1))).toBe('1 paperwork · 2 reading')
  })

  /* review G2: negated first words lead neither list */
  it.each(['is not my top priority', 'no longer matters most', "isn't the most important"])(
    '"gym %s" comes after the numbered ones, in the line and the console',
    (value) => {
      const prefs = beside(words('priority', 'gym', value))
      expect(priorityLine(prefs)).toBe('1 paperwork · 2 reading · 3 gym')
      expect(ranks(prefs)).toEqual([
        [1, 'paperwork'],
        [2, 'reading'],
        [3, 'gym'],
      ])
    }
  )

  /* review G3: alone, they lead neither list, and the console keeps the rule */
  it.each(DENIES_LEAD)('alone, "gym %s" is in neither ranked list', (value) => {
    const prefs = [words('priority', 'gym', value)]
    expect(priorityLine(prefs)).toBeNull()
    expect(ranks(prefs)).toEqual([])
  })

  it.each(DENIES_LEAD)('(guard) alone, "gym %s" stays among the console\'s rules', (value) => {
    const prefs = [words('priority', 'gym', value)]
    const shown = memoryConsole({ events: [], prefs, insights: THIN }).standingRules
    expect(shown.map((r) => r.match)).toEqual(['gym'])
  })

  it('(guard) alone, "gym is a priority" leads both lists', () => {
    const prefs = [words('priority', 'gym', 'is a priority')]
    expect(priorityLine(prefs)).toBe('1 gym')
    expect(ranks(prefs)).toEqual([[1, 'gym']])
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

/* review n1: a series on the five weekdays is said as the owner says it
   ("standup every weekday at 9"), and one on all seven days as every day */
describe('task 256 (7): a series on the weekdays or every day says so', () => {
  const MON = '2026-06-08'
  const DAYS = ['2026-06-08', '2026-06-09', '2026-06-10', '2026-06-11', '2026-06-12']
  const series = (byday: ('MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU')[], days: string[]) =>
    days.map((dayKey) =>
      block('standup', 540, 555, {
        dayKey,
        recurringBlockId: 'standup-series',
        rrule: { freq: 'WEEKLY', interval: 1, byday },
      })
    )

  it('Monday to Friday reads "each weekday"', () => {
    expect(seriesNamed(series(['MO', 'TU', 'WE', 'TH', 'FR'], DAYS), MON)).toEqual([
      'standup each weekday at 9:00',
    ])
  })

  it('all seven days read "every day"', () => {
    const week = [...DAYS, '2026-06-13', '2026-06-14']
    expect(seriesNamed(series(['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'], week), MON)).toEqual([
      'standup every day at 9:00',
    ])
  })

  it('(guard) a series on some days names them, as before', () => {
    expect(seriesNamed(series(['MO', 'WE'], [DAYS[0], DAYS[2]]), MON)).toEqual([
      'standup each Monday and Wednesday at 9:00',
    ])
  })
})
