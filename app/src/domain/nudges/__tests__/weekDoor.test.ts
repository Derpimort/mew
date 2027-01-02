/* Task 317: the Week's "nudge in chat" door. Its words and its target come
   from one nudge, so the words never name a day whose nudge the tap does not
   open: the waiting right-size nudge for the week's heavy day first, named by
   that day; with none, the newest waiting nudge, as "something is waiting".
   The browser pass saw "wed wants a kinder shape — nudge in chat" open a
   break-smaller nudge about a stalled task, with the nudge about the heavy
   day's shape (right-size, Thursday) above it. */

import { describe, expect, it } from 'vitest'
import type { ChatMessage, NudgeId } from '../../types'
import { weekDoor } from '../weekDoor'

const WED = '2026-09-16'
const THU = '2026-09-17'
const FRI = '2026-09-18'

let ts = 0
const nudge = (
  id: string,
  nudgeType: NudgeId,
  payload: Record<string, string | number>,
  more: Partial<ChatMessage> = {}
): ChatMessage => ({
  id,
  role: 'nudge',
  ts: ++ts,
  body: `${nudgeType} body`,
  nudgeType,
  payload,
  actions: [{ id: 'go', label: 'go', kind: 'primary' }],
  ...more,
})
const mew = (id: string): ChatMessage => ({ id, role: 'mew', ts: ++ts, body: 'a line' })

/* the door's promise, read off any answer: a named day is the day of the
   right-size nudge the tap opens */
const keepsItsWord = (chat: ChatMessage[], door: ReturnType<typeof weekDoor>) => {
  if (!door || door.dayKey === null) return true
  const target = chat.find((m) => m.id === door.id)
  return target?.nudgeType === 'right-size' && String(target.payload?.dayKey) === door.dayKey
}

describe("the Week's door names the nudge it opens (task 317)", () => {
  it('a heavy Thursday with its right-size nudge and a newer break-smaller: the words name Thursday, the tap opens right-size', () => {
    const chat = [
      nudge('rs-thu', 'right-size', { dayKey: THU }),
      nudge('bs', 'break-smaller', { blockId: 'inbox-sweep', dayKey: WED }),
      mew('line'),
    ]
    expect(weekDoor(chat, THU)).toEqual({ id: 'rs-thu', dayKey: THU })
  })

  it('a heavy Thursday and no waiting right-size nudge for it: "something is waiting", and the tap opens the newest', () => {
    const chat = [
      nudge('rs-fri', 'right-size', { dayKey: FRI }),
      nudge('bs', 'break-smaller', { blockId: 'inbox-sweep', dayKey: WED }),
    ]
    expect(weekDoor(chat, THU)).toEqual({ id: 'bs', dayKey: null })
  })

  it("Thursday's right-size nudge already answered does not count: the newest waiting nudge, with no day named", () => {
    const chat = [
      nudge('rs-thu', 'right-size', { dayKey: THU }, { resolved: 'keep as is' }),
      nudge('learn', 'learn-offer', { tag: 'deep work' }),
    ]
    expect(weekDoor(chat, THU)).toEqual({ id: 'learn', dayKey: null })
  })

  it('of two waiting right-size nudges for the heavy day, the newer one', () => {
    const chat = [
      nudge('rs-thu-old', 'right-size', { dayKey: THU }),
      nudge('rs-thu-new', 'right-size', { dayKey: THU }),
      nudge('bs', 'break-smaller', { blockId: 'inbox-sweep' }),
    ]
    expect(weekDoor(chat, THU)).toEqual({ id: 'rs-thu-new', dayKey: THU })
  })

  it('whatever the chat holds, a named day is the day of the right-size nudge the tap opens', () => {
    const chats = [
      [nudge('bs', 'break-smaller', { blockId: 'b', dayKey: WED })],
      [nudge('learn', 'learn-offer', { tag: 't' })],
      [
        nudge('rs-thu', 'right-size', { dayKey: THU }),
        nudge('bs', 'break-smaller', { blockId: 'b' }),
      ],
      [nudge('rs-fri', 'right-size', { dayKey: FRI })],
    ]
    for (const chat of chats)
      for (const heavy of [WED, THU, FRI, null])
        expect(
          keepsItsWord(chat, weekDoor(chat, heavy)),
          `${chat.map((m) => m.id)} with ${heavy}`
        ).toBe(true)
  })

  it('CONTROL: with no heavy day, the newest waiting nudge and no day', () => {
    const chat = [
      nudge('rs-thu', 'right-size', { dayKey: THU }),
      nudge('bs', 'break-smaller', { blockId: 'b' }),
    ]
    expect(weekDoor(chat, null)).toEqual({ id: 'bs', dayKey: null })
  })

  it('CONTROL: nothing waiting (answered, or no actions) opens nothing', () => {
    const chat = [
      nudge('rs-thu', 'right-size', { dayKey: THU }, { resolved: 'right-size it' }),
      nudge('info', 'drift', { tag: 't' }, { actions: [] }),
      mew('line'),
    ]
    expect(weekDoor(chat, THU)).toBeNull()
  })
})
