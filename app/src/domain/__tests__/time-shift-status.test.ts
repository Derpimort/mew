import { describe, expect, it } from 'vitest'
import { parseCommand } from '../parse'

const NOW = new Date(2026, 5, 9, 9, 40)

describe('a time said in passing is not a move', () => {
  it.each([
    ['back at 3', 'capture'],
    ['I have a check-up at 10', 'plan'],
    ['back by 3', 'capture'],
    ['back in 10', 'capture'],
  ] as const)('%s keeps its %s reading', (line, kind) => {
    expect(parseCommand(line, NOW)).toMatchObject({ kind })
  })

  it('move it back to 3 reads 3 as a clock, never a three-minute shift', () => {
    const read = parseCommand('move it back to 3', NOW)
    expect(read).toMatchObject({ kind: 'move', toStartMin: 3 * 60 })
    expect(read).not.toHaveProperty('relStartMin')
  })

  it.each([
    ['push it back by 30', 30],
    ['push it up 30 min', -30],
  ] as const)('%s still moves by its signed amount', (line, relStartMin) => {
    expect(parseCommand(line, NOW)).toMatchObject({ kind: 'move', relStartMin })
  })
})
