/* PLANNER slice 2, the pure half: the planner's standing rules as data — the
   keyless grammar for what the owner says out loud, the spec a model sends
   made safe, the ranking math a reorder needs, and the positive lines the
   model and the console read. Fixtures use the neutral scenario. */

import { describe, expect, it } from 'vitest'
import { parseCommand } from '../parse'
import {
  budgetLine,
  clockMin,
  movedOrder,
  namedIn,
  normalizeSpec,
  parseBudget,
  parseFlex,
  parsePriorityList,
  plannerContextLines,
  prefLine,
  priorityChanges,
  priorityLine,
  priorityOrder,
  priorityPref,
  specValueText,
} from '../planPrefs'
import { flexOverride } from '../prefs'
import { specFromWords } from '../specWords'
import type { PrefPayload, PrefSpec } from '../types'

const NOW = new Date(2026, 5, 9, 9, 0)
const ranked = (...names: string[]): PrefPayload[] =>
  names.map((m, i) => priorityPref(m, i + 1, 'priorities: …'))

describe('PLANNER slice 2 — the keyless grammar', () => {
  it('"priorities: a, b, c" and "my priorities are a, b and c" read as one ranked list', () => {
    expect(parsePriorityList('priorities: fitness, paperwork, work')).toEqual([
      'fitness',
      'paperwork',
      'work',
    ])
    expect(parsePriorityList('my priorities are fitness, paperwork and work.')).toEqual([
      'fitness',
      'paperwork',
      'work',
    ])
    expect(parsePriorityList('priorities: 1. fitness, 2. paperwork')).toEqual([
      'fitness',
      'paperwork',
    ])
    expect(parsePriorityList('priorities: fitness, Fitness, work')).toEqual(['fitness', 'work'])
    expect(parsePriorityList('paperwork first')).toBeNull()
    /* "and" inside a name stays whole when the list has commas; it splits the
       last item only, the way a list ends */
    expect(parsePriorityList('priorities: partner time and family, work')).toEqual([
      'partner time and family',
      'work',
    ])
    expect(parsePriorityList('priorities: fitness, paperwork, and work')).toEqual([
      'fitness',
      'paperwork',
      'work',
    ])
    expect(parsePriorityList('priorities: fitness and work')).toEqual(['fitness', 'work'])
  })

  it('the chat grammar routes set, show, move and forget', () => {
    expect(parseCommand('priorities: fitness, paperwork, work', NOW)).toEqual({
      kind: 'priorities',
      priorities: { op: 'set', order: ['fitness', 'paperwork', 'work'] },
    })
    for (const ask of ['what are my priorities?', 'show my priorities', 'my priorities?'])
      expect(parseCommand(ask, NOW)).toEqual({ kind: 'priorities', priorities: { op: 'show' } })
    expect(parseCommand('put paperwork first', NOW).priorities).toEqual({
      op: 'move',
      match: 'paperwork',
      to: 1,
      named: false,
    })
    expect(parseCommand('rank paperwork second', NOW).priorities).toEqual({
      op: 'move',
      match: 'paperwork',
      to: 2,
    })
    for (const ask of ['put paperwork 2nd on my priorities', 'put paperwork at 2nd place'])
      expect(parseCommand(ask, NOW).priorities).toEqual({ op: 'move', match: 'paperwork', to: 2 })
    expect(parseCommand('make work my second priority', NOW).priorities).toEqual({
      op: 'move',
      match: 'work',
      to: 2,
    })
    expect(parseCommand('make work priority 3', NOW).priorities).toEqual({
      op: 'move',
      match: 'work',
      to: 3,
    })
    expect(parseCommand('put fitness last', NOW).priorities).toEqual({
      op: 'move',
      match: 'fitness',
      to: 'last',
      named: false,
    })
    expect(parseCommand('forget paperwork', NOW)).toEqual({
      kind: 'forget',
      forget: { match: 'paperwork' },
    })
    expect(parseCommand('take paperwork off my priorities', NOW)).toEqual({
      kind: 'forget',
      forget: { kind: 'priority', match: 'paperwork' },
    })
    expect(parseCommand('forget that gym is always at 7am', NOW)).toEqual({
      kind: 'forget',
      forget: { kind: 'time-default', match: 'gym' },
    })
  })

  it('what already meant something keeps its meaning', () => {
    /* "put it back" is a move, "block … for 45-60 min" an ask. A bare "forget
       it" names no rule: it asks which one to let go (task 73) */
    expect(parseCommand('put it back', NOW).kind).not.toBe('priorities')
    expect(parseCommand('forget it', NOW)).toEqual({ kind: 'forget' })
    expect(parseCommand('block lunch between 11:00 and 13:30 for 45-60 min', NOW).kind).not.toBe(
      'remember'
    )
    expect(parseCommand('move gym to 9am', NOW).kind).not.toBe('priorities')
  })

  it('a date stays a date, and a rank said alone is marked so (review #255)', () => {
    /* a number counts only beside "priority", "place" or "on my priorities" */
    for (const ask of [
      'put the review on 12th',
      'put the dentist on the 5th',
      'put the dentist on the fifth',
      'put the review 12th',
    ])
      expect(parseCommand(ask, NOW).kind).not.toBe('priorities')
    /* a word rank alone moves only what is ranked: the floor offers the rest */
    expect(parseCommand('put the call first', NOW).priorities).toEqual({
      op: 'move',
      match: 'call',
      to: 1,
      named: false,
    })
    expect(parseCommand('put dinner last', NOW).priorities).toMatchObject({ named: false })
  })

  it('"put paperwork at 22:00" is a move that falls back to a capture', () => {
    expect(parseCommand('put Paperwork at 22:00', NOW)).toEqual({
      kind: 'move',
      query: 'paperwork',
      toStartMin: 22 * 60,
      orCapture: 'put Paperwork at 22:00',
    })
    expect(parseCommand('put paperwork at 9pm tomorrow', NOW)).toMatchObject({
      kind: 'move',
      toStartMin: 21 * 60,
      toDayKey: '1',
    })
  })

  it('a weekly budget, said on its own or after "remember"', () => {
    const p = parseBudget('at least 21h of personal time a week')!
    expect(p).toMatchObject({
      kind: 'budget',
      match: 'personal time',
      value: 'at least 21h a week',
      spec: { t: 'budget', unit: 'min', floor: 21 * 60 },
      source: 'stated',
    })
    expect(parseBudget('at most 4 sessions of gaming a week')!.spec).toEqual({
      t: 'budget',
      unit: 'count',
      cap: 4,
    })
    expect(parseCommand('at least 21h of personal time a week', NOW)).toMatchObject({
      kind: 'remember',
      pref: { kind: 'budget', match: 'personal time' },
    })
    expect(parseCommand('remember that at least 2h of paperwork a week', NOW).pref).toMatchObject({
      kind: 'budget',
      match: 'paperwork',
      spec: { floor: 120 },
    })
  })

  it('a flexible shape: a length range that starts anywhere in a window', () => {
    const p = parseFlex('lunch between 11:00 and 13:30 for 45-60 min')!
    expect(p).toMatchObject({
      kind: 'flex',
      match: 'lunch',
      value: '45–60 min, starting between 11:00 and 13:30',
      spec: { t: 'flex', minMin: 45, maxMin: 60, earliestStartMin: 660, latestStartMin: 810 },
    })
    /* on its own a single length stays an ask; after "remember" it is a rule */
    expect(parseFlex('lunch between 11:00 and 13:30 for 45 min', undefined, true)).toBeNull()
    expect(
      parseCommand('remember that lunch between 11:00 and 13:30 for 45 min', NOW).pref
    ).toMatchObject({ kind: 'flex', spec: { minMin: 45, maxMin: 45 } })
    expect(parseCommand('lunch between 11:00 and 13:30 for 45-60 min', NOW).kind).toBe('remember')
    expect(clockMin('1:30pm')).toBe(13 * 60 + 30)
    expect(clockMin('11')).toBeNull()
  })
})

describe('PLANNER slice 2 — the ranking a reorder needs', () => {
  it('a reorder sets only the ranks that change, and lets a dropped entry go', () => {
    const now = ranked('fitness', 'paperwork', 'work')
    const moved = priorityChanges(now, ['paperwork', 'fitness', 'work'], 'put paperwork first')
    expect(moved.set.map((p) => [p.match, p.spec])).toEqual([
      ['paperwork', { t: 'priority', rank: 1 }],
      ['fitness', { t: 'priority', rank: 2 }],
    ])
    expect(moved.forget).toEqual([])
    const shorter = priorityChanges(now, ['fitness', 'work'], 'priorities: fitness, work')
    expect(shorter.set.map((p) => [p.match, p.value])).toEqual([['work', 'priority 2']])
    expect(shorter.forget.map((p) => p.match)).toEqual(['paperwork'])
    expect(priorityChanges(now, ['Fitness', 'paperwork', 'work'], 'x')).toEqual({
      set: [],
      forget: [],
    })
  })

  it('a named entry is recorded as told; one only renumbered keeps its words and source', () => {
    const observed: PrefPayload = {
      ...priorityPref('work', 1, '16h of the 22h went to work, on 8 days', 'work'),
      source: 'observed',
    }
    const now = [
      observed,
      ...ranked('fitness', 'paperwork').map((p, i) => ({
        ...p,
        value: `priority ${i + 2}`,
        spec: { t: 'priority' as const, rank: i + 2 },
      })),
    ]
    const { set } = priorityChanges(
      now,
      ['paperwork', 'work', 'fitness'],
      'put paperwork first',
      {},
      ['paperwork']
    )
    expect(set).toEqual([
      priorityPref('paperwork', 1, 'put paperwork first'),
      {
        ...priorityPref('work', 2, '16h of the 22h went to work, on 8 days', 'work'),
        source: 'observed',
      },
      priorityPref('fitness', 3, 'priorities: …'),
    ])
    /* without `named`, every entry that changes is the owner's */
    expect(
      priorityChanges(now, ['paperwork', 'work', 'fitness'], 'x').set.map((p) => p.source)
    ).toEqual(['stated', 'stated', 'stated'])
    /* the owner's words name whole words and phrases, any case */
    expect(
      namedIn('Put Paperwork first, then deep work', [
        'paperwork',
        'work',
        'deep work',
        'reading list',
      ])
    ).toEqual(['paperwork', 'deep work'])
    expect(namedIn('put reading first', ['reading list', 'read'])).toEqual([])
  })

  it('a shorter entry inside a longer one said is left with the longer one, both ways', () => {
    /* a longer entry, against a shorter word that was said */
    expect(namedIn('put reading first', ['reading list', 'reading'])).toEqual(['reading'])
    /* a shorter entry, inside a longer phrase that was said */
    expect(namedIn('put deep work first', ['work', 'deep work'])).toEqual(['deep work'])
    expect(namedIn('deep work, then deep work again', ['work', 'deep work'])).toEqual(['deep work'])
    /* said on its own as well, the shorter entry is named too */
    expect(namedIn('deep work first, then work', ['work', 'deep work'])).toEqual([
      'work',
      'deep work',
    ])
  })

  it('moving one entry keeps the others in order; a new entry joins at its rank', () => {
    expect(movedOrder(['fitness', 'paperwork', 'work'], 'paperwork', 1)).toEqual([
      'paperwork',
      'fitness',
      'work',
    ])
    expect(movedOrder(['fitness', 'paperwork', 'work'], 'fitness', 'last')).toEqual([
      'paperwork',
      'work',
      'fitness',
    ])
    expect(movedOrder(['fitness', 'work'], 'partner time', 2)).toEqual([
      'fitness',
      'partner time',
      'work',
    ])
  })

  it('rank order reads the spec; the newer of two rules on one rank leads', () => {
    const prefs = [
      priorityPref('work', 3, 's'),
      priorityPref('paperwork', 1, 's'), // newer
      priorityPref('fitness', 1, 's'),
    ]
    expect(priorityOrder(prefs)).toEqual(['paperwork', 'fitness', 'work'])
    expect(priorityLine(prefs)).toBe('1 paperwork · 2 fitness · 3 work')
  })
})

describe('PLANNER slice 2 — words from a spec, and a tag given anew (review #255)', () => {
  it('every planner spec reads as one positive line', () => {
    expect(specValueText({ t: 'priority', rank: 2 })).toBe('priority 2')
    expect(specValueText({ t: 'budget', unit: 'min', floor: 120 })).toBe('at least 2h a week')
    expect(specValueText({ t: 'anchor', atMin: 18 * 60 + 45, toleranceMin: 15 })).toBe(
      'at 18:45, give or take 15 min'
    )
    expect(
      specValueText({
        t: 'flex',
        minMin: 45,
        maxMin: 60,
        earliestStartMin: 11 * 60,
        latestStartMin: 13 * 60 + 30,
      })
    ).toBe('45–60 min, starting between 11:00 and 13:30')
    expect(
      specValueText({
        t: 'float',
        startMin: 20 * 60 + 30,
        endMin: 21 * 60 + 15,
        uses: ['reading', 'gaming'],
      })
    ).toBe('reading or gaming, 20:30–21:15')
    expect(specValueText({ t: 'if-then', when: 'it rains', then: 'walk indoors' })).toBe(
      'when it rains, walk indoors'
    )
  })

  it('a reorder gives an entry the tag it was handed, and keeps the others own', () => {
    const now = [priorityPref('fitness', 1, 's'), priorityPref('work', 2, 's', 'work')]
    const { set } = priorityChanges(now, ['fitness', 'work', 'deep work'], 'x', {
      'deep work': 'work',
    })
    expect(set.map((p) => [p.match, p.spec])).toEqual([
      ['deep work', { t: 'priority', rank: 3, tag: 'work' }],
    ])
    /* a tag handed to an entry already at its rank is still a change */
    expect(priorityChanges(now, ['fitness', 'work'], 'x', { fitness: 'health' }).set).toEqual([
      priorityPref('fitness', 1, 'x', 'health'),
    ])
  })
})

describe('a planner spec read back from the words the console edits', () => {
  const written = (spec: PrefSpec, value = specValueText(spec)): PrefPayload => ({
    kind: spec.t,
    match: 'reading',
    value,
    stated: value,
    spec,
    source: 'stated',
  })
  const cases: {
    name: string
    spec: PrefSpec
    changedValue: string
    changedSpec: PrefSpec
  }[] = [
    {
      name: 'priority and its unspoken tag',
      spec: { t: 'priority', rank: 2, tag: 'work' },
      changedValue: 'priority 3',
      changedSpec: { t: 'priority', rank: 3, tag: 'work' },
    },
    {
      name: 'budget target, including a bare count',
      spec: { t: 'budget', unit: 'count', target: 3 },
      changedValue: '4 sessions a week',
      changedSpec: { t: 'budget', unit: 'count', target: 4 },
    },
    {
      name: 'budget floor',
      spec: { t: 'budget', unit: 'min', floor: 120 },
      changedValue: 'at least 3h a week',
      changedSpec: { t: 'budget', unit: 'min', floor: 180 },
    },
    {
      name: 'budget cap',
      spec: { t: 'budget', unit: 'count', cap: 4 },
      changedValue: 'at most 6 sessions a week',
      changedSpec: { t: 'budget', unit: 'count', cap: 6 },
    },
    {
      name: 'budget floor and cap range',
      spec: { t: 'budget', unit: 'count', floor: 2, cap: 4 },
      changedValue: '3–5 sessions a week',
      changedSpec: { t: 'budget', unit: 'count', floor: 3, cap: 5 },
    },
    {
      name: 'budget floor with a target',
      spec: { t: 'budget', unit: 'min', floor: 120, target: 180 },
      changedValue: 'at least 3h a week, aiming for 4h',
      changedSpec: { t: 'budget', unit: 'min', floor: 180, target: 240 },
    },
    {
      name: 'budget daily floor and its days',
      spec: { t: 'budget', unit: 'min', dailyFloorMin: 30, days: ['mon', 'wed'] },
      changedValue: 'at least 45 min each tue, thu',
      changedSpec: { t: 'budget', unit: 'min', dailyFloorMin: 45, days: ['tue', 'thu'] },
    },
    {
      name: 'flex up to 90 minutes and its unspoken skippable flag',
      spec: {
        t: 'flex',
        minMin: 45,
        maxMin: 60,
        earliestStartMin: 660,
        latestStartMin: 810,
        skippable: true,
      },
      changedValue: '30–75 min, starting between 12:00 and 13:30',
      changedSpec: {
        t: 'flex',
        minMin: 30,
        maxMin: 75,
        earliestStartMin: 720,
        latestStartMin: 810,
        skippable: true,
      },
    },
    {
      name: 'flex range over 90 minutes with a unit on each end',
      spec: { t: 'flex', minMin: 60, maxMin: 120, earliestStartMin: 1080, latestStartMin: 1200 },
      changedValue: '1.5h–2.5h, starting between 19:00 and 21:00',
      changedSpec: {
        t: 'flex',
        minMin: 90,
        maxMin: 150,
        earliestStartMin: 1140,
        latestStartMin: 1260,
      },
    },
    {
      name: 'flex one length',
      spec: { t: 'flex', minMin: 45, maxMin: 45, earliestStartMin: 660, latestStartMin: 705 },
      changedValue: '1h, starting between 12:00 and 12:45',
      changedSpec: {
        t: 'flex',
        minMin: 60,
        maxMin: 60,
        earliestStartMin: 720,
        latestStartMin: 765,
      },
    },
    {
      name: 'anchor duration, tolerance and pm',
      spec: {
        t: 'anchor',
        atMin: 1005,
        durationMin: 60,
        toleranceMin: 30,
        weekendToleranceMin: 60,
      },
      changedValue: 'at 5:30pm for 2h, give or take 10 min',
      changedSpec: {
        t: 'anchor',
        atMin: 1050,
        durationMin: 120,
        toleranceMin: 10,
        weekendToleranceMin: 60,
      },
    },
    {
      name: 'anchor without a duration or tolerance',
      spec: { t: 'anchor', atMin: 1005, toleranceMin: 0 },
      changedValue: 'at 18:00',
      changedSpec: { t: 'anchor', atMin: 1080, toleranceMin: 0 },
    },
    {
      name: 'float',
      spec: { t: 'float', startMin: 1230, endMin: 1275, uses: ['reading', 'gaming'] },
      changedValue: 'reading or gaming, 19:00–20:00',
      changedSpec: { t: 'float', startMin: 1140, endMin: 1200, uses: ['reading', 'gaming'] },
    },
    {
      name: 'float useByDay stays while its uses are unchanged',
      spec: {
        t: 'float',
        startMin: 1230,
        endMin: 1275,
        uses: ['reading', 'gaming'],
        useByDay: { tue: 'reading' },
      },
      changedValue: 'reading or gaming, 19:00–20:00',
      changedSpec: {
        t: 'float',
        startMin: 1140,
        endMin: 1200,
        uses: ['reading', 'gaming'],
        useByDay: { tue: 'reading' },
      },
    },
    {
      name: 'if-then',
      spec: { t: 'if-then', when: 'walk is done', then: 'paperwork' },
      changedValue: 'when gym is done, paperwork',
      changedSpec: { t: 'if-then', when: 'gym is done', then: 'paperwork' },
    },
    {
      name: 'budget range with a different unit on each end',
      spec: { t: 'budget', unit: 'min', floor: 30, cap: 120 },
      changedValue: '45 min–3h a week',
      changedSpec: { t: 'budget', unit: 'min', floor: 45, cap: 180 },
    },
    {
      name: 'flex range with a different unit on each end',
      spec: { t: 'flex', minMin: 45, maxMin: 120, earliestStartMin: 660, latestStartMin: 810 },
      changedValue: '30 min–1.5h, starting between 12:00 and 13:00',
      changedSpec: {
        t: 'flex',
        minMin: 30,
        maxMin: 90,
        earliestStartMin: 720,
        latestStartMin: 780,
      },
    },
    {
      name: 'a target and a weekday floor do not make a weekly floor',
      spec: { t: 'budget', unit: 'min', target: 180, dailyFloorMin: 30 },
      changedValue: 'about 4h a week, at least 45 min each weekday',
      changedSpec: { t: 'budget', unit: 'min', target: 240, dailyFloorMin: 45 },
    },
    {
      name: 'a target and named daily days keep exactly those days',
      spec: { t: 'budget', unit: 'min', target: 180, dailyFloorMin: 30, days: ['mon', 'wed'] },
      changedValue: 'about 4h a week, at least 45 min each tue, thu',
      changedSpec: {
        t: 'budget',
        unit: 'min',
        target: 240,
        dailyFloorMin: 45,
        days: ['tue', 'thu'],
      },
    },
    {
      name: 'a weekly cap and a weekday floor do not make a weekly floor',
      spec: { t: 'budget', unit: 'min', cap: 240, dailyFloorMin: 360 },
      changedValue: 'at most 5h a week, at least 7h each weekday',
      changedSpec: { t: 'budget', unit: 'min', cap: 300, dailyFloorMin: 420 },
    },
    {
      name: 'flex with a trailing note',
      spec: { t: 'flex', minMin: 30, maxMin: 30, earliestStartMin: 720, latestStartMin: 780 },
      changedValue: '45 min, starting between 14:00 and 15:00, away from my desk',
      changedSpec: {
        t: 'flex',
        minMin: 45,
        maxMin: 45,
        earliestStartMin: 840,
        latestStartMin: 900,
      },
    },
    {
      name: 'flex with free words before its length',
      spec: { t: 'flex', minMin: 30, maxMin: 30, earliestStartMin: 720, latestStartMin: 780 },
      changedValue: 'away from my desk, 45 min, starting between 14:00 and 15:00',
      changedSpec: {
        t: 'flex',
        minMin: 45,
        maxMin: 45,
        earliestStartMin: 840,
        latestStartMin: 900,
      },
    },
    {
      name: 'flex with its length after the window',
      spec: { t: 'flex', minMin: 30, maxMin: 30, earliestStartMin: 720, latestStartMin: 780 },
      changedValue: 'starting between 14:00 and 15:00 for 45 min',
      changedSpec: {
        t: 'flex',
        minMin: 45,
        maxMin: 45,
        earliestStartMin: 840,
        latestStartMin: 900,
      },
    },
    {
      name: 'budget with a trailing note',
      spec: { t: 'budget', unit: 'count', target: 3 },
      changedValue: 'about 4 sessions a week, away from my desk',
      changedSpec: { t: 'budget', unit: 'count', target: 4 },
    },
    {
      name: 'anchor with a trailing note',
      spec: {
        t: 'anchor',
        atMin: 1050,
        durationMin: 60,
        toleranceMin: 10,
        weekendToleranceMin: 60,
      },
      changedValue: 'at 18:00 for 2h, give or take 15 min, away from my desk',
      changedSpec: {
        t: 'anchor',
        atMin: 1080,
        durationMin: 120,
        toleranceMin: 15,
        weekendToleranceMin: 60,
      },
    },
  ]

  it.each(cases)('$name: reads back whole and follows an edit', (row) => {
    expect(specFromWords(written(row.spec))).toEqual(row.spec)
    expect(specFromWords(written(row.changedSpec, row.changedValue))).toEqual(row.changedSpec)
  })
})

describe('PLANNER slice 2 — the lines the model and the console read', () => {
  it('"match → value" in the positive wording; older "never moves" rules still read', () => {
    const old: PrefPayload = {
      kind: 'flexibility',
      match: 'walk',
      value: 'never moves',
      stated: 'the walk never moves',
    }
    expect(prefLine(old)).toBe('walk → stays where it is')
    expect(flexOverride('Evening walk', [old])).toBe('fixed')
    expect(flexOverride('Evening walk', [{ ...old, value: 'stays where it is' }])).toBe('fixed')
  })

  it('<priorities> and <budgets> are one line each, present only when there is one', () => {
    const prefs = [
      ...ranked('fitness', 'paperwork', 'work'),
      parseBudget('at least 21h of personal time a week')!,
      parseBudget('at most 4 sessions of gaming a week')!,
    ]
    expect(plannerContextLines(prefs)).toEqual({
      priorityLine: '1 fitness · 2 paperwork · 3 work',
      budgetLine: 'personal time at least 21h a week · gaming at most 4 sessions a week',
    })
    expect(budgetLine([])).toBeNull()
    expect(plannerContextLines([])).toEqual({})
  })
})

describe('PLANNER slice 2 — the spec a model sends, made safe', () => {
  it('keeps each shape whole, reads a rank from the words, and drops what does not hold', () => {
    expect(normalizeSpec('priority', { rank: 2, tag: 'work' }, 'priority 2')).toEqual({
      t: 'priority',
      rank: 2,
      tag: 'work',
    })
    expect(normalizeSpec('priority', undefined, 'priority 3')).toEqual({ t: 'priority', rank: 3 })
    expect(normalizeSpec('priority', {}, 'first')).toBeUndefined()
    expect(
      normalizeSpec('budget', { unit: 'min', floor: 1260, target: 1500, days: ['mon', 'xyz'] }, '')
    ).toEqual({ t: 'budget', unit: 'min', floor: 1260, target: 1500, days: ['mon'] })
    expect(normalizeSpec('anchor', { atMin: 345, toleranceMin: 30 }, '')).toEqual({
      t: 'anchor',
      atMin: 345,
      toleranceMin: 30,
    })
    expect(
      normalizeSpec(
        'flex',
        { minMin: 60, maxMin: 45, earliestStartMin: 810, latestStartMin: 660 },
        ''
      )
    ).toEqual({ t: 'flex', minMin: 45, maxMin: 60, earliestStartMin: 660, latestStartMin: 810 })
    expect(
      normalizeSpec(
        'float',
        {
          startMin: 1230,
          endMin: 1275,
          uses: ['paperwork', 'partner time'],
          useByDay: { tue: 'paperwork', x: 'y' },
        },
        ''
      )
    ).toEqual({
      t: 'float',
      startMin: 1230,
      endMin: 1275,
      uses: ['paperwork', 'partner time'],
      useByDay: { tue: 'paperwork' },
    })
    expect(
      normalizeSpec('if-then', { when: 'no gap 12:00-13:30', then: 'lunch at 11:00' }, '')
    ).toEqual({
      t: 'if-then',
      when: 'no gap 12:00-13:30',
      then: 'lunch at 11:00',
    })
    expect(normalizeSpec('if-then', { when: 'x' }, '')).toBeUndefined()
    expect(normalizeSpec('time-default', { t: 'anchor', atMin: 1 }, 'starts 07:00')).toBeUndefined()
  })
})
