/* A spent chip's exact words are not an inbox thought or a standing note. A
   longer sentence that merely contains those words keeps its ordinary read. */
import { describe, expect, it } from 'vitest'
import { parseCommand } from '../parse'

const NOW = new Date(2026, 5, 9, 9, 40)
const LABELS = [
  'every Wednesday',
  'just Wednesday',
  'keep it in my brain',
  'keep it on this device',
  'make it a to-do',
  'use this day',
  'at your minimums',
  'meals only',
  'keep what I had',
  'send them too',
  'end it where it was',
  'bring them in',
  'let them go',
  'keep both',
  'keep it here',
  'just today',
  'leave as-is',
  'keep the day as it is',
  'keep them',
  'keep it as planned',
  'keep them as they are',
  'keep things as they are',
  'not now',
  'roll to tomorrow',
]

describe('spent chip labels stay out of the Inbox and the rulebook', () => {
  it.each(LABELS)('%s', (label) => {
    const parsed = parseCommand(label, NOW)
    expect(parsed.kind, 'not a capture').not.toBe('capture')
    expect(parsed.kind, 'not a standing note').not.toBe('remember')
  })

  it('a label inside other words keeps its ordinary read', () => {
    expect(parseCommand('do it after the gym instead', NOW).kind).toBe('chat')
  })

  it('the same series words still make a rule when no series chip is spent', () => {
    expect(parseCommand('every Wednesday', NOW).kind).toBe('remember')
  })
})
