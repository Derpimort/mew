import { describe, expect, it } from 'vitest'
import { parseCommand } from '../parse'

const NOW = new Date(2026, 5, 9, 9, 40)

describe('a time said in passing is not a move', () => {
  it.each([
    ['back at 3', 'capture'],
    ['I have a check-up at 10', 'plan'],
    ['back by 3', 'capture'],
    ['back in 10', 'capture'],
    ['back in 30 min', 'capture'],
    ['back in an hour', 'capture'],
  ] as const)('%s keeps its %s reading', (line, kind) => {
    expect(parseCommand(line, NOW)).toMatchObject({ kind })
  })

  it('move it back to 3 keeps the referent and reads the bare hour as afternoon', () => {
    expect(parseCommand('move it back to 3', NOW)).toEqual({
      kind: 'move',
      query: '@referent',
      toStartMin: 15 * 60,
      bareHour: true,
      morningStartMin: 3 * 60,
    })
  })

  it.each([
    ['push it back by 30', 30],
    ['push it up 30 min', -30],
  ] as const)('%s still moves the referent by its signed amount', (line, relStartMin) => {
    expect(parseCommand(line, NOW)).toEqual({ kind: 'move', query: '@referent', relStartMin })
  })

  it('a named block keeps its title and its relative amount', () => {
    expect(parseCommand('move the deck 15 min later', NOW)).toEqual({
      kind: 'move',
      query: 'deck',
      relStartMin: 15,
    })
  })

  it.each([
    ['move the Q3 deck 15 min later', 'Q3 deck', 15],
    ['push the Q3 deck back by 30', 'Q3 deck', 30],
    ['push the 3 back 30 min', '@at:900', 30],
    ['move the 1:1 with Dana 15 min later', '1:1 with Dana', 15],
    ['move İrem sync 15 min later', 'İrem sync', 15],
    ['push Sprint İ review back by 30', 'Sprint İ review', 30],
    ['move the release 15 min later', 'release', 15],
    ['move the deck 2 Hours later', 'deck', 120],
    ['move the deck Half an hour later', 'deck', 30],
  ] as const)('%s keeps its whole target and amount', (line, query, relStartMin) => {
    expect(parseCommand(line, NOW)).toEqual({ kind: 'move', query, relStartMin })
  })
})

describe('a move reads the amount beside its direction', () => {
  it.each([
    ['push Sprint 2 review back 30', 'Sprint 2 review', 30],
    ['push the 3 back 30', '@at:900', 30],
    ['push it back 2 hrs', '@referent', 120],
    ['push Sprint review 2 back 30', 'Sprint review 2', 30],
    ['push the 1:1 with Dana back 30', '1:1 with Dana', 30],
  ] as const)('%s keeps its whole target and amount', (line, query, relStartMin) => {
    expect(parseCommand(line, NOW)).toEqual({ kind: 'move', query, relStartMin })
  })

  it('a number that names the target is not an amount', () => {
    expect(parseCommand('push the 3 later', NOW)).toEqual({
      kind: 'relmove',
      query: '@at:900',
      relmove: { direction: 'later' },
    })
  })

  it('a clock-like title without a move lead is not a bare shift', () => {
    expect(parseCommand('1:1 with Dana back 30', NOW)).toEqual({ kind: 'chat' })
  })
})

describe('a bare hour in a keyless move', () => {
  it.each([
    ['move lunch to 1', 'lunch', 13 * 60, true, 60],
    ['move gym to 7', 'gym', 19 * 60, true, 7 * 60],
    ['move standup to 9', 'standup', 9 * 60, true, null],
    ['move standup to 11', 'standup', 11 * 60, true, null],
    ['move lunch to 13', 'lunch', 13 * 60, true, null],
    ['move lunch to 1am', 'lunch', 60, false, null],
  ] as const)('%s reads its stated destination', (line, query, toStartMin, bareHour, morning) => {
    expect(parseCommand(line, NOW)).toEqual({
      kind: 'move',
      query,
      toStartMin,
      ...(bareHour ? { bareHour: true } : {}),
      ...(morning != null ? { morningStartMin: morning } : {}),
    })
  })
})

describe('a bare move hour beside a day', () => {
  it.each([
    [
      'move gym to tomorrow at 7',
      {
        kind: 'move',
        query: 'gym',
        toDayKey: '1',
        toStartMin: 19 * 60,
        bareHour: true,
        morningStartMin: 7 * 60,
      },
    ],
    [
      'move lunch to friday at 3',
      {
        kind: 'move',
        query: 'lunch',
        toDayKey: '3',
        toStartMin: 15 * 60,
        bareHour: true,
        morningStartMin: 3 * 60,
      },
    ],
    [
      'move lunch to 1 tomorrow',
      {
        kind: 'move',
        query: 'lunch',
        toDayKey: '1',
        toStartMin: 13 * 60,
        bareHour: true,
        morningStartMin: 60,
      },
    ],
    [
      'move standup to thursday at 9',
      { kind: 'move', query: 'standup', toDayKey: '2', toStartMin: 9 * 60, bareHour: true },
    ],
    [
      'move standup to friday at 11',
      { kind: 'move', query: 'standup', toDayKey: '3', toStartMin: 11 * 60, bareHour: true },
    ],
    [
      'move lunch to this friday at 3',
      {
        kind: 'move',
        query: 'lunch',
        toDayKey: '3',
        toStartMin: 15 * 60,
        bareHour: true,
        morningStartMin: 3 * 60,
      },
    ],
  ] as const)('%s reads the day and hour by the same rule', (line, want) => {
    expect(parseCommand(line, NOW)).toEqual(want)
  })
})
