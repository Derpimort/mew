/* Task 263: a Google event keeps its iCalUID on the block's link, so a
   file's meeting and a Google meeting join by UID, and by title and span
   only where a block holds no UID (one pulled before this change). Before,
   a block from Google stored no UID, so a file's event of another UID at its
   title and span joined it: at once with Google first, and at the file's
   next import with the file first (#444's Limits). Pure: mergePull, no
   store, no network. The store's side, and that nothing of this is written
   to Google, is in state/__tests__/google-uid-263.test.ts. */

import { describe, expect, it } from 'vitest'
import { mergePull } from '../merge'
import type { RemoteEvent } from '../types'
import type { Block, ConnectedCalendar } from '../../../domain/types'
import { carriedBy, linkKeys, linksOf } from '../../../domain/calendarLinks'

const W = { startKey: '2026-06-08', endKey: '2026-06-29' }
const WORK: ConnectedCalendar = {
  id: 'ics:Work',
  name: 'ICS · Work',
  who: 'imported · snapshot',
  provider: 'ics',
  kind: 'import',
  defaultTag: 'work',
  readOnly: true,
}
const GOOGLE: ConnectedCalendar = {
  id: 'me@acme',
  name: 'Google · me@acme (primary)',
  who: 'live · two-way',
  provider: 'google',
  kind: 'live',
  defaultTag: 'work',
}

/** the meeting as a calendar lists it: an .ics file's event id is its UID */
const sync = (calId: string, over: Partial<RemoteEvent> = {}): RemoteEvent => ({
  eventId: calId.startsWith('ics:') ? 'sync-1@acme' : 'g-77',
  calId,
  title: 'Team sync',
  dayKey: '2026-06-11',
  startMin: 10 * 60,
  endMin: 10 * 60 + 30,
  iCalUID: 'sync-1@acme',
  ...over,
})
/** another meeting with the same title and time, on Google */
const elsewhere = { iCalUID: 'other@home' }

const alone = (events: RemoteEvent[], cals: ConnectedCalendar[], blocks: Block[] = []) =>
  mergePull(blocks, events, cals, W)

describe('task 263 — a Google block says its UID', () => {
  it("the pull keeps the Google event's iCalUID on the block's link", () => {
    const g = alone([sync(GOOGLE.id, elsewhere)], [GOOGLE])
    expect(linksOf(g.blocks[0].external)).toEqual([
      { calId: GOOGLE.id, eventId: 'g-77', iCalUID: 'other@home' },
    ])
  })

  it('Google first, a file of another UID at its title and time is a meeting of its own', () => {
    const g = alone([sync(GOOGLE.id, elsewhere)], [GOOGLE])
    const two = alone([sync(WORK.id)], [WORK], g.blocks)
    expect(two.blocks).toHaveLength(2)
    expect(two).toMatchObject({ added: 1, joined: 0 })
    /* and the file's next import keeps them two */
    const again = alone([sync(WORK.id)], [WORK], two.blocks)
    expect(again.blocks).toHaveLength(2)
    expect(again).toMatchObject({ added: 0, updated: 0, joined: 0 })
  })

  it("the file first, the file's next import keeps a Google meeting of another UID apart", () => {
    const w = alone([sync(WORK.id)], [WORK])
    const two = alone([sync(GOOGLE.id, elsewhere)], [GOOGLE], w.blocks)
    expect(two.blocks).toHaveLength(2)
    const again = alone([sync(WORK.id)], [WORK], two.blocks)
    expect(again.blocks).toHaveLength(2)
    expect(again).toMatchObject({ added: 0, updated: 0, joined: 0 })
  })

  it('Google first, a file of the same UID under another title joins it', () => {
    const g = alone([sync(GOOGLE.id, { title: 'Weekly team sync' })], [GOOGLE])
    const one = alone([sync(WORK.id)], [WORK], g.blocks)
    expect(one.blocks).toHaveLength(1)
    expect([...linkKeys(one.blocks[0].external)]).toEqual([
      `${GOOGLE.id}:g-77`,
      `${WORK.id}:sync-1@acme`,
    ])
    expect(carriedBy(one.blocks[0], [GOOGLE, WORK])).toBe('on me@acme and Work')
  })

  it('the file first, a Google pull of the same UID joins it, and the link keeps the UID', () => {
    const w = alone([sync(WORK.id)], [WORK])
    const one = alone([sync(GOOGLE.id)], [GOOGLE], w.blocks)
    expect(one.blocks).toHaveLength(1)
    expect(linksOf(one.blocks[0].external)).toEqual([
      { calId: WORK.id, eventId: 'sync-1@acme' },
      { calId: GOOGLE.id, eventId: 'g-77', iCalUID: 'sync-1@acme' },
    ])
  })
})

describe('task 263 — a Google block pulled before this change', () => {
  /** the block an earlier pull made: its link holds no UID */
  const old = (): Block => ({
    id: 'old-g',
    title: 'Team sync',
    tag: 'work',
    dayKey: '2026-06-11',
    startMin: 10 * 60,
    endMin: 10 * 60 + 30,
    protected: false,
    status: 'open',
    calendarRefs: [GOOGLE.id],
    estimateSource: 'user',
    external: { calId: GOOGLE.id, eventId: 'g-77' },
  })

  it('GUARD: with no UID on it, a file at its title and time joins it, as before', () => {
    const one = alone([sync(WORK.id)], [WORK], [old()])
    expect(one.blocks).toHaveLength(1)
    expect(one).toMatchObject({ added: 0, joined: 1 })
  })

  it('the next pull fills its UID in and moves nothing; then a file of another UID stays apart', () => {
    const pulled = alone([sync(GOOGLE.id, elsewhere)], [GOOGLE], [old()])
    expect(pulled.blocks).toHaveLength(1)
    expect(pulled.blocks[0]).toMatchObject({
      id: 'old-g',
      dayKey: '2026-06-11',
      startMin: 10 * 60,
      endMin: 10 * 60 + 30,
      external: { calId: GOOGLE.id, eventId: 'g-77', iCalUID: 'other@home' },
    })
    expect(pulled).toMatchObject({ added: 0, removed: 0, updated: 1 })
    /* the pull after that finds it as it is */
    const next = alone([sync(GOOGLE.id, elsewhere)], [GOOGLE], pulled.blocks)
    expect(next).toMatchObject({ added: 0, removed: 0, updated: 0 })
    expect(next.blocks).toEqual(pulled.blocks)
    /* a file of another UID at its title and time: two meetings */
    expect(alone([sync(WORK.id)], [WORK], pulled.blocks).blocks).toHaveLength(2)
  })
})

describe('saved joins whose UIDs disagree', () => {
  const UID = 'sync-1@acme'
  const old = (): Block => ({
    id: 'old-g',
    title: 'Team sync',
    tag: 'work',
    dayKey: '2026-06-11',
    startMin: 10 * 60,
    endMin: 10 * 60 + 30,
    protected: false,
    status: 'open',
    calendarRefs: [GOOGLE.id],
    estimateSource: 'user',
    external: { calId: GOOGLE.id, eventId: 'g-77' },
  })

  it("comes apart once, keeping the owner's fields on the followed block", () => {
    const joined: Block = {
      ...old(),
      title: 'Team sync — owner moved',
      dayKey: '2026-06-12',
      startMin: 12 * 60,
      endMin: 12 * 60 + 30,
      status: 'done',
      why: {
        by: 'owner',
        act: 'moved',
        on: '2026-06-10',
        day: '2026-06-12',
        start: 12 * 60,
        from: { day: '2026-06-11', start: 10 * 60 },
      },
      external: {
        calId: GOOGLE.id,
        eventId: 'g-77',
        iCalUID: UID,
        alsoOn: [{ calId: WORK.id, eventId: 'other@home', iCalUID: 'other@home' }],
      },
    }
    const split = alone([sync(GOOGLE.id, elsewhere)], [GOOGLE], [joined])
    expect(split.blocks).toHaveLength(2)
    const followed = split.blocks.find((b) => b.id === 'old-g')!
    expect(followed).toMatchObject({
      title: 'Team sync — owner moved',
      dayKey: '2026-06-12',
      startMin: 12 * 60,
      endMin: 12 * 60 + 30,
      status: 'done',
    })
    const other = split.blocks.find((b) => b.id !== 'old-g')!
    expect(other).toMatchObject({ title: 'Team sync — owner moved', status: 'open' })
    expect(other.external).toMatchObject({
      calId: WORK.id,
      eventId: 'other@home',
      iCalUID: 'other@home',
    })

    const again = alone([sync(GOOGLE.id, elsewhere)], [GOOGLE], split.blocks)
    expect(again.blocks).toEqual(split.blocks)
  })

  it('a true pair with one UID stays joined', () => {
    const joined: Block = {
      ...old(),
      external: {
        calId: GOOGLE.id,
        eventId: 'g-77',
        iCalUID: UID,
        alsoOn: [{ calId: WORK.id, eventId: UID, iCalUID: UID }],
      },
    }
    const one = alone([sync(WORK.id)], [WORK], [joined])
    expect(one.blocks).toHaveLength(1)
  })

  it('a saved join with a side that has no UID stays joined', () => {
    const joined: Block = {
      ...old(),
      external: {
        calId: GOOGLE.id,
        eventId: 'g-77',
        iCalUID: UID,
        alsoOn: [{ calId: GOOGLE.id, eventId: 'g-other' }],
      },
    }
    const one = alone([sync(GOOGLE.id)], [GOOGLE], [joined])
    expect(one.blocks).toHaveLength(1)
  })
})
