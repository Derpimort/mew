/* #72 — a remove's day phrase is the DAY, not part of the title. #66 (#62) taught
   the keyless remove grammar to pin a day from "this <weekday>" and
   "<weekday>'s", but the words around the weekday stayed in the query ("lunch
   this", "'s lunch"), so the resolver couldn't find the block and nothing was
   removed. The phrase is now lifted out whole — "next <weekday>" too, which
   still never pins — while a weekday word that belongs to a TITLE stays exactly
   as #66 pinned it. */
import { describe, expect, it } from 'vitest'
import { parseCommand } from '../parse'

const NOW = new Date(2026, 5, 9, 9, 40) // Tuesday; Thursday is +2

const read = (text: string) =>
  parseCommand(text, NOW) as { kind: string; query?: string; remove?: Record<string, unknown> }

describe('remove — the day phrase leaves the query (#72)', () => {
  it.each([
    ['remove the lunch this thursday at 12:00', 'lunch', { at: '12:00', dayOffset: 2 }],
    ['remove the lunch this thursday', 'lunch', { dayOffset: 2 }],
    ["remove thursday's lunch", 'lunch', { dayOffset: 2 }],
    ['remove thursday’s lunch', 'lunch', { dayOffset: 2 }], // a typographic apostrophe pins too
    ['remove all lunch this thursday', 'lunch', { all: true, dayOffset: 2 }],
    ["remove friday's retro", 'retro', { dayOffset: 3 }],
  ])('"%s" → "%s", pinned %o', (text, query, remove) => {
    expect(read(text)).toEqual({ kind: 'remove', query, remove })
  })

  it('"next <weekday>" leaves the query too, and still never pins (the day chips ask)', () => {
    expect(read('remove the lunch next thursday at 12:00')).toEqual({
      kind: 'remove',
      query: 'lunch',
      remove: { at: '12:00' },
    })
  })

  it('"on <weekday>" reads exactly as before', () => {
    expect(read('remove the lunch on thursday at 12:00')).toEqual({
      kind: 'remove',
      query: 'lunch',
      remove: { at: '12:00', dayOffset: 2 },
    })
  })
})

describe('remove — a weekday inside a title is still the title (#66 unchanged)', () => {
  it.each([
    ['remove the friday demo', 'demo'],
    ['remove sun salutation', 'salutation'],
    ['remove the monday planning', 'planning'],
  ])('"%s" → "%s", no day pin', (text, query) => {
    expect(read(text)).toEqual({ kind: 'remove', query })
  })

  it("the chips' own replies for a weekday-named title parse as before", () => {
    expect(read('remove Friday demo on thursday at 15:00')).toEqual({
      kind: 'remove',
      query: 'demo',
      remove: { at: '15:00', dayOffset: 2 },
    })
    expect(read('remove all Friday demo')).toEqual({
      kind: 'remove',
      query: 'demo',
      remove: { all: true },
    })
  })
})

/* peer review of #82 (coderpa): "next <weekday>" is a day MEW never pins, so it
   may never widen a bulk remove, and only a WEEKDAY makes a day phrase */
describe('remove — an unpinned day never widens a bulk remove (#72 review)', () => {
  it.each([
    ['remove all lunch next thursday', { kind: 'remove', query: 'lunch' }],
    [
      'remove every lunch next thursday at 12:00',
      { kind: 'remove', query: 'lunch', remove: { at: '12:00' } },
    ],
    ["remove next thursday's lunch", { kind: 'remove', query: 'lunch' }], // next week's possessive: no pin
  ])('"%s" drops the sweep and pins nothing (the day chips ask)', (text, parsed) => {
    expect(read(text)).toEqual(parsed)
  })

  it('"this thursday\'s" is still this week\'s pinned day, lifted whole', () => {
    expect(read("remove this thursday's lunch")).toEqual({
      kind: 'remove',
      query: 'lunch',
      remove: { dayOffset: 2 },
    })
  })

  it('a non-weekday this/next word is not a day phrase: it stays in the query', () => {
    expect(read('remove all review next week')).toEqual({
      kind: 'remove',
      query: 'review next week',
      remove: { all: true },
    })
    expect(read('remove all tasks this morning').query).toBe('tasks this')
  })

  it('a leading "this <weekday>" is a title determiner, not a day (kept as the RC reads it)', () => {
    expect(read('remove this friday demo')).toEqual({ kind: 'remove', query: 'this demo' })
  })
})

/* task 138: a which-block chip carries the day the owner named, and so does
   the scope ask it leads to, so each pick reaches that day's block */
describe("remove — the which-block chips' replies keep their day (task 138)", () => {
  it.each([
    ['remove stretch on friday at 7:00', { at: '7:00', dayOffset: 3 }, undefined],
    /* today's weekday reads today, as the scope ask's chips read it (task 132) */
    ['remove stretch on tuesday at 20:00', { at: '20:00', dayOffset: 0 }, undefined],
    ['remove stretch on wednesday at 7:00', { at: '7:00', dayOffset: 1 }, undefined],
    ['remove stretch on friday at 7:00 just this one', { at: '7:00', dayOffset: 3 }, 'this'],
    [
      'remove stretch on friday at 7:00 this and following',
      { at: '7:00', dayOffset: 3 },
      'following',
    ],
    [
      'remove stretch on friday at 7:00 across the whole series',
      { at: '7:00', dayOffset: 3 },
      'series',
    ],
  ] as const)('"%s"', (text, remove, seriesScope) => {
    expect(read(text)).toEqual({
      kind: 'remove',
      query: 'stretch',
      remove,
      ...(seriesScope ? { seriesScope } : {}),
    })
  })
})
