import { describe, expect, it } from 'vitest'
import { parseCommand } from '../parse'

const NOW = new Date(2026, 5, 9, 9, 40)

describe('a time said in passing is not a move', () => {
  it.each([
    ['back at 3', 'capture'],
    ['I have a check-up at 10', 'plan'],
  ] as const)('%s keeps its %s reading', (line, kind) => {
    expect(parseCommand(line, NOW)).toMatchObject({ kind })
  })

  it.each(['move it back to 3', 'push it up 30 min'])('%s still moves', (line) => {
    expect(parseCommand(line, NOW)).toMatchObject({ kind: 'move' })
  })
})
