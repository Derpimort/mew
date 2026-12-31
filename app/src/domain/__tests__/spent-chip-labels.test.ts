/* The typed-line router recognizes a spent chip by its exact label and its
   message, never by a label inside other words. The ordinary grammar keeps its
   own meaning for the same words when no such chip exists. */
import { describe, expect, it } from 'vitest'
import { spentChipLabel } from '../choices'
import { parseCommand } from '../parse'
import type { ChatMessage } from '../types'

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

const ask = (label: string): ChatMessage => ({
  id: 'offer',
  role: 'mew',
  body: label,
  ts: 1,
  choices: [{ id: 'act', label, reply: label }],
})

describe('spent chip labels resolve by their exact words and message', () => {
  it.each(LABELS)('%s', (label) => {
    expect(spentChipLabel([ask(label)], label)).toEqual({
      msgId: 'offer',
      choice: { id: 'act', label, reply: label },
    })
  })

  it('a label inside other words is not a spent pick', () => {
    expect(spentChipLabel([ask('do it')], 'do it after the gym instead')).toBeNull()
    expect(parseCommand('do it after the gym instead', NOW).kind).toBe('chat')
  })

  it('the same series words still make a rule when no series chip is spent', () => {
    expect(parseCommand('every Wednesday', NOW).kind).toBe('remember')
  })
})
