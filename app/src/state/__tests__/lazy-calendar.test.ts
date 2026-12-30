/* PERF 1, the calendar chunk's cold path (lazy-load-rule.md §5). The calendar's
   network side (adapters/calendar/live.ts: the Google account, the two-way
   sync run, the .ics reader) loads on first use; since PERF 7 the calendar and
   settings actions' bodies ride the same chunk (state/calendarChunk.ts, its
   entry, which these tests count). Each test starts with a fresh
   module registry, so the chunk is cold while the store has hydrated (the
   reply reader, which hydrate awaits, is warm). Every case awaits the action
   it drives; none waits by time. Fixtures are neutral. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  notifyMock,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import type { RemoteCalendar, RemoteEvent } from '../../adapters/calendar/types'
import type { Block } from '../../domain/types'
import { NOT_LOADED } from '../firstUse'
import { writesSettled } from '../pendingWrites'

/* the positive-voice ratchet's negation pattern (positive-voice.test.ts) */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i

/* the remote calendar: what it lists, and no network */
const remote = { events: [] as RemoteEvent[], calendars: [] as RemoteCalendar[] }
vi.mock('../../adapters/calendar/google', () => ({
  googleAccount: () => ({
    authorize: async () => {},
    listCalendars: async () => remote.calendars,
    listEvents: async () => remote.events,
    createEvent: async () => 'g-1',
    updateEvent: async () => {},
    deleteEvent: async () => {},
  }),
}))

/* the chunk, counted, with a switch that makes its next load fail the way a
   browser fails to fetch a chunk while offline. Registered per test (doMock,
   after resetModules), so each test's first import runs it afresh. */
const chunk = { loads: 0, failNext: false }
const countedChunk = async (importOriginal: () => Promise<unknown>) => {
  chunk.loads++
  if (chunk.failNext) {
    chunk.failNext = false
    throw new TypeError('Failed to fetch dynamically imported module')
  }
  return importOriginal()
}

type Store = typeof import('../store')
let useMew: Store['useMew']
const st = () => useMew.getState()

const AT = new Date(2026, 5, 9, 9, 40) // Tuesday, June 9
const TODAY = '2026-06-09'
const CAL = 'team@example.com'

const anchor: Block = {
  id: 'anchor',
  title: 'Deep work',
  tag: 'work',
  dayKey: TODAY,
  startMin: 540,
  endMin: 600,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}

const ics = (uid: string, title: string, from: string, to: string) =>
  [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTART:20260609T${from}00`,
    `DTEND:20260609T${to}00`,
    `SUMMARY:${title}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')

/** A returning profile (one stored block) with a live calendar connected
    after hydrate, so no boot-time sync has asked for the chunk. */
async function returning() {
  fakeDb.reset()
  fakeDb.blocks.set(anchor.id, anchor)
  await st().hydrate()
  st().updateSettings({
    googleClientId: 'client-id',
    calendars: [
      {
        id: CAL,
        name: 'Google · Team',
        who: 'me',
        provider: 'google',
        kind: 'live',
        defaultTag: 'work',
      },
    ],
    matrix: { [CAL]: { work: 'details', private: 'hidden', health: 'hidden' } },
  })
}

const titled = (title: string) => st().blocks.find((b) => b.title === title)

beforeEach(async () => {
  vi.setSystemTime(AT)
  vi.resetModules()
  vi.doMock('../calendarChunk', countedChunk)
  remote.events = []
  remote.calendars = []
  chunk.loads = 0
  chunk.failNext = false
  ;({ useMew } = await import('../store'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PERF 1 — the calendar chunk, cold', () => {
  it('the first calendar sync waits for its chunk and then pulls', async () => {
    await returning()
    remote.events = [
      {
        eventId: 'e1',
        calId: CAL,
        title: 'Design sync',
        dayKey: TODAY,
        startMin: 780,
        endMin: 825,
      },
    ]
    expect(chunk.loads).toBe(0)

    const sync = st().syncNow()
    /* the chunk is on its way: syncing, nothing pulled yet */
    expect(st().syncing).toBe(true)
    expect(titled('Design sync')).toBeUndefined()

    await sync
    expect(chunk.loads).toBe(1)
    expect(st().syncError).toBeNull()
    expect(st().syncing).toBe(false)
    expect(titled('Design sync')).toMatchObject({
      dayKey: TODAY,
      startMin: 780,
      endMin: 825,
      external: { calId: CAL, eventId: 'e1' },
    })
    expect(st().chat.some((m) => /1 event arrived from your calendar/.test(m.body))).toBe(true)
  })

  it('asks that arrive while the chunk loads are answered after it, on one load', async () => {
    await returning()
    remote.events = [
      {
        eventId: 'e1',
        calId: CAL,
        title: 'Design sync',
        dayKey: TODAY,
        startMin: 780,
        endMin: 825,
      },
    ]
    const asks = [
      st().importIcs('team.ics', ics('planning@example', 'Planning review', '1400', '1500')),
      st().syncNow(),
      st().importIcs('studio.ics', ics('critique@example', 'Studio critique', '1600', '1630')),
    ]
    expect(titled('Planning review')).toBeUndefined()

    await Promise.all(asks)
    expect(chunk.loads).toBe(1)
    expect(titled('Planning review')).toMatchObject({ startMin: 14 * 60, endMin: 15 * 60 })
    expect(titled('Studio critique')).toMatchObject({ startMin: 16 * 60, endMin: 16 * 60 + 30 })
    expect(titled('Design sync')).toMatchObject({ startMin: 780, endMin: 825 })
  })

  it('a failed load says a reload brings it, with the chip; the loader still retries on the next ask', async () => {
    await returning()
    const offline = () => st().chat.filter((m) => m.body === NOT_LOADED.calendarFile)
    const file = ics('planning@example', 'Planning review', '1400', '1500')

    chunk.failNext = true
    await st().importIcs('team.ics', file)
    expect(offline()).toHaveLength(1)
    expect(titled('Planning review')).toBeUndefined()
    /* the line names the part and that a reload brings it, in positive words,
       and offers the one tap */
    const [offer] = offline()
    expect(offer.body).toMatch(/one reload away: reloading MEW brings it/)
    expect(offer.body).not.toMatch(NEGATION)
    expect(offer).toMatchObject({ role: 'nudge', nudgeType: 'reload' })
    expect(offer.actions).toEqual([{ id: 'reload', label: 'reload MEW', kind: 'primary' }])

    /* still offline: the same line is not repeated */
    chunk.failNext = true
    await st().importIcs('team.ics', file)
    expect(offline()).toHaveLength(1)

    /* a background sync while offline backs off with the reload line */
    chunk.failNext = true
    await st().syncNow()
    expect(st().syncError).toBe(NOT_LOADED.calendarSync)
    expect(st().syncError).not.toMatch(NEGATION)
    expect(st().syncing).toBe(false)

    /* the loader itself still retries: the next pick loads the chunk */
    await st().importIcs('team.ics', file)
    expect(chunk.loads).toBe(4)
    expect(titled('Planning review')).toMatchObject({
      dayKey: TODAY,
      startMin: 14 * 60,
      endMin: 15 * 60,
    })
    expect(st().chat.at(-1)!.body).toMatch(/^Imported team — 1 event in this window/)
  })

  it('the chip reloads MEW once the offer and the week are written', async () => {
    await returning()
    chunk.failNext = true
    await st().importIcs('team.ics', ics('planning@example', 'Planning review', '1400', '1500'))
    const offer = st().chat.find((m) => m.body === NOT_LOADED.calendarFile)!
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    try {
      st().nudgeAction(offer.id, 'reload')
      expect(st().chat.find((m) => m.id === offer.id)?.resolved).toBe('reload MEW')
      await writesSettled()
      expect(reload).toHaveBeenCalledTimes(1)
      expect((fakeDb.chat.get(offer.id) as { resolved?: string }).resolved).toBe('reload MEW')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('PERF 7 — the calendar and settings actions, cold', () => {
  const visibility = () => st().settings.matrix[CAL].private
  const settingsLine = () => st().chat.filter((m) => m.body === NOT_LOADED.calendarSettings)

  it('a Settings tap before the chunk is in acts once, after it, as it does warm', async () => {
    await returning()
    expect(chunk.loads).toBe(0)

    const tap = st().cycleVisibility(CAL, 'private')
    /* the chunk is on its way: nothing changed yet */
    expect(visibility()).toBe('hidden')
    await tap
    expect(chunk.loads).toBe(1)
    expect(visibility()).toBe('details')
    expect(st().lastSyncAt).toBe(0)

    /* warm: the next tap acts in the same turn */
    void st().cycleVisibility(CAL, 'private')
    expect(visibility()).toBe('busy')
    void st().cycleDefaultTag(CAL)
    expect(st().settings.calendars[0].defaultTag).toBe('private')
    expect(chunk.loads).toBe(1)
    expect(settingsLine()).toHaveLength(0)
  })

  it('taps that arrive while the chunk loads are answered after it, in order, on one load', async () => {
    await returning()
    const taps = [
      st().cycleVisibility(CAL, 'private'),
      st().cycleVisibility(CAL, 'private'),
      st().cycleDefaultTag(CAL),
    ]
    expect(visibility()).toBe('hidden')
    await Promise.all(taps)
    expect(chunk.loads).toBe(1)
    /* hidden → details → busy: each tap once */
    expect(visibility()).toBe('busy')
    expect(st().settings.calendars[0].defaultTag).toBe('private')
  })

  it('a failed load says a reload brings it on the calendar card, and changes nothing; the next tap acts', async () => {
    await returning()
    /* a meeting the calendar brought (hydrate would adopt it before the
       calendar is connected, so it arrives after) */
    useMew.setState({
      blocks: [
        ...st().blocks,
        {
          ...anchor,
          id: 'meeting',
          title: 'Design sync',
          startMin: 780,
          endMin: 825,
          external: { calId: CAL, eventId: 'e1' },
        },
      ],
    })
    const settingsBefore = st().settings

    chunk.failNext = true
    await st().cycleVisibility(CAL, 'private')
    expect(st().settings).toBe(settingsBefore)
    /* the line is said where the tap was: the Settings calendar card shows
       calendarReload, whole, with the "reload MEW" chip (calendarCard.test) */
    expect(st().calendarReload).toBe(NOT_LOADED.calendarSettings)
    expect(st().calendarReload).toMatch(/one reload away: reloading MEW brings them/)
    expect(st().calendarReload).not.toMatch(NEGATION)
    expect(settingsLine()).toEqual([])

    /* removing the calendar while it is still out (manager's ruling): the
       calendar and its meeting stay, and the card keeps the one line */
    chunk.failNext = true
    await st().disconnectCalendar(CAL)
    expect(st().settings.calendars.map((c) => c.id)).toEqual([CAL])
    expect(titled('Design sync')).toBeDefined()
    expect(st().calendarReload).toBe(NOT_LOADED.calendarSettings)
    expect(settingsLine()).toEqual([])

    /* the loader retries: the next tap loads the chunk and acts, and the
       card's line is settled */
    await st().disconnectCalendar(CAL)
    expect(chunk.loads).toBe(3)
    expect(st().settings.calendars).toEqual([])
    expect(titled('Design sync')).toBeUndefined()
    expect(st().calendarReload).toBeNull()
  })

  it('opening the calendar card asks for the chunk once; its taps then act in the same turn', async () => {
    await returning()
    await st().warmCalendar()
    expect(chunk.loads).toBe(1)
    void st().cycleVisibility(CAL, 'private')
    expect(visibility()).toBe('details')
    /* the card opened again: the chunk is in, nothing more to load */
    await st().warmCalendar()
    expect(chunk.loads).toBe(1)
  })

  it('a sync cut off from the chunk keeps the last sync time, backs off, and runs once the chunk lands', async () => {
    await returning()
    /* the last sync that ran, at 9:00 */
    const synced = new Date(2026, 5, 9, 9, 0).getTime()
    useMew.setState({ lastSyncAt: synced })
    chunk.failNext = true
    await st().syncNow()
    expect(st().syncError).toBe(NOT_LOADED.calendarSync)
    /* no sync ran: the card's "synced" time stays 9:00 */
    expect(st().lastSyncAt).toBe(synced)
    expect(chunk.loads).toBe(1)

    /* the tick backs off from the try, as from a sync */
    vi.setSystemTime(AT.getTime() + 60_000)
    st().tick()
    await Promise.resolve()
    expect(chunk.loads).toBe(1)

    /* the card opens: the chunk lands, the line settles, the sync runs */
    remote.events = []
    await st().warmCalendar()
    await vi.waitFor(() => expect(st().lastSyncAt).toBe(AT.getTime() + 60_000))
    expect(st().syncError).toBeNull()
    expect(chunk.loads).toBe(2)
  })

  it('a card line is settled when the chunk lands, whichever use brings it', async () => {
    await returning()
    chunk.failNext = true
    await st().cycleDefaultTag(CAL)
    expect(st().calendarReload).toBe(NOT_LOADED.calendarSettings)
    /* the card opens again (or a sync runs): the chunk lands */
    await st().warmCalendar()
    expect(chunk.loads).toBe(2)
    expect(st().calendarReload).toBeNull()
    expect(st().settings.calendars[0].defaultTag).toBe('work')
  })

  it('connecting Google waits for the chunk, connecting the while; the picked calendar is added in the same turn', async () => {
    await returning()
    st().updateSettings({ calendars: [], matrix: {} })
    remote.calendars = [
      { id: 'studio@example.com', summary: 'Studio', primary: false, readOnly: false },
    ]

    const connect = st().connectGoogle()
    expect(st().connecting).toBe(true)
    await connect
    expect(chunk.loads).toBe(1)
    expect(st().connecting).toBe(false)
    expect(st().googlePicker).toEqual(remote.calendars)

    void st().addGoogleCalendar(remote.calendars[0])
    expect(st().settings.calendars.map((c) => c.id)).toEqual(['studio@example.com'])
    expect(st().googlePicker).toEqual([])
  })

  it('connecting Google with the chunk out: the sync line for the card, connecting cleared; it settles when the chunk lands', async () => {
    await returning()
    st().updateSettings({ calendars: [], matrix: {} })
    chunk.failNext = true
    await st().connectGoogle()
    /* the card shows this line whole, with the chip, with no live calendar
       yet (calendarCard.test) */
    expect(st().syncError).toBe(NOT_LOADED.calendarSync)
    expect(st().connecting).toBe(false)
    expect(st().googlePicker).toBeNull()
    expect(st().chat.filter((m) => m.body === NOT_LOADED.calendarSync)).toEqual([])
    await st().warmCalendar()
    expect(st().syncError).toBeNull()
  })
})
