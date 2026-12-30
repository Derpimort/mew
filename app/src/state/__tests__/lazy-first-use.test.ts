/* PERF 1: the calendar's network side and the first-run seed load on first
   use, each in its own chunk. Here each one's first use still works with the
   chunk cold (module state is per file, so both start cold; the offline case
   has its own file, lazy-first-use-offline.test.ts). Fixtures are neutral. */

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

/* the calendar chunk, counted: the first sync below is its first load */
const chunk = { loads: 0 }
vi.mock('../../adapters/calendar/live', async (importOriginal) => {
  chunk.loads++
  return importOriginal()
})

import { useMew } from '../store'
import { dayKey } from '../../domain/time'
import type { Block } from '../../domain/types'

const pristine = useMew.getState()
const AT = new Date(2026, 5, 9, 9, 40) // Tuesday, June 9
const TODAY = '2026-06-09'
const CAL = 'team@example.com'
const st = () => useMew.getState()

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

/** A returning profile (one stored block), no calendar connected yet. */
async function returning() {
  fakeDb.reset()
  fakeDb.blocks.set(anchor.id, anchor)
  fakeDb.settings = { ...pristine.settings }
  useMew.setState({ ...pristine }, true)
  await st().hydrate()
}

beforeEach(() => {
  vi.setSystemTime(AT)
  remote.events = []
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PERF 1 — first use with the chunk cold', () => {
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

    expect(chunk.loads).toBe(0)
    const sync = st().syncNow()
    /* the chunk is on its way: syncing, nothing pulled yet */
    expect(st().syncing).toBe(true)
    expect(st().blocks.some((b) => b.title === 'Design sync')).toBe(false)

    await sync
    expect(chunk.loads).toBe(1)
    expect(st().syncError).toBeNull()
    expect(st().syncing).toBe(false)
    expect(st().blocks.find((b) => b.title === 'Design sync')).toMatchObject({
      dayKey: TODAY,
      startMin: 780,
      endMin: 825,
      external: { calId: CAL, eventId: 'e1' },
    })
    expect(st().chat.some((m) => /1 event arrived from your calendar/.test(m.body))).toBe(true)
  })

  it('a fresh profile seeds its first week', async () => {
    fakeDb.reset()
    useMew.setState({ ...pristine }, true)
    await st().hydrate()
    expect(st().hydrated).toBe(true)
    const today = st().blocks.filter((b) => b.dayKey === dayKey(AT))
    expect(today.length).toBeGreaterThan(0)
    expect(st().memory.length).toBeGreaterThan(0)
    expect(st().chat.length).toBeGreaterThan(0)
    /* and it is stored, so the next start is a returning one */
    expect(fakeDb.blocks.size).toBe(st().blocks.length)
  })
})
