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

  it('move it back to 3 keeps the referent and the existing bare-hour rule', () => {
    expect(parseCommand('move it back to 3', NOW)).toEqual({
      kind: 'move',
      query: '@referent',
    })
    expect(parseCommand('move lunch to 1', NOW)).toEqual({ kind: 'move', query: 'lunch' })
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
