/* Task 99, through the REAL store: one meeting in two imported .ics files (or
   in a file and on a Google calendar) is one block that names both, as #288
   made it for two Google calendars. The import merges each file alone, so the
   second file meets a block that follows the first. Plain .ics texts; the
   Google account is faked with a listing and records every write it is asked
   for. The calendar is hidden from MEW's own blocks, except in the one row
   that routes it and reads what was written. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ConnectedCalendar } from '../../domain/types'
import type { RemoteEvent } from '../../adapters/calendar/types'
import { carriedBy } from '../../domain/calendarLinks'
import { NEW_CALENDAR_DEFAULTS } from '../../domain/project'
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

const vevent = (uid: string | null, title: string, from: string, to: string) => [
  'BEGIN:VEVENT',
  ...(uid ? [`UID:${uid}`] : []),
  `DTSTART:20260611T${from}00`,
  `DTEND:20260611T${to}00`,
  `SUMMARY:${title}`,
  'END:VEVENT',
]
const ics = (name: string, ...events: string[][]) =>
  ['BEGIN:VCALENDAR', `X-WR-CALNAME:${name}`, ...events.flat(), 'END:VCALENDAR'].join('\r\n')
/** the meeting, in the file of that name: half an hour from the hour `at` */
const file = (name: string, uid: string | null = UID, title = 'Team sync', at = '10') =>
  ics(name, vevent(uid, title, `${at}00`, `${at}30`))

const st = () => useMew.getState()
const imp = (name: string, text: string) => st().importIcs(`${name}.ics`, text)
const syncs = () => st().blocks.filter((b) => /team sync/i.test(b.title))
const line = () => st().chat.at(-1)?.body ?? ''
const lastChips = () =>
  st()
    .chat.filter((m) => m.choices?.length)
    .at(-1)!

/* one stored block keeps hydrate on the loaded path (an empty database seeds
   the sample week); it is also where the take-over drops the meeting */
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

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(WED)
  await boot()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 99 — one meeting in two .ics files is one block', () => {
  it('two files with one UID land one block whose refs name both, in either import order', async () => {
    for (const [first, second] of [
      ['Work', 'Family'],
      ['Family', 'Work'],
    ]) {
      await boot()
      await imp(first, file(first))
      await imp(second, file(second))
      expect(syncs()).toHaveLength(1)
      expect(syncs()[0]).toMatchObject({
        calendarRefs: [`ics:${first}`, `ics:${second}`],
        external: {
          calId: `ics:${first}`,
          eventId: UID,
          alsoOn: [{ calId: `ics:${second}`, eventId: UID }],
        },
      })
      /* the card's line, as for two Google calendars */
      expect(carriedBy(syncs()[0], st().settings.calendars)).toBe(`on ${first} and ${second}`)
      /* the second import says where its event went */
      expect(line()).toMatch(
        new RegExp(
          `^Imported ${second} — its 1 event in this window joined a meeting already in the week\\.`
        )
      )
    }
  })

  it('the same UID under another title is the same meeting', async () => {
    await imp('Work', file('Work'))
    await imp('Family', file('Family', UID, 'Weekly team sync'))
    expect(syncs()).toHaveLength(1)
    expect(syncs()[0]).toMatchObject({
      title: 'Team sync',
      calendarRefs: ['ics:Work', 'ics:Family'],
    })
  })

  it('without a UID, the same title, start and end is one block', async () => {
    await imp('Work', file('Work', null))
    await imp('Family', file('Family', null))
    expect(syncs()).toHaveLength(1)
    expect(syncs()[0].calendarRefs).toEqual(['ics:Work', 'ics:Family'])
  })

  /* guards, green before the change too */
  it('the same title at another time is two blocks, with one UID or none', async () => {
    await imp('Work', file('Work'))
    await imp('Family', file('Family', UID, 'Team sync', '15'))
    expect(syncs().map((b) => [b.startMin, b.calendarRefs])).toEqual([
      [600, ['ics:Work']],
      [900, ['ics:Family']],
    ])
    await boot()
    await imp('Work', file('Work', null))
    await imp('Family', file('Family', null, 'Team sync', '15'))
    expect(syncs()).toHaveLength(2)
  })

  it('two UIDs at one time are two meetings', async () => {
    await imp('Work', file('Work'))
    await imp('Family', file('Family', 'other@home'))
    expect(syncs()).toHaveLength(2)
  })

  it('re-importing either file changes nothing', async () => {
    await imp('Work', file('Work'))
    await imp('Family', file('Family'))
    const week = st().blocks
    for (const name of ['Work', 'Family']) {
      await imp(name, file(name))
      expect(st().blocks).toEqual(week)
      expect(line()).toMatch(
        new RegExp(
          `^Imported ${name} — its 1 event in this window is already in the week, up to date\\.`
        )
      )
    }
  })

  it("removing one file's calendar leaves the block naming the other", async () => {
    for (const [gone, other] of [
      ['Work', 'Family'],
      ['Family', 'Work'],
    ]) {
      await boot()
      await imp('Work', file('Work'))
      await imp('Family', file('Family'))
      const [meeting] = syncs()
      await st().disconnectCalendar(`ics:${gone}`)
      expect(syncs()).toEqual([
        expect.objectContaining({
          id: meeting.id,
          calendarRefs: [`ics:${other}`],
          external: { calId: `ics:${other}`, eventId: UID },
        }),
      ])
    }
  })

  it('a take-over, then "put it back", returns it whole: both links, both tombstones lifted', async () => {
    await imp('Work', file('Work'))
    await imp('Family', file('Family'))
    expect(syncs()).toHaveLength(1)
    const before = { ...syncs()[0] }
    expect(st().dragMove(before.id, THU, 14 * 60)).toBe('moved')
    expect(syncs()[0].external).toBeUndefined() // MEW's own copy while it sits there
    expect(st().settings.dismissedEvents).toEqual(
      expect.arrayContaining([`ics:Work:${UID}`, `ics:Family:${UID}`])
    )
    /* the way back posts in a microtask when the drag's one message is not in */
    await Promise.resolve()
    const offer = lastChips()
    const back = offer.choices!.find((c) => c.label === 'put it back')!
    await st().pickChoice(offer.id, back.id)
    expect(syncs()).toEqual([before])
    expect(st().settings.dismissedEvents ?? []).not.toContain(`ics:Work:${UID}`)
    expect(st().settings.dismissedEvents ?? []).not.toContain(`ics:Family:${UID}`)
    /* each file's next import finds it as it was */
    await imp('Work', file('Work'))
    await imp('Family', file('Family'))
    expect(syncs()).toEqual([before])
  })
})

describe('task 99 — an .ics file and a Google calendar with the same meeting', () => {
  const pulled: RemoteEvent = {
    eventId: 'g-77',
    calId: GCAL,
    title: 'Team sync',
    dayKey: THU,
    startMin: 10 * 60,
    endMin: 10 * 60 + 30,
    iCalUID: UID,
  }

  beforeEach(() => connectGoogle())

  it('the file first, then the pull: one block, and the next pull keeps it', async () => {
    await imp('Work', file('Work'))
    google.events = [pulled]
    await st().syncNow()
    expect(syncs()).toHaveLength(1)
    expect(syncs()[0]).toMatchObject({
      calendarRefs: ['ics:Work', GCAL],
      external: { calId: 'ics:Work', eventId: UID, alsoOn: [{ calId: GCAL, eventId: 'g-77' }] },
    })
    const week = st().blocks
    await st().syncNow()
    await imp('Work', file('Work'))
    expect(st().blocks).toEqual(week)
  })

  it('the pull first, then the file: one block, and the next import keeps it', async () => {
    google.events = [pulled]
    await st().syncNow()
    expect(syncs()).toHaveLength(1)
    await imp('Work', file('Work'))
    expect(syncs()).toHaveLength(1)
    expect(syncs()[0]).toMatchObject({
      calendarRefs: [GCAL, 'ics:Work'],
      external: { calId: GCAL, eventId: 'g-77', alsoOn: [{ calId: 'ics:Work', eventId: UID }] },
    })
    expect(line()).toMatch(
      /^Imported Work — its 1 event in this window joined a meeting already in the week\./
    )
    const week = st().blocks
    await imp('Work', file('Work'))
    await st().syncNow()
    expect(st().blocks).toEqual(week)
  })
})

describe('task 99, round 2 — a moved meeting, and what the import says', () => {
  const at11 = (name: string) => file(name, UID, 'Team sync', '11')

  it('a meeting moved on both files is one block again once both say so, in either order', async () => {
    for (const [first, second] of [
      ['Work', 'Family'],
      ['Family', 'Work'],
    ]) {
      await boot()
      await imp('Work', file('Work'))
      await imp('Family', file('Family'))
      await imp(first, at11(first))
      expect(syncs()).toHaveLength(2) // half way: each copy at its own time
      await imp(second, at11(second))
      expect(syncs()).toHaveLength(1)
      expect(syncs()[0]).toMatchObject({ startMin: 11 * 60, endMin: 11 * 60 + 30 })
      expect([...syncs()[0].calendarRefs].sort()).toEqual(['ics:Family', 'ics:Work'])
      expect(carriedBy(syncs()[0], st().settings.calendars)).toBe('on Work and Family')
      expect(line()).toMatch(
        new RegExp(
          `^Imported ${second} — its 1 event in this window joined a meeting already in the week\\.`
        )
      )
    }
  })

  it('the file the block follows moved: one updated, and the other copy stays at its time', async () => {
    await imp('Work', file('Work'))
    await imp('Family', file('Family'))
    await imp('Work', at11('Work'))
    expect(line()).toMatch(
      /^Imported Work — 0 events in this window landed in the week, 1 updated; its copy on Family stays at 10:00\./
    )
  })

  it('the other file moved: its event landed once, and the other copy stays at its time', async () => {
    await imp('Work', file('Work'))
    await imp('Family', file('Family'))
    await imp('Family', at11('Family'))
    expect(line()).toMatch(
      /^Imported Family — 1 event in this window landed in the week; its copy on Work stays at 10:00\./
    )
  })

  it('a copy moved to another day: the receipt names the day the other copy stays on', async () => {
    const friday = (name: string) => file(name).replace(/20260611T/g, '20260612T')
    for (const moved of ['Work', 'Family']) {
      await boot()
      await imp('Work', file('Work'))
      await imp('Family', file('Family'))
      await imp(moved, friday(moved))
      expect(
        syncs()
          .map((b) => b.dayKey)
          .sort()
      ).toEqual([THU, '2026-06-12'])
      const other = moved === 'Work' ? 'Family' : 'Work'
      expect(line()).toMatch(
        new RegExp(`; its copy on ${other} stays at 10:00 on Thursday, Jun 11\\.`)
      )
    }
  })

  /* the scene the bug was found in: a week that holds the pair an import
     made before this fix, one block per file for the same meeting */
  it('a pair saved before this fix is one block after the next import of either file', async () => {
    const cal = (name: string): ConnectedCalendar => ({
      id: `ics:${name}`,
      name: `ICS · ${name}`,
      who: 'imported · snapshot',
      provider: 'ics',
      kind: 'import',
      defaultTag: 'work',
      readOnly: true,
    })
    const copyOn = (name: string): Block => ({
      ...call,
      id: `old-${name}`,
      title: 'Team sync',
      startMin: 10 * 60,
      endMin: 10 * 60 + 30,
      calendarRefs: [`ics:${name}`],
      external: { calId: `ics:${name}`, eventId: UID },
    })
    for (const name of ['Work', 'Family']) {
      const { calendars, matrix } = pristine.settings
      await freshStore(useMew, {
        at: WED,
        blocks: [call, copyOn('Work'), copyOn('Family')],
        pristine,
        settings: {
          sustenance: 'off',
          calendars: [...calendars, cal('Work'), cal('Family')],
          matrix: {
            ...matrix,
            'ics:Work': { ...NEW_CALENDAR_DEFAULTS },
            'ics:Family': { ...NEW_CALENDAR_DEFAULTS },
          },
        },
      })
      /* the premise: the saved pair is two blocks on screen */
      expect(syncs()).toHaveLength(2)
      await imp(name, file(name))
      expect(syncs()).toHaveLength(1)
      expect([...syncs()[0].calendarRefs].sort()).toEqual(['ics:Family', 'ics:Work'])
      expect(carriedBy(syncs()[0], st().settings.calendars)).toBe('on Work and Family')
      expect(line()).toMatch(
        new RegExp(
          `^Imported ${name} — its 1 event in this window joined a meeting already in the week\\.`
        )
      )
      /* and the save holds the one block */
      const saved = [...fakeDb.blocks.values()] as Block[]
      expect(saved.filter((b) => /team sync/i.test(b.title)).map((b) => b.id)).toEqual([
        syncs()[0].id,
      ])
    }
  })

  it('a meeting moved on the file and on Google is one block again, in either order', async () => {
    const pulled = (startMin: number): RemoteEvent => ({
      eventId: 'g-77',
      calId: GCAL,
      title: 'Team sync',
      dayKey: THU,
      startMin,
      endMin: startMin + 30,
      iCalUID: UID,
    })
    for (const fileFirst of [true, false]) {
      await boot()
      connectGoogle()
      await imp('Work', file('Work'))
      google.events = [pulled(10 * 60)]
      await st().syncNow()
      expect(syncs()).toHaveLength(1)
      if (fileFirst) await imp('Work', at11('Work'))
      google.events = [pulled(11 * 60)]
      await st().syncNow()
      if (!fileFirst) await imp('Work', at11('Work'))
      expect(syncs()).toHaveLength(1)
      expect(syncs()[0]).toMatchObject({ startMin: 11 * 60 })
      expect([...syncs()[0].calendarRefs].sort()).toEqual([GCAL, 'ics:Work'].sort())
    }
  })

  /* a join, a split, a take-over and its way back, and a removal */
  it('with Google routed, nothing about the meeting is written to it', async () => {
    connectGoogle(true)
    const pulled: RemoteEvent = {
      eventId: 'g-77',
      calId: GCAL,
      title: 'Team sync',
      dayKey: THU,
      startMin: 10 * 60,
      endMin: 10 * 60 + 30,
      iCalUID: UID,
    }
    /* a write about the meeting names it, or the Google copy's id */
    const ofMeeting = () => google.writes.filter((w) => /team sync|g-77/i.test(w))
    /* a join: the file, then the pull */
    await imp('Work', file('Work'))
    google.events = [pulled]
    await st().syncNow()
    expect(syncs()).toHaveLength(1)
    /* a split: the file's copy moved */
    await imp('Work', at11('Work'))
    await st().syncNow()
    expect(syncs()).toHaveLength(2)
    /* a take-over and its way back */
    const work = syncs().find((b) => b.startMin === 11 * 60)!
    expect(st().dragMove(work.id, THU, 14 * 60)).toBe('moved')
    await Promise.resolve()
    const offer = lastChips()
    await st().pickChoice(offer.id, offer.choices!.find((c) => c.label === 'put it back')!.id)
    await st().syncNow()
    /* a removal: the file's calendar goes */
    await st().disconnectCalendar('ics:Work')
    await st().syncNow()
    expect(syncs().length).toBeGreaterThan(0)
    expect(ofMeeting()).toEqual([])
    /* the routing is live: MEW's own client call went to the calendar */
    expect(google.writes.some((w) => w.startsWith(`create ${GCAL}`))).toBe(true)
  })
})
