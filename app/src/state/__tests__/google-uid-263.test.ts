/* Task 263, through the REAL store: a Google event keeps its iCalUID on the
   block's link, so an imported .ics file's meeting and a Google meeting join
   by UID, and by title and span only where the Google block holds no UID (a
   block pulled before this change, until its next pull). Plain .ics texts;
   the Google account is faked with a listing and records every write it is
   asked for. The calendar is hidden from MEW's own blocks, except in the one
   row that routes it and reads what was written. The rule itself, merge by
   merge, is in adapters/calendar/__tests__/google-uid-263.test.ts. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ConnectedCalendar } from '../../domain/types'
import type { RemoteEvent } from '../../adapters/calendar/types'
import { carriedBy } from '../../domain/calendarLinks'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())
/* the Google account, faked: its listing, and every write it is asked for */
const google = { events: [] as RemoteEvent[], writes: [] as string[] }
vi.mock('../../adapters/calendar/google', () => ({
  googleAccount: () => ({
    authorize: async () => {},
    listCalendars: async () => [],
    listEvents: async (calId: string) => google.events.filter((e) => e.calId === calId),
    createEvent: async (calId: string, body: unknown) => {
      google.writes.push(`create ${calId} ${JSON.stringify(body)}`)
      return 'g-1'
    },
    updateEvent: async (calId: string, eventId: string, body: unknown) => {
      google.writes.push(`update ${calId} ${eventId} ${JSON.stringify(body)}`)
    },
    deleteEvent: async (calId: string, eventId: string) => {
      google.writes.push(`delete ${calId} ${eventId}`)
    },
  }),
}))

import { useMew } from '../store'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)
const THU = '2026-06-11'
const UID = 'sync-1@acme'
/** another meeting's UID: the same title and time, on Google */
const OTHER = 'other@home'

/** the meeting in the file of that name: Thursday 10:00–10:30 */
const file = (name: string, uid = UID) =>
  [
    'BEGIN:VCALENDAR',
    `X-WR-CALNAME:${name}`,
    'BEGIN:VEVENT',
    `UID:${uid}`,
    'DTSTART:20260611T100000',
    'DTEND:20260611T103000',
    'SUMMARY:Team sync',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')

const st = () => useMew.getState()
const imp = (name: string, text: string) => st().importIcs(`${name}.ics`, text)
const syncs = () => st().blocks.filter((b) => /team sync/i.test(b.title))
const line = () => st().chat.at(-1)?.body ?? ''
const JOINED = /^Imported Work — its 1 event in this window joined a meeting already in the week\./

/* one stored block keeps hydrate on the loaded path (an empty database seeds
   the sample week) */
const call: Block = {
  id: 'call',
  title: 'Client call',
  tag: 'work',
  dayKey: THU,
  startMin: 14 * 60,
  endMin: 15 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}
const GCAL = 'me@acme'
const GOOGLE: ConnectedCalendar = {
  id: GCAL,
  name: 'Google · me@acme (primary)',
  who: 'live · two-way',
  provider: 'google',
  kind: 'live',
  defaultTag: 'work',
}
const HIDDEN = { work: 'hidden', private: 'hidden', health: 'hidden' } as const
const ROUTED = { work: 'busy', private: 'busy', health: 'busy' } as const

/** the meeting as Google lists it */
const pulled = (over: Partial<RemoteEvent> = {}): RemoteEvent => ({
  eventId: 'g-77',
  calId: GCAL,
  title: 'Team sync',
  dayKey: THU,
  startMin: 10 * 60,
  endMin: 10 * 60 + 30,
  iCalUID: UID,
  ...over,
})

/** the block a pull stored before this change: its link holds no UID */
const old: Block = {
  id: 'old-g',
  title: 'Team sync',
  tag: 'work',
  dayKey: THU,
  startMin: 10 * 60,
  endMin: 10 * 60 + 30,
  protected: false,
  status: 'open',
  calendarRefs: [GCAL],
  estimateSource: 'user',
  external: { calId: GCAL, eventId: 'g-77' },
}

async function boot() {
  google.events = []
  google.writes = []
  await freshStore(useMew, { at: WED, blocks: [call], pristine, settings: { sustenance: 'off' } })
}
/** a live Google calendar, connected once the store is up: no sync runs
    before the test's. Hidden unless `routed`: then MEW's own blocks go to it */
function connectGoogle(routed = false) {
  const settings = st().settings
  useMew.setState({
    settings: {
      ...settings,
      googleClientId: 'cid-123',
      calendars: [...settings.calendars, GOOGLE],
      matrix: { ...settings.matrix, [GCAL]: routed ? ROUTED : HIDDEN },
    },
  })
}

/** an open work block under `old`'s span: a meeting that lands there lands on it */
const deep: Block = {
  id: 'deep',
  title: 'Deep work',
  tag: 'work',
  dayKey: THU,
  startMin: 10 * 60,
  endMin: 11 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}

/** a store whose saved week holds `old` (and `more`), its calendar
    connected; the client id comes last, so no sync runs before the test's */
async function bootWithOld(routed = false, more: Block[] = [], base: Block = old) {
  const { calendars, matrix } = pristine.settings
  google.events = []
  google.writes = []
  await freshStore(useMew, {
    at: WED,
    blocks: [call, base, ...more],
    pristine,
    settings: {
      sustenance: 'off',
      calendars: [...calendars, GOOGLE],
      matrix: { ...matrix, [GCAL]: routed ? ROUTED : HIDDEN },
    },
  })
  useMew.setState({ settings: { ...st().settings, googleClientId: 'cid-123' } })
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(WED)
  await boot()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 263 — a Google meeting and a file meet by UID', () => {
  beforeEach(() => connectGoogle())

  it('the pull first, a file of another UID at its title and time is a meeting of its own', async () => {
    google.events = [pulled({ iCalUID: OTHER })]
    await st().syncNow()
    await imp('Work', file('Work'))
    expect(syncs()).toHaveLength(2)
    /* the file's next import and the next pull keep them two */
    const week = st().blocks
    await imp('Work', file('Work'))
    await st().syncNow()
    expect(syncs()).toHaveLength(2)
    expect(st().blocks).toEqual(week)
  })

  it('the file first, its next import keeps a Google meeting of another UID apart', async () => {
    await imp('Work', file('Work'))
    google.events = [pulled({ iCalUID: OTHER })]
    await st().syncNow()
    expect(syncs()).toHaveLength(2)
    const week = st().blocks
    await imp('Work', file('Work'))
    await st().syncNow()
    expect(syncs()).toHaveLength(2)
    expect(st().blocks).toEqual(week)
  })

  it('the pull first, a file of the same UID under another title joins it, naming both', async () => {
    google.events = [pulled({ title: 'Weekly team sync' })]
    await st().syncNow()
    await imp('Work', file('Work'))
    expect(syncs()).toHaveLength(1)
    expect(line()).toMatch(JOINED)
    expect(syncs()[0].external).toEqual({
      calId: GCAL,
      eventId: 'g-77',
      iCalUID: UID,
      alsoOn: [{ calId: 'ics:Work', eventId: UID }],
    })
    expect(carriedBy(syncs()[0], st().settings.calendars)).toBe('on me@acme and Work')
  })

  it("the file first, the pull of the same UID joins it, and the block's Google link keeps the UID", async () => {
    await imp('Work', file('Work'))
    google.events = [pulled()]
    await st().syncNow()
    expect(syncs()).toHaveLength(1)
    expect(syncs()[0].external?.alsoOn).toEqual([{ calId: GCAL, eventId: 'g-77', iCalUID: UID }])
    /* the next pull and the next import find it as it is */
    const week = st().blocks
    await st().syncNow()
    await imp('Work', file('Work'))
    expect(st().blocks).toEqual(week)
  })
})

describe('task 263 — a Google block stored before this change', () => {
  beforeEach(async () => {
    await bootWithOld()
    /* the premise: the saved block is on screen, its link as it was saved */
    expect(syncs().map((b) => [b.id, b.external])).toEqual([
      ['old-g', { calId: GCAL, eventId: 'g-77' }],
    ])
  })

  it('GUARD: with no UID on it, a file at its title and time joins it, as before', async () => {
    await imp('Work', file('Work'))
    expect(syncs()).toHaveLength(1)
    expect(syncs()[0].id).toBe('old-g')
    expect(line()).toMatch(JOINED)
  })

  it('the next pull fills its UID in and moves nothing; then a file of another UID stays apart', async () => {
    const chat = st().chat
    google.events = [pulled({ iCalUID: OTHER })]
    await st().syncNow()
    /* the fill-in says nothing: no chat line */
    expect(st().chat).toEqual(chat)
    expect(syncs()).toHaveLength(1)
    expect(syncs()[0]).toMatchObject({
      id: 'old-g',
      dayKey: THU,
      startMin: 10 * 60,
      endMin: 10 * 60 + 30,
      external: { calId: GCAL, eventId: 'g-77', iCalUID: OTHER },
    })
    /* the stored copy has it too */
    expect((fakeDb.blocks.get('old-g') as Block | undefined)?.external).toEqual({
      calId: GCAL,
      eventId: 'g-77',
      iCalUID: OTHER,
    })
    await imp('Work', file('Work'))
    expect(syncs()).toHaveLength(2)
  })

  it('the fill-in over an open work block posts no chat line and offers no rescue; a renamed meeting does (CONTROL)', async () => {
    /* an open work block under the meeting: a pull that changes the meeting lands on it */
    await bootWithOld(false, [deep])
    const rescues = () => Object.keys(st().engine.lastFired).filter((k) => k.startsWith('rescue:'))
    const chat = st().chat
    expect(rescues()).toEqual([])

    google.events = [pulled({ iCalUID: OTHER })]
    await st().syncNow()
    /* the fill-in ran: the link holds the UID, and the block stayed where it was */
    expect.soft(syncs()).toMatchObject([
      {
        id: 'old-g',
        startMin: 10 * 60,
        endMin: 10 * 60 + 30,
        external: { calId: GCAL, eventId: 'g-77', iCalUID: OTHER },
      },
    ])
    expect(st().chat).toEqual(chat)
    expect(rescues()).toEqual([])

    /* CONTROL: the next pull renames the meeting, a change a landing is made of,
       and the rescue is offered: the check is live on this block */
    google.events = [pulled({ iCalUID: OTHER, title: 'Team sync (room 2)' })]
    await st().syncNow()
    const posted = st().chat.slice(chat.length)
    expect(posted.map((m) => m.body)).toEqual([
      expect.stringMatching(/^heads up — Team sync \(room 2\) at 10:00 .*landed on Deep work\./),
    ])
    expect(posted[0].choices?.length).toBeGreaterThan(0)
    expect(rescues()).toHaveLength(1)
  })
})

describe('task 263 — with Google routed', () => {
  /* each case's counts are read softly, so the writes are read in every case */
  it('nothing about the meeting is written to Google: apart, joined, or its UID filled in', async () => {
    /* a write about the meeting names it, or the Google copy's id */
    const ofMeeting = () => google.writes.filter((w) => /team sync|g-77/i.test(w))
    /* the routing is live: MEW's own client call goes to the calendar */
    const routedCall = () => google.writes.some((w) => w.startsWith(`create ${GCAL}`))

    /* apart: the pull first, a file of another UID, its next import, the next pull */
    connectGoogle(true)
    google.events = [pulled({ iCalUID: OTHER })]
    await st().syncNow()
    await imp('Work', file('Work'))
    await imp('Work', file('Work'))
    await st().syncNow()
    expect.soft(syncs()).toHaveLength(2)
    expect(ofMeeting()).toEqual([])
    expect(routedCall()).toBe(true)

    /* joined: the pull first, a file of the same UID under another title */
    await boot()
    connectGoogle(true)
    google.events = [pulled({ title: 'Weekly team sync' })]
    await st().syncNow()
    await imp('Work', file('Work'))
    await st().syncNow()
    expect.soft(syncs()).toHaveLength(1)
    expect(ofMeeting()).toEqual([])
    expect(routedCall()).toBe(true)

    /* filled in: a block stored before this change, its next pull, a file */
    await bootWithOld(true)
    google.events = [pulled({ iCalUID: OTHER })]
    await st().syncNow()
    await imp('Work', file('Work'))
    await st().syncNow()
    expect.soft(syncs()).toHaveLength(2)
    expect(ofMeeting()).toEqual([])
    expect(routedCall()).toBe(true)
  })
})

describe('saved joins with different UIDs', () => {
  const joined = (): Block => ({
    ...old,
    tag: 'private',
    protected: true,
    status: 'done',
    estimateSource: 'history',
    calendarRefs: [GCAL, 'ics:Work'],
    external: {
      calId: GCAL,
      eventId: 'g-77',
      iCalUID: UID,
      alsoOn: [{ calId: 'ics:Work', eventId: OTHER }],
    },
  })

  it('syncNow splits a Google-first join once, keeps valid owner fields, and writes nothing', async () => {
    await bootWithOld(false, [], joined())
    google.events = [pulled()]
    await st().syncNow()
    expect(syncs()).toHaveLength(2)
    const followed = syncs().find((b) => b.id === 'old-g')!
    expect(followed).toMatchObject({
      title: 'Team sync',
      dayKey: THU,
      startMin: 10 * 60,
      endMin: 10 * 60 + 30,
      tag: 'private',
      protected: true,
      status: 'done',
      estimateSource: 'history',
    })
    const other = syncs().find((b) => b.id !== 'old-g')!
    expect(other).toMatchObject({
      title: 'Team sync',
      tag: 'private',
      protected: true,
      status: 'open',
      estimateSource: 'history',
      external: { calId: 'ics:Work', eventId: OTHER },
    })
    expect(google.writes).toEqual([])

    const week = st().blocks
    await st().syncNow()
    expect(st().blocks).toEqual(week)
  })

  it('the file import receipt does not call a UID split a moved copy', async () => {
    await bootWithOld(false, [], joined())
    await imp('Work', file('Work', OTHER))
    expect(syncs()).toHaveLength(2)
    expect(line()).toBe(
      "Imported Work — 0 events in this window landed in the week, 1 updated. They're calendar facts: I plan around them, never over them."
    )
  })
})
