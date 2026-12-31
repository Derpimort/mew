/* Task 258: a nudge's button and a scenario card's name, typed. The two pure
   readers the store's typed-words path asks before the keyless grammar: which
   open nudge's button the words read as, and which shown scenario they name.
   Neutral fixtures; nothing runs but the readers. */

import { describe, expect, it } from 'vitest'
import { typedNudgeAction, typedScenarioName } from '../choices'
import type { ChatMessage, NudgeAction, StoredScenario } from '../types'

const nudge = (
  id: string,
  actions: Pick<NudgeAction, 'id' | 'label'>[],
  over: Partial<ChatMessage> = {}
): ChatMessage => ({
  id,
  role: 'nudge',
  body: 'a card',
  ts: 1,
  nudgeType: 'heads-up',
  actions: actions.map((a) => ({ ...a, kind: 'secondary' as const })),
  ...over,
})
const user = (id: string): ChatMessage => ({ id, role: 'user', body: 'hello', ts: 2 })
const mew = (id: string): ChatMessage => ({ id, role: 'mew', body: 'sure', ts: 2 })

const INBOX = [
  { id: 'place', label: 'place it' },
  { id: 'notnow', label: 'not now' },
]
const UPDATE = [
  { id: 'restart', label: 'restart now' },
  { id: 'later', label: 'not now' },
]

describe("typedNudgeAction (task 258): an open nudge's button, typed", () => {
  it("reads an open nudge's own button labels, case, space and one end mark aside", () => {
    const chat = [nudge('n1', INBOX, { nudgeType: 'inbox-offer' })]
    expect(typedNudgeAction(chat, 'not now')).toEqual({
      msgId: 'n1',
      actionId: 'notnow',
      others: 0,
    })
    expect(typedNudgeAction(chat, '  Place it. ')).toEqual({
      msgId: 'n1',
      actionId: 'place',
      others: 0,
    })
  })

  it('an open nudge stays answerable under later lines of either side', () => {
    const chat = [nudge('n1', INBOX, { nudgeType: 'inbox-offer' }), user('u1'), mew('m1')]
    expect(typedNudgeAction(chat, 'place it')).toEqual({
      msgId: 'n1',
      actionId: 'place',
      others: 0,
    })
  })

  it('two open nudges with the same button: the newest, and the count of the others', () => {
    const chat = [
      nudge('n1', INBOX, { nudgeType: 'inbox-offer' }),
      nudge('n2', UPDATE, { nudgeType: 'update' }),
    ]
    expect(typedNudgeAction(chat, 'not now')).toEqual({
      msgId: 'n2',
      actionId: 'later',
      others: 1,
    })
  })

  it('an answered nudge is passed over: the open one under it is the one', () => {
    const chat = [
      nudge('n1', INBOX, { nudgeType: 'inbox-offer' }),
      nudge('n2', UPDATE, { nudgeType: 'update', resolved: 'not now' }),
    ]
    expect(typedNudgeAction(chat, 'not now')).toEqual({
      msgId: 'n1',
      actionId: 'notnow',
      others: 0,
    })
  })

  it('says nothing for words no open button reads (guard)', () => {
    const chat = [nudge('n1', INBOX, { nudgeType: 'inbox-offer' })]
    expect(typedNudgeAction(chat, 'not now please')).toBeNull()
    expect(typedNudgeAction(chat, 'place')).toBeNull()
    expect(typedNudgeAction([], 'not now')).toBeNull()
    expect(
      typedNudgeAction(
        [nudge('n1', INBOX, { nudgeType: 'inbox-offer', resolved: 'place it' })],
        'not now'
      )
    ).toBeNull()
  })

  it('two buttons of one nudge that read the same answer for neither (guard)', () => {
    const chat = [
      nudge('n1', [
        { id: 'a', label: 'Keep it' },
        { id: 'b', label: 'keep it' },
      ]),
    ]
    expect(typedNudgeAction(chat, 'keep it')).toBeNull()
  })
})

describe('typedNudgeAction (review of task 258): a button that acts now, and no question', () => {
  it('passes over a card whose button would not act now: the open one under it is the one', () => {
    const chat = [
      nudge('n1', INBOX, { nudgeType: 'inbox-offer' }),
      nudge('n2', UPDATE, { nudgeType: 'update' }),
    ]
    const acts = (m: ChatMessage) => m.id !== 'n2'
    expect(typedNudgeAction(chat, 'not now', acts)).toEqual({
      msgId: 'n1',
      actionId: 'notnow',
      others: 0,
    })
    expect(typedNudgeAction(chat, 'not now', () => false)).toBeNull()
  })

  it('a line that asks ("not now?") reads no button', () => {
    const chat = [nudge('n1', INBOX, { nudgeType: 'inbox-offer' })]
    expect(typedNudgeAction(chat, 'not now?')).toBeNull()
    expect(typedNudgeAction(chat, 'place it ? ')).toBeNull()
  })
})

const scenario = (id: string, name: string): StoredScenario => ({
  id,
  name,
  line: 'a shape',
  todayKey: '2026-06-10',
  places: [],
  dayLoad: {},
})
const picker = (id: string, picked?: string): ChatMessage => ({
  id,
  role: 'mew',
  body: 'three shapes',
  ts: 1,
  scenarios: [
    scenario('s1', 'protected mornings'),
    scenario('s2', 'spread even'),
    scenario('s3', 'front-loaded'),
  ].map((s) => (s.id === picked ? { ...s, picked: true } : s)),
})

describe("typedScenarioName (task 258): a shown scenario's name, typed", () => {
  it('names a scenario on the shown cards, case and one end mark aside', () => {
    expect(typedScenarioName([picker('p1')], 'front-loaded')).toEqual({
      msgId: 'p1',
      scenarioId: 's3',
    })
    expect(typedScenarioName([picker('p1')], 'Spread even!')).toEqual({
      msgId: 'p1',
      scenarioId: 's2',
    })
  })

  it('a name typed with a space for its hyphen names it too', () => {
    expect(typedScenarioName([picker('p1')], 'front loaded')).toEqual({
      msgId: 'p1',
      scenarioId: 's3',
    })
  })

  it('cards already picked from, or under a newer line of the owner, name nothing (guard)', () => {
    expect(typedScenarioName([picker('p1', 's1')], 'front-loaded')).toBeNull()
    expect(typedScenarioName([picker('p1'), user('u1')], 'front-loaded')).toBeNull()
    expect(typedScenarioName([picker('p1')], 'front')).toBeNull()
    expect(typedScenarioName([], 'front-loaded')).toBeNull()
  })

  it('a line that asks ("front-loaded?") names no card (review of task 258)', () => {
    expect(typedScenarioName([picker('p1')], 'front-loaded?')).toBeNull()
  })
})
