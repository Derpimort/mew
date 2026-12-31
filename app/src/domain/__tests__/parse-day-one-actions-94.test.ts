/* Task 94, second slice B5-B9: the day-one acts that stay out of the inbox. */

import { describe, expect, it } from 'vitest'
import { parseCommand } from '../parse'

const NOW = new Date(2026, 5, 9, 9, 40)
const read = (text: string) => parseCommand(text, NOW)

describe('task 94 B5: a block splits into two', () => {
  it.each<[string, object]>([
    ['split deep work in half', { kind: 'split', query: 'deep work', split: { into: 'halves' } }],
    [
      'split paperwork into two 30 minute blocks',
      { kind: 'split', query: 'paperwork', split: { into: { headMin: 30 } } },
    ],
    ['split the walk in two', { kind: 'split', query: 'walk', split: { into: 'halves' } }],
  ])('"%s"', (text, want) => {
    expect(read(text)).toMatchObject(want)
  })

  it('keeps the words when no block answers to the split name', () => {
    expect(read('split the bill in half')).toMatchObject({ orCapture: 'split the bill in half' })
  })
})

describe('task 94 B6-B9: clear a part of the day, swap, progress and quiet', () => {
  it.each([
    ['clear my afternoon', 'afternoon'],
    ['clear this afternoon', 'afternoon'],
    ['clear my afternoon blocks', 'afternoon'],
    ['clear my morning', 'morning'],
    ['clear my day', 'today'],
  ])('"%s" scopes the clear to %s', (text, scope) => {
    expect(read(text)).toMatchObject({ kind: 'clear', scope })
  })

  it('"swap fitness and paperwork" trades the two times', () => {
    expect(read('swap fitness and paperwork')).toMatchObject({
      kind: 'swap',
      swap: { first: 'fitness', second: 'paperwork' },
      orCapture: 'swap fitness and paperwork',
    })
  })

  it('lifts each swap target time and the recurring scope', () => {
    expect(read('swap fitness at 9:00 and paperwork at 11:00 just this one')).toMatchObject({
      kind: 'swap',
      swap: { first: 'fitness', second: 'paperwork', firstAt: '9:00', secondAt: '11:00' },
      seriesScope: 'this',
    })
  })

  it.each(['what did I get done today?', 'how am I doing today?'])(
    '"%s" reads the day without changing it',
    (text) => {
      expect(read(text)).toMatchObject({ kind: 'list', list: { day: 0, progress: true } })
    }
  )

  it('"stop suggesting that" quiets the last nudge kind', () => {
    expect(read('stop suggesting that')).toMatchObject({ kind: 'silence' })
  })
})
