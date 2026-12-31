/* Task 99, through the REAL store: one meeting in two imported .ics files (or
   in a file and on a Google calendar) is one block that names both, as #288
   made it for two Google calendars. The import merges each file alone, so the
   second file meets a block that follows the first. Plain .ics texts; the
   Google account is faked with a listing, and nothing is pushed (all hidden). */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ConnectedCalendar } from '../../domain/types'
import type { RemoteEvent } from '../../adapters/calendar/types'
import { carriedBy } from '../../domain/calendarLinks'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())
const google = { events: [] as RemoteEvent[] }
vi.mock('../../adapters/calendar/google', () => ({
  googleAccount: () => ({
    authorize: async () => {},
    listCalendars: async () => [],
    listEvents: async (calId: string) => google.events.filter((e) => e.calId === calId),
    createEvent: async () => 'g-1',
    updateEvent: async () => {},
    deleteEvent: async () => {},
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
const tick = () => settle((ms) => vi.advanceTimersByTime(ms))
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

async function boot(calendars: ConnectedCalendar[] = []) {
  google.events = []
  await freshStore(useMew, {
    at: WED,
    blocks: [call],
    pristine,
    settings: {
      sustenance: 'off',
      ...(calendars.length
        ? {
            googleClientId: 'cid-123',
            calendars,
            matrix: Object.fromEntries(calendars.map((c) => [c.id, HIDDEN])),
          }
        : {}),
    },
  })
  /* hydrate may start a sync of its own: let it finish before the test's */
  for (let i = 0; i < 20 && st().syncing; i++) await Promise.resolve()
  useMew.setState({ syncing: false })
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
    await tick()
    const offer = lastChips()
    const back = offer.choices!.find((c) => c.label === 'put it back')!
    await st().pickChoice(offer.id, back.id)
    await tick()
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

  beforeEach(async () => {
    await boot([GOOGLE])
  })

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
