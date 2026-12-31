/* Task 254: the Inbox's offer keeps a standing time and a length said in plain words ("gym is
   always at 9am", "deck review takes 90 min", the time-default and the duration-default the
   keyless floor writes), as a typed "add gym tomorrow" keeps them, and its line says why in the
   typed ask's words ("your standing rule"). The rows read at the release tip (board result 8619):
   inbox.ts handed resolveTaskSpec no stated rules, so the offer was the floor's slot at 30 min.
   Pure, keyless, neutral fixtures. */

import { describe, expect, it } from 'vitest'
import type { Block, InboxItem, PrefPayload } from '../types'
import { fitOffers } from '../inbox'

const TUE = (h: number, m = 0) => new Date(2026, 5, 9, h, m) // Tuesday, June 9
const TODAY = '2026-06-09'
const WED = '2026-06-10'
const THU = '2026-06-11'
const NINE = 9 * 60

const GYM_AT_NINE: PrefPayload = {
  kind: 'time-default',
  match: 'gym',
  value: 'starts 09:00',
  stated: 'gym is always at 9am',
}
const DECK_LENGTH: PrefPayload = {
  kind: 'duration-default',
  match: 'deck review',
  value: '90m',
  stated: 'deck review takes 90 min',
}

const item = (id: string, title: string): InboxItem => ({ id, title, createdAt: 0, status: 'open' })
const offer = (it: InboxItem, prefs: PrefPayload[], now = TUE(20), blocks: Block[] = []) =>
  fitOffers([it], blocks, [], now, { energyFit: false, prefs })[0]
const slot = (o: { dayKey: string; startMin: number }) => ({
  dayKey: o.dayKey,
  startMin: o.startMin,
})

describe('task 254: the Inbox offers a standing time said in plain words (pure)', () => {
  it('at 20:00 the offer is the next 9:00, on Wednesday, and its line says why', () => {
    const o = offer(item('gym', 'gym'), [GYM_AT_NINE])
    expect(slot(o), 'the standing time, the next day it comes').toEqual({
      dayKey: WED,
      startMin: NINE,
    })
    expect(o.reason, 'in the typed ask’s words').toContain('your standing rule')
  })

  it('at 8:00 the standing time is still ahead: the offer is today at 9:00', () => {
    const o = offer(item('gym', 'gym'), [GYM_AT_NINE], TUE(8))
    expect(slot(o), 'today, at the standing time').toEqual({ dayKey: TODAY, startMin: NINE })
  })

  it('a day whose 9:00 is held is passed over for the next day it is free', () => {
    const held: Block = {
      id: 'standup',
      title: 'Team standup',
      tag: 'work',
      dayKey: WED,
      startMin: 8 * 60 + 45,
      endMin: 9 * 60 + 30,
      protected: false,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'user',
    }
    const o = offer(item('gym', 'gym'), [GYM_AT_NINE], TUE(20), [held])
    expect(slot(o), 'Thursday, the next 9:00 that is free').toEqual({ dayKey: THU, startMin: NINE })
  })
})

describe('task 254: the Inbox offers a length said in plain words (pure)', () => {
  it('the offer holds 90 min, and its line says why', () => {
    const o = offer(item('deck', 'deck review'), [DECK_LENGTH])
    expect(o.durationMin, 'the standing length').toBe(90)
    expect(o.reason, 'in the typed ask’s words').toContain('your standing rule')
  })
})

describe('task 254: an item no rule names keeps the floor’s offer (pure)', () => {
  it('(guard) the rules for other items leave its offer as it is with no rules at all', () => {
    const bank = item('bank', 'call the bank')
    expect(offer(bank, [GYM_AT_NINE, DECK_LENGTH])).toEqual(offer(bank, []))
  })
})
