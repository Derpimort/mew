/* PERF 1, the calendar chunk's cold path (lazy-load-rule.md §5). The calendar's
   network side (adapters/calendar/live.ts: the Google account, the two-way
   sync run, the .ics reader) loads on first use. Each test starts with a fresh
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

import type { RemoteEvent } from '../../adapters/calendar/types'
import type { Block } from '../../domain/types'
import { NOT_LOADED } from '../firstUse'

/* the remote calendar: what it lists, and no network */
const remote = { events: [] as RemoteEvent[] }
vi.mock('../../adapters/calendar/google', () => ({
  googleAccount: () => ({
    authorize: async () => {},
    listCalendars: async () => [],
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
  vi.doMock('../../adapters/calendar/live', countedChunk)
  remote.events = []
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

  it('a failed load gets the graceful reply, and the next ask loads it and succeeds', async () => {
    await returning()
    const offline = () => st().chat.filter((m) => m.body === NOT_LOADED.calendarFile)
    const file = ics('planning@example', 'Planning review', '1400', '1500')

    chunk.failNext = true
    await st().importIcs('team.ics', file)
    expect(offline()).toHaveLength(1)
    expect(titled('Planning review')).toBeUndefined()

    /* still offline: the same line is not repeated */
    chunk.failNext = true
    await st().importIcs('team.ics', file)
    expect(offline()).toHaveLength(1)

    /* a background sync while offline backs off and says when it picks up */
    chunk.failNext = true
    await st().syncNow()
    expect(st().syncError).toBe(NOT_LOADED.calendarSync)
    expect(st().syncing).toBe(false)

    /* back online: the next pick loads the chunk and imports the file */
    await st().importIcs('team.ics', file)
    expect(chunk.loads).toBe(4)
    expect(titled('Planning review')).toMatchObject({
      dayKey: TODAY,
      startMin: 14 * 60,
      endMin: 15 * 60,
    })
    expect(st().chat.at(-1)!.body).toMatch(/^Imported team — 1 event in this window/)
  })
})
