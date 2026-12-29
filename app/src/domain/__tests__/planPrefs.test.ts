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
} from '../planPrefs'
import { flexOverride } from '../prefs'
import type { PrefPayload } from '../types'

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
    })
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
    /* "put it back" is a move, "forget it" a shrug, "block … for 45-60 min" an ask */
    expect(parseCommand('put it back', NOW).kind).not.toBe('priorities')
    expect(parseCommand('forget it', NOW).kind).not.toBe('forget')
    expect(parseCommand('block lunch between 11:00 and 13:30 for 45-60 min', NOW).kind).not.toBe(
      'remember'
    )
    expect(parseCommand('move gym to 9am', NOW).kind).not.toBe('priorities')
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
