/* Task 92 (C, A): a nudge card's actions carry their subject in their names,
   and a card that a newer card asks again keeps its words with its actions
   inert. On screen the actions read "keep as is", beside the card's words; a
   screen reader listing the page's buttons hears each name alone, so the name
   says what it is about: "keep as is: Thursday's plan".

   nudgeSubject is pure. The card is rendered as SessionLog's own LogLine, to
   static markup; the store is not read for a day's plan, so these rows need
   none. Neutral fixtures. */

import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { LogLine } from '../SessionLog'
import { nudgeSubject } from '../nudgeSubject'
import type { Block, Capture, ChatMessage } from '../../../domain/types'

const TODAY = '2026-06-10' // a Wednesday
const THURSDAY = '2026-06-11'

const nudge = (over: Partial<ChatMessage>): ChatMessage => ({
  id: 'n1',
  role: 'nudge',
  body: 'a card',
  ts: new Date(2026, 5, 10, 9, 0).getTime(),
  nudgeType: 'drift',
  nudgeLabel: 'drift check-in',
  actions: [{ id: 'still', label: 'Still on it', kind: 'primary' }],
  ...over,
})

const BLOCK: Block = {
  id: 'b1',
  title: 'Inbox sweep — the long one',
  tag: 'work',
  dayKey: TODAY,
  startMin: 9 * 60,
  endMin: 10 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}
const CAPTURE: Capture = { id: 'c1', title: 'Call the plumber', createdAt: 1, status: 'open' }

describe('task 92: what a nudge card is about', () => {
  const subject = (payload: ChatMessage['payload']) =>
    nudgeSubject(nudge({ payload }), [BLOCK], [CAPTURE], TODAY)

  it('a block, by its id, its title up to the dash', () => {
    expect(subject({ blockId: 'b1' })).toBe('Inbox sweep')
    expect(subject({ restId: 'b1', intruderId: 'b2' })).toBe('Inbox sweep')
    expect(subject({ doneIds: 'b1,b9' })).toBe('Inbox sweep')
  })

  it('a capture, a title or a rule the payload names', () => {
    expect(subject({ captureId: 'c1', dayKey: THURSDAY, startMin: 600 })).toBe('Call the plumber')
    expect(subject({ blockId: 'gone', title: 'Taxes — Q2' })).toBe('Taxes')
    expect(subject({ match: 'gym', kind: 'time-default' })).toBe('gym')
  })

  it('a day: its plan', () => {
    expect(subject({ dayKey: THURSDAY })).toBe('Thursday’s plan')
    expect(subject({ dayKey: TODAY })).toBe('today’s plan')
  })

  it('a card that names nothing: its own label', () => {
    expect(subject({ durMin: 5 })).toBe('drift check-in')
    expect(subject(undefined)).toBe('drift check-in')
  })
})

describe('task 92: the card’s actions', () => {
  const RIGHT_SIZE = nudge({
    nudgeType: 'right-size',
    nudgeLabel: 'right-size',
    actions: [
      { id: 'rightsize', label: 'Right-size it', kind: 'primary' },
      { id: 'keep', label: 'Keep as is', kind: 'secondary' },
    ],
    payload: { dayKey: THURSDAY },
  })
  const buttons = (html: string) => html.match(/<button[^>]*>/g) ?? []

  it('each action’s name carries the card’s subject, and each is a live tab stop', () => {
    const html = renderToStaticMarkup(<LogLine msg={RIGHT_SIZE} />)
    const tags = buttons(html)
    expect(tags).toHaveLength(2)
    expect(tags[0]).toContain('aria-label="right-size it: Thursday’s plan"')
    expect(tags[1]).toContain('aria-label="keep as is: Thursday’s plan"')
    expect(tags.some((t) => t.includes('disabled'))).toBe(false)
    expect(html).toContain('>keep as is<')
  })

  it('asked again by a newer card: the words stay, the actions are inert and say why', () => {
    const html = renderToStaticMarkup(<LogLine msg={RIGHT_SIZE} superseded />)
    const tags = buttons(html)
    expect(tags).toHaveLength(2)
    expect(tags.every((t) => / disabled=""/.test(t))).toBe(true)
    expect(tags[1]).toContain('aria-label="keep as is: Thursday’s plan, asked again below"')
    expect(html).toContain('a card')
  })
})
