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

  it('an ordinary series still plans when no series chip is spent', () => {
    expect(parseCommand('add gym every Wednesday at 7am', NOW).kind).toBe('plan')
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
    expect(answer('make it a to-do', { family: 'todo' })).toBe('todo')
  })

  it('an acknowledgment and an ordinary command stay different', () => {
    expect(answer('keep both', { id: 'keep' })).toBe('ack')
    expect(answer('undo that')).toBeNull()
  })

  it.each([
    ['every Monday', 'repeat team sync every Monday at 10'],
    ['just Thursday', 'add team sync on Thursday'],
  ])('a spent series label names its own command: %s', (label, reply) => {
    const extra = { family: 'series' as const, reply }
    expect(answer(label, extra)).toBe('answered')
    expect(answer(label, extra, true)).toBe('answered')
    expect(spentLine(choice(label, extra))).toBe(
      `"${label}" was for a series offer now closed. For those words, type "${reply}".`
    )
  })

  it.each([
    ['roll to Thursday', 'move the Deck polish to Thursday'],
    ['shift to 15:00', 'move the Deck polish to today at 15:00'],
    ['split around it', 'split the Deck polish around 9:30-10:15, keep 45m after'],
  ])('a spent rescue label names its own command: %s', (label, reply) => {
    const extra = { family: 'rescue' as const, reply }
    expect(answer(label, extra)).toBe('answered')
    expect(spentLine(choice(label, extra))).toBe(
      `"${label}" was for a rescue offer now closed. For those words, type "${reply}".`
    )
  })

  it('a picked sibling makes the acknowledgment answered', () => {
    expect(answer('keep both', { id: 'keep' }, true)).toBe('answered')
    expect(spentLine(choice('keep both', { id: 'keep' }))).toBe(
      '"keep both" was for an offer already answered. The week shows that answer. "undo that" takes back the newest change.'
    )
  })

  it('a to-do answered by a sibling points to the Inbox', () => {
    expect(answer('make it a to-do', { family: 'todo' }, true)).toBe('answered')
    expect(spentLine(choice('make it a to-do', { family: 'todo' }))).toBe(
      '"make it a to-do" was for an offer already answered. The Inbox holds that answer.'
    )
  })

  it.each(['close-aside-one', 'day-room-one'])(
    'an act answered by a sibling points to the week: %s',
    (id) => {
      const label = `words for ${id}`
      expect(answer(label, { id }, true)).toBe('answered')
      expect(spentLine(choice(label, { id }))).toBe(
        `"${label}" was for an offer already answered. The week shows that answer. "undo that" takes back the newest change.`
      )
    }
  )

  it.each([
    ['correction', 'c2'],
    ['receipt undo', 'undo'],
    ['help', 'c1'],
    ['model', 'c1'],
  ])('an unknown %s chip on a picked offer lets ordinary words through', (_kind, id) => {
    for (const label of [
      'undo that',
      'plan my day',
      'what are my rules?',
      'yes',
      'keep both',
      'make it a to-do',
      'not now',
    ])
      expect.soft(answer(label, { id }, true), label).toBeNull()
  })

  it.each([
    ['keep what I had', 'adopt-back', 'Your rules hold that answer.'],
    ['send them too', 'sample-send', 'Your brain holds that answer.'],
  ])('a picked %s chip names where its answer lives', (label, id, where) => {
    expect(answer(label, { id }, true)).toBe('answered')
    expect(spentLine(choice(label, { id }))).toBe(
      `"${label}" was for an offer already answered. ${where}`
    )
  })

  it.each(['notnow', 'later'])('nudge action id %s is not a chat acknowledgment', (id) => {
    expect(answer('not now', { id })).toBeNull()
  })
})
