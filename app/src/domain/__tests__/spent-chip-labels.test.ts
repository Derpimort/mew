/* A spent chip's exact words are not an inbox thought or a standing note. A
   longer sentence that merely contains those words keeps its ordinary read. */
import { describe, expect, it } from 'vitest'
import { parseCommand } from '../parse'
import { spentAnswer, spentLine } from '../choices'
import type { ChatChoice, ChatMessage } from '../types'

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

  it('an ordinary series still makes a rule when no series chip is spent', () => {
    expect(parseCommand('add gym every Wednesday at 7am', NOW).kind).toBe('remember')
  })
})

describe('the spent answer is classified by family and current state', () => {
  const choice = (label: string, extra: Partial<ChatChoice> = {}): ChatChoice => ({
    id: 'act',
    label,
    reply: label,
    ...extra,
  })
  const answer = (label: string, extra: Partial<ChatChoice> = {}, picked = false) => {
    const chip = choice(label, extra)
    const msg: ChatMessage = {
      id: 'offer',
      role: 'mew',
      body: label,
      ts: 1,
      choices: [chip, choice('do it', { picked })],
    }
    return spentAnswer(msg, chip, label)
  }

  it('an id-routed act and a to-do keep their own doors', () => {
    expect(answer('keep it in my brain', { id: 'brain-records-yes' })).toBe('act')
    expect(answer('make it a to-do')).toBe('todo')
  })

  it('an acknowledgment and an ordinary command stay different', () => {
    expect(answer('keep both')).toBe('ack')
    expect(answer('undo that')).toBeNull()
  })

  it.each(['every Monday', 'just Thursday'])('a spent series label is answered: %s', (label) => {
    expect(answer(label, { family: 'series' })).toBe('answered')
    expect(spentLine(choice(label, { family: 'series' }))).toContain('Name the title and day')
  })

  it.each(['roll to Thursday', 'shift to 15:00', 'split around it'])(
    'a spent rescue label is answered: %s',
    (label) => {
      expect(answer(label, { family: 'rescue' })).toBe('answered')
      expect(spentLine(choice(label, { family: 'rescue' }))).toContain('Name the block and day')
    }
  )

  it('a picked sibling makes the acknowledgment answered', () => {
    expect(answer('keep both', {}, true)).toBe('answered')
    expect(spentLine(choice('keep both'))).toContain('Settings holds the current choice')
  })
})
