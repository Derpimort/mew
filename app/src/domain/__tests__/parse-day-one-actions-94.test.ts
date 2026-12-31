/* Task 94, second slice B5-B9: the day-one acts that stay out of the inbox. */

import { describe, expect, it } from 'vitest'
import { parseCommand } from '../parse'

const NOW = new Date(2026, 5, 9, 9, 40)
const read = (text: string) => parseCommand(text, NOW)

describe('task 94 B5: a block splits into two', () => {
  it.each<[string, object]>([
    ['split deep work in half', { kind: 'split', query: 'deep work', split: { pieces: 2 } }],
    [
      'split paperwork into two 30 minute blocks',
      { kind: 'split', query: 'paperwork', split: { pieces: 2, eachMin: 30 } },
    ],
    ['split the walk in two', { kind: 'split', query: 'the walk', split: { pieces: 2 } }],
  ])('"%s"', (text, want) => {
    expect(read(text)).toMatchObject(want)
  })
})

describe('task 94 B6-B9: clear a part of the day, swap, progress and quiet', () => {
  it('"clear my afternoon" scopes the clear to this afternoon', () => {
    expect(read('clear my afternoon')).toMatchObject({ kind: 'clear', scope: 'afternoon' })
  })

  it('"swap fitness and paperwork" trades the two times', () => {
    expect(read('swap fitness and paperwork')).toMatchObject({
      kind: 'swap',
      swap: { first: 'fitness', second: 'paperwork' },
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
