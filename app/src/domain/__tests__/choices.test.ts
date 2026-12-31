/* #254 — chip liveness is derived, never stored. These predicates are the one
   home for "is this chip still clickable?", shared by the store's pick guard
   and the session log's inert rendering — one reason to fail each. */

import { describe, expect, it } from 'vitest'
import {
  choicePicked,
  choicesActive,
  choicesSuperseded,
  nudgeAskedAgain,
  nudgesAskedAgain,
  typedChipLabel,
} from '../choices'
import type { ChatMessage } from '../types'

const mew = (id: string, choices?: ChatMessage['choices']): ChatMessage => ({
  id,
  role: 'mew',
  body: 'which one?',
  ts: 1,
  ...(choices ? { choices } : {}),
})
const user = (id: string): ChatMessage => ({ id, role: 'user', body: 'hello', ts: 2 })

const CHOICES = [
  { id: 'c1', label: 'the 7:00', reply: 'remove gym 7:00' },
  { id: 'c2', label: 'the 18:30', reply: 'remove gym 18:30' },
]

describe('choicePicked', () => {
  it('is false while nothing was picked, true once any option was', () => {
    expect(choicePicked(mew('m1', CHOICES))).toBe(false)
    expect(choicePicked(mew('m1', [CHOICES[0], { ...CHOICES[1], picked: true }]))).toBe(true)
  })

  it('a message without choices has nothing picked', () => {
    expect(choicePicked(mew('m1'))).toBe(false)
  })
})

describe('choicesSuperseded', () => {
  it('live while only mew messages follow', () => {
    const chat = [mew('m1', CHOICES), mew('m2')]
    expect(choicesSuperseded(chat, 'm1')).toBe(false)
  })

  it('superseded the moment a newer user message lands', () => {
    const chat = [mew('m1', CHOICES), user('u1')]
    expect(choicesSuperseded(chat, 'm1')).toBe(true)
  })

  it('an earlier user message does not supersede', () => {
    const chat = [user('u0'), mew('m1', CHOICES)]
    expect(choicesSuperseded(chat, 'm1')).toBe(false)
  })

  it('a message not in the chat is treated as superseded (never clickable)', () => {
    expect(choicesSuperseded([user('u0')], 'ghost')).toBe(true)
  })
})

describe('choicesActive', () => {
  it('active: options exist, none picked, nothing newer from the user', () => {
    const msg = mew('m1', CHOICES)
    expect(choicesActive([msg], msg)).toBe(true)
  })

  it('inert after a pick', () => {
    const msg = mew('m1', [{ ...CHOICES[0], picked: true }, CHOICES[1]])
    expect(choicesActive([msg], msg)).toBe(false)
  })

  it('inert after a superseding user message', () => {
    const msg = mew('m1', CHOICES)
    expect(choicesActive([msg, user('u1')], msg)).toBe(false)
  })

  it('a plain mew message is never active', () => {
    const msg = mew('m1')
    expect(choicesActive([msg], msg)).toBe(false)
  })
})

describe('typedChipLabel (#139)', () => {
  it("reads the live chips' own labels, case and punctuation aside", () => {
    const ask = mew('m1', CHOICES)
    expect(typedChipLabel([ask], 'the 18:30')).toEqual({ msgId: 'm1', choiceId: 'c2' })
    expect(typedChipLabel([ask], '  The 7:00.  ')).toEqual({ msgId: 'm1', choiceId: 'c1' })
    expect(typedChipLabel([ask], 'the  7:00')).toEqual({ msgId: 'm1', choiceId: 'c1' })
  })

  it('says nothing about anything else the owner types', () => {
    const ask = mew('m1', CHOICES)
    expect(typedChipLabel([ask], 'the 9:00')).toBeNull()
    expect(typedChipLabel([ask], 'remove the 7:00 one')).toBeNull() // not the whole message
    expect(typedChipLabel([ask], '')).toBeNull()
  })

  it('two chips reading the same way answer for neither', () => {
    /* no family ships duplicate labels today, and this is why it stays that
       way: an ambiguous answer must never be resolved by chip order */
    const twins = mew('m1', [
      { id: 'c1', label: 'tomorrow 9:00', reply: 'move the deck to tomorrow at 9:00' },
      { id: 'c2', label: 'tomorrow 9:00', reply: 'move the notes to tomorrow at 9:00' },
    ])
    expect(typedChipLabel([twins], 'tomorrow 9:00')).toBeNull()
  })

  it('the looser reading of one chip never beats another chip that reads EXACTLY (#139 slice 2)', () => {
    /* the order is the safety, not the rules: "8:30" is a loose reading of "the
       8:30" and the exact label of the other chip, so the exact one must win.
       No ask ships this shape today — it is constructed precisely because a
       future one might, and because order is what a reviewer cannot see. */
    const both = mew('m1', [
      { id: 'loose', label: 'the 8:30', reply: 'move the gym to 15:00 — the 8:30' },
      { id: 'exactly', label: '8:30', reply: 'move the gym to 15:00 — 8:30' },
    ])
    expect(typedChipLabel([both], '8:30')).toEqual({ msgId: 'm1', choiceId: 'exactly' })
    /* and the other way round: "the 8:30" is exact on the first chip */
    expect(typedChipLabel([both], 'the 8:30')).toEqual({ msgId: 'm1', choiceId: 'loose' })
  })

  it('an ambiguous EXACT match refuses instead of falling through to a looser one', () => {
    /* coderpa's green on #159, with their own proof: two chips reading "8:30"
       exactly, and a third whose looser reading also collides. Falling through
       would answer with the THIRD chip — the owner types words two chips carry
       exactly and MEW picks a different one. Contrived on purpose; the one-match
       law is for contrived cases, and the pass BOUNDARY needs it as much as the
       inside of a pass does. */
    const ask = mew('m1', [
      { id: 'first', label: '8:30', reply: 'move the gym — first' },
      { id: 'second', label: '8:30', reply: 'move the gym — second' },
      { id: 'looser', label: 'the 8:30', reply: 'move the gym — looser' },
    ])
    expect(typedChipLabel([ask], '8:30')).toBeNull()
    /* the looser chip still answers to its own whole label */
    expect(typedChipLabel([ask], 'the 8:30')).toEqual({ msgId: 'm1', choiceId: 'looser' })
  })

  it('a label read loosely still refuses when it points at more than one chip', () => {
    const twins = mew('m1', [
      { id: 'wed', label: 'the 8:30 (Wednesday)', reply: 'move it — wed' },
      { id: 'thu', label: 'the 8:30 (Thursday)', reply: 'move it — thu' },
    ])
    expect(typedChipLabel([twins], 'the 8:30')).toBeNull()
    expect(typedChipLabel([twins], '8:30')).toBeNull()
    /* each still answers to its own whole label */
    expect(typedChipLabel([twins], 'the 8:30 (thursday)')).toEqual({ msgId: 'm1', choiceId: 'thu' })
  })

  it('the looser readings a chip label carries', () => {
    const ask = mew('m1', [
      { id: 'a', label: 'the 18:30 (Wednesday)', reply: 'x' },
      { id: 'b', label: 'keep it as planned', reply: 'y' },
    ])
    /* bracket gone, article gone, both gone */
    expect(typedChipLabel([ask], 'the 18:30')).toEqual({ msgId: 'm1', choiceId: 'a' })
    expect(typedChipLabel([ask], '18:30 (wednesday)')).toEqual({ msgId: 'm1', choiceId: 'a' })
    expect(typedChipLabel([ask], '18:30')).toEqual({ msgId: 'm1', choiceId: 'a' })
    /* a plain label has no looser reading to find, and is unharmed */
    expect(typedChipLabel([ask], 'keep it as planned')).toEqual({ msgId: 'm1', choiceId: 'b' })
    expect(typedChipLabel([ask], 'keep it')).toBeNull()
  })

  it('only while they are live: a pick or a newer user turn retires them', () => {
    const older = mew('m1', CHOICES)
    const newer = mew('m2', [{ id: 'd1', label: 'do it', reply: 'go ahead' }])
    /* task 257: no line of the owner's came after the older ask, so its chips
       are live on screen, and their labels answer as a tap does (this row read
       null here while only the newest chips message was read) */
    expect(typedChipLabel([older, newer], 'the 7:00')).toEqual({ msgId: 'm1', choiceId: 'c1' })
    expect(typedChipLabel([older, newer], 'do it')).toEqual({ msgId: 'm2', choiceId: 'd1' })
    const picked = mew('m3', [{ id: 'e1', label: 'do it', reply: 'go ahead', picked: true }])
    expect(typedChipLabel([picked], 'do it')).toBeNull()
    /* and a newer USER turn retires them too (#254's own law), which is exactly
       why the store asks this question BEFORE it posts the typed message: asked
       afterwards, the owner's own words would supersede the chips they name and
       no label could ever match */
    expect(typedChipLabel([newer, user('u1')], 'do it')).toBeNull()
    expect(typedChipLabel([older, newer, user('u1')], 'the 7:00')).toBeNull()
  })
})

/* Task 257: the chips on screen are every live chip, not only the newest
   message's. A lasting way back stays tappable under newer chips (the sample's
   "send them too", a series' "end it where it was", a close's "bring them
   in"), so its words reach it too */
describe('typedChipLabel: every live chip on screen, newest first (task 257)', () => {
  const SEND = { id: 'sample-send', label: 'send them too', reply: 'send them too', lasting: true }
  const DO_IT = [{ id: 'd1', label: 'do it', reply: 'go ahead' }]

  it('a lasting chip under a newer chips message is reached by its words', () => {
    const sample = mew('sample', [SEND])
    const later = mew('m2', DO_IT)
    expect(typedChipLabel([sample, later], 'send them too')).toEqual({
      msgId: 'sample',
      choiceId: 'sample-send',
    })
    /* it lasts through the owner's own lines, so their words reach it after one */
    expect(typedChipLabel([sample, user('u1'), later], 'Send them too.')).toEqual({
      msgId: 'sample',
      choiceId: 'sample-send',
    })
    /* the newer message's words still answer for its own chip */
    expect(typedChipLabel([sample, user('u1'), later], 'do it')).toEqual({
      msgId: 'm2',
      choiceId: 'd1',
    })
  })

  it('two live chips that read the same resolve to the newest; a spent one is passed over', () => {
    const back = (id: string, picked = false) =>
      mew(id, [
        { id: `${id}-back`, label: 'put it back', reply: 'put it back', lasting: true, picked },
      ])
    expect(typedChipLabel([back('m1'), back('m2')], 'put it back')).toEqual({
      msgId: 'm2',
      choiceId: 'm2-back',
    })
    expect(typedChipLabel([back('m1'), back('m2', true)], 'put it back')).toEqual({
      msgId: 'm1',
      choiceId: 'm1-back',
    })
  })

  it('the exact label first, across the screen: a looser reading on a newer message never beats it (#139 slice 2)', () => {
    const older = mew('m1', [{ id: 'exactly', label: '8:30', reply: 'x', lasting: true }])
    const newer = mew('m2', [{ id: 'loose', label: 'the 8:30 (Wednesday)', reply: 'y' }])
    expect(typedChipLabel([older, newer], '8:30')).toEqual({ msgId: 'm1', choiceId: 'exactly' })
    /* with no exact label on screen, the looser reading answers, newest first */
    expect(typedChipLabel([older, newer], 'the 8:30')).toEqual({ msgId: 'm2', choiceId: 'loose' })
  })

  it('GUARD: two chips of the newest message that read the same answer for neither, an older one aside', () => {
    const older = mew('m1', [{ id: 'o1', label: 'tomorrow 9:00', reply: 'x', lasting: true }])
    const twins = mew('m2', [
      { id: 'c1', label: 'tomorrow 9:00', reply: 'move the deck to tomorrow at 9:00' },
      { id: 'c2', label: 'tomorrow 9:00', reply: 'move the notes to tomorrow at 9:00' },
    ])
    expect(typedChipLabel([older, twins], 'tomorrow 9:00')).toBeNull()
  })
})

/* Task 92: a tick can ask the same again while an older card still waits (the
   right-size ask comes back after its cooldown). The newest card is the live
   one; an older card with the same ask has its actions inert, in the log and
   in the store's nudgeAction, so the same action is never offered twice.
   "Newer" is a later ts: a start reads the chat back from storage, where two
   cards of one millisecond can come back in either order. */
describe('a nudge card asked again (task 92)', () => {
  const RIGHT_SIZE = [
    { id: 'rightsize', label: 'Right-size it', kind: 'primary' as const },
    { id: 'keep', label: 'Keep as is', kind: 'secondary' as const },
  ]
  const card = (id: string, ts: number, over: Partial<ChatMessage> = {}): ChatMessage => ({
    id,
    role: 'nudge',
    body: 'you have planned 7 hours of deep work thursday',
    ts,
    nudgeType: 'right-size',
    actions: RIGHT_SIZE,
    payload: { dayKey: '2026-06-11' },
    ...over,
  })

  it('the same kind about the same thing: the older card is asked again, the newest is live', () => {
    const chat = [card('n1', 10), user('u1'), mew('m1'), card('n2', 20)]
    expect([...nudgesAskedAgain(chat)]).toEqual(['n1'])
    expect(nudgeAskedAgain(chat, 'n1')).toBe(true)
    expect(nudgeAskedAgain(chat, 'n2')).toBe(false)
  })

  it('three of one ask: all but the newest; the payload’s key order does not matter', () => {
    const chat = [
      card('n1', 10, { payload: { dayKey: '2026-06-11', extra: 1 } }),
      card('n2', 20, { payload: { extra: 1, dayKey: '2026-06-11' } }),
      card('n3', 30, { payload: { dayKey: '2026-06-11', extra: 1 } }),
    ]
    expect([...nudgesAskedAgain(chat)].sort()).toEqual(['n1', 'n2'])
  })

  it('newer is a later time, not a later place: read back out of order, the older is still the one', () => {
    const chat = [card('n2', 20), card('n1', 10)]
    expect([...nudgesAskedAgain(chat)]).toEqual(['n1'])
    expect(nudgeAskedAgain(chat, 'n1')).toBe(true)
    expect(nudgeAskedAgain(chat, 'n2')).toBe(false)
  })

  it('two cards of one millisecond: neither is asked again, in either order', () => {
    for (const chat of [
      [card('n1', 10), card('n2', 10)],
      [card('n2', 10), card('n1', 10)],
    ]) {
      expect(nudgesAskedAgain(chat).size).toBe(0)
      expect(nudgeAskedAgain(chat, 'n1')).toBe(false)
      expect(nudgeAskedAgain(chat, 'n2')).toBe(false)
    }
  })

  it('a newer card that was answered still asks it again', () => {
    const chat = [card('n1', 10), card('n2', 20, { resolved: 'Keep as is' })]
    expect(nudgeAskedAgain(chat, 'n1')).toBe(true)
  })

  it('another day, another kind or other actions is another ask: all stay live', () => {
    const chat = [
      card('n1', 10),
      card('n2', 20, { payload: { dayKey: '2026-06-12' } }),
      card('n3', 30, { nudgeType: 'drift' }),
      card('n4', 40, { actions: [RIGHT_SIZE[1]] }),
    ]
    expect(nudgesAskedAgain(chat).size).toBe(0)
  })

  it('a card with no actions asks nothing; other rows and an unknown id are never asked again', () => {
    const chat = [
      card('n1', 10, { actions: [] }),
      card('n2', 20, { actions: [] }),
      mew('m1'),
      user('u1'),
    ]
    expect(nudgesAskedAgain(chat).size).toBe(0)
    expect(nudgeAskedAgain(chat, 'm1')).toBe(false)
    expect(nudgeAskedAgain(chat, 'nope')).toBe(false)
  })
})
