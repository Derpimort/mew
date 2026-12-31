/* A disconnect deletes each of MEW's events in that calendar once. Disconnecting
   a live calendar deletes the events MEW put there, then forgets the
   calendar's ledger. A sync that runs meanwhile (the one a cut-off load owed,
   or a first sync that waited on the same chunk load as the tap) read the
   ledger, found that calendar's rows and planned a DELETE of its own for
   each, so every event was deleted twice. The fake calendar answers a repeat
   as Google does (410 Gone, which the adapter takes as done) and counts every
   call. Each test starts with a fresh module registry, so the calendar chunk
   is cold; each awaits what it drives. Fixtures are neutral. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  notifyMock,
  storageMock,
} from './storeHarness'
import type { RemoteEvent, SyncEntry } from '../../adapters/calendar/types'
import type { Block } from '../../domain/types'
import { NOT_LOADED } from '../firstUse'

/* the ledger of what MEW pushed where, kept as the store writes it */
const ledger = vi.hoisted(() => ({ rows: [] as SyncEntry[] }))
vi.mock('../../adapters/storage', () => {
  const base = storageMock()
  return {
    ...base,
    createDexieStorage: () => ({
      ...base.createDexieStorage(),
      loadSyncMap: async () => [...ledger.rows],
      saveSyncMap: async (put: SyncEntry[], removeIds: string[]) => {
        const putIds = new Set(put.map((p) => p.id))
        ledger.rows = [
          ...ledger.rows.filter((r) => !putIds.has(r.id) && !removeIds.includes(r.id)),
          ...put,
        ]
      },
      deleteSyncForCalendar: async (calId: string) => {
        ledger.rows = ledger.rows.filter((r) => r.calId !== calId)
      },
    }),
  }
})
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

/* the remote calendar: what it lists, and every DELETE it is sent. A DELETE of
   an event already deleted answers 410, which the adapter takes as done
   (google.ts), so the fake resolves it and counts it as gone */
const remote = {
  events: [] as RemoteEvent[],
  listed: [] as string[],
  deletes: [] as string[],
  gone: 0,
}
vi.mock('../../adapters/calendar/google', () => ({
  googleAccount: () => ({
    authorize: async () => {},
    listCalendars: async () => [],
    listEvents: async (calId: string) => {
      remote.listed.push(calId)
      return remote.events.filter((e) => e.calId === calId)
    },
    createEvent: async () => 'created',
    updateEvent: async () => {},
    deleteEvent: async (calId: string, eventId: string) => {
      const key = `${calId}/${eventId}`
      if (remote.deletes.includes(key)) remote.gone++
      remote.deletes.push(key)
      remote.events = remote.events.filter((e) => !(e.calId === calId && e.eventId === eventId))
    },
  }),
}))

/* the chunk, with a switch that makes its next load fail as a browser fails
   to fetch a chunk while offline */
const chunk = { failNext: false }
const countedChunk = async (importOriginal: () => Promise<unknown>) => {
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
const WORK = 'work@example.com'
const FAMILY = 'family@example.com'

/* three of MEW's own blocks, each pushed to Work in an earlier sync */
const mine: Block[] = [
  ['b1', 'Deep work', 540, 600],
  ['b2', 'Report draft', 660, 720],
  ['b3', 'Planning', 840, 900],
].map(([id, title, startMin, endMin]) => ({
  id: id as string,
  title: title as string,
  tag: 'work',
  dayKey: TODAY,
  startMin: startMin as number,
  endMin: endMin as number,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}))

/** A returning profile with two live calendars: Work shows work blocks and
    holds the three MEW pushed there, with their ledger rows; Family shows
    none of them. */
async function pushedToWork() {
  fakeDb.reset()
  for (const b of mine) fakeDb.blocks.set(b.id, b)
  await st().hydrate()
  const live = (id: string, name: string) =>
    ({ id, name, who: 'me', provider: 'google', kind: 'live', defaultTag: 'work' }) as const
  st().updateSettings({
    googleClientId: 'client-id',
    calendars: [live(WORK, 'Google · Work'), live(FAMILY, 'Google · Family')],
    matrix: {
      [WORK]: { work: 'details', private: 'hidden', health: 'hidden' },
      [FAMILY]: { work: 'hidden', private: 'hidden', health: 'hidden' },
    },
  })
  remote.events = mine.map((b) => ({
    eventId: `ev-${b.id}`,
    calId: WORK,
    title: b.title,
    dayKey: b.dayKey,
    startMin: b.startMin,
    endMin: b.endMin,
    mewBlockId: b.id,
  }))
  ledger.rows = mine.map((b) => ({
    id: `${b.id}:${WORK}`,
    blockId: b.id,
    calId: WORK,
    eventId: `ev-${b.id}`,
    hash: `${b.title}|${b.dayKey}|${b.startMin}|${b.endMin}`,
  }))
}

/** the disconnect's own clean-up is done: Work's ledger is forgotten */
const workForgotten = () =>
  vi.waitFor(() => expect(ledger.rows.filter((r) => r.calId === WORK)).toEqual([]))

const eachOnce = mine.map((b) => `${WORK}/ev-${b.id}`)

beforeEach(async () => {
  vi.setSystemTime(AT)
  vi.resetModules()
  vi.doMock('../calendarChunk', countedChunk)
  remote.events = []
  remote.listed = []
  remote.deletes = []
  remote.gone = 0
  ledger.rows = []
  chunk.failNext = false
  ;({ useMew } = await import('../store'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe("a disconnect deletes each of MEW's events in that calendar once", () => {
  it('with a sync owed: the disconnect brings the chunk, the owed sync runs on Family, and each event is deleted once', async () => {
    await pushedToWork()
    /* a sync cut off from the chunk: one is owed */
    chunk.failNext = true
    await st().syncNow()
    expect(st().syncError).toBe(NOT_LOADED.calendarSync)

    await st().disconnectCalendar(WORK)
    await vi.waitFor(() => {
      expect(st().lastSyncAt).toBe(AT.getTime())
      expect(st().syncing).toBe(false)
    })
    expect(remote.listed).toEqual([FAMILY])
    await workForgotten()

    expect(remote.deletes.toSorted()).toEqual(eachOnce)
    expect(remote.gone).toBe(0)
    expect(remote.events).toEqual([])
  })

  it('on a slow first load: a disconnect tapped while the first sync waits for the chunk deletes each event once', async () => {
    await pushedToWork()
    const sync = st().syncNow()
    const tap = st().disconnectCalendar(WORK)
    await Promise.all([sync, tap])
    expect(st().lastSyncAt).toBe(AT.getTime())
    expect(remote.listed).toEqual([FAMILY])
    await workForgotten()

    expect(remote.deletes.toSorted()).toEqual(eachOnce)
    expect(remote.gone).toBe(0)
    expect(remote.events).toEqual([])
  })

  it('a sync after the disconnect leaves Work alone, and a calendar still connected keeps its own clean-up', async () => {
    await pushedToWork()
    await st().disconnectCalendar(WORK)
    await workForgotten()
    expect(remote.deletes.toSorted()).toEqual(eachOnce)

    /* Family holds an event MEW put there for a block since hidden from it:
       the sync takes it back, as before */
    remote.events = [
      {
        eventId: 'ev-family',
        calId: FAMILY,
        title: 'Deep work',
        dayKey: TODAY,
        startMin: 540,
        endMin: 600,
        mewBlockId: 'b1',
      },
    ]
    ledger.rows = [
      {
        id: `b1:${FAMILY}`,
        blockId: 'b1',
        calId: FAMILY,
        eventId: 'ev-family',
        hash: `Deep work|${TODAY}|540|600`,
      },
    ]
    remote.deletes = []
    await st().syncNow()
    expect(remote.deletes).toEqual([`${FAMILY}/ev-family`])
    expect(ledger.rows).toEqual([])
    expect(remote.gone).toBe(0)
  })
})

/* Task 198: the events of the weeks before this one stay on the calendar as
   its history, and a disconnect says it leaves them. A past week's row leaves
   the ledger only at the first sync after its week has ended, so a disconnect
   in between (the week has just turned, or this device's syncs have been
   failing) still finds it there: the disconnect deletes only from the
   window's Monday on. */
describe('task 198: a disconnect leaves the events of the weeks before this one', () => {
  it("a past week's row still in the ledger: its event stays, the window's go (from Monday on), and the ledger forgets both", async () => {
    await pushedToWork()
    const pushed = (blockId: string, title: string, dayKey: string) => {
      remote.events = [
        ...remote.events,
        {
          eventId: `ev-${blockId}`,
          calId: WORK,
          title,
          dayKey,
          startMin: 540,
          endMin: 600,
          mewBlockId: blockId,
        },
      ]
      ledger.rows = [
        ...ledger.rows,
        {
          id: `${blockId}:${WORK}`,
          blockId,
          calId: WORK,
          eventId: `ev-${blockId}`,
          hash: `${title}|${dayKey}|540|600`,
        },
      ]
    }
    pushed('b0', 'Weekly review', '2026-06-07') // last Sunday, the day before the window
    pushed('b4', 'Standup', '2026-06-08') // this Monday, the window's first day

    await st().disconnectCalendar(WORK)
    await workForgotten()
    expect(remote.deletes.toSorted(), "the window's events go, last week's stays").toEqual(
      [...eachOnce, `${WORK}/ev-b4`].toSorted()
    )
    expect(remote.events.map((e) => e.eventId)).toEqual(['ev-b0'])
  })
})
