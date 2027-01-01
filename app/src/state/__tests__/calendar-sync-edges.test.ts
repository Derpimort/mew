/* #80 m11, through the REAL store: syncNow read the tombstones before the
   pull, so an event the owner took over while the fetch was in flight came
   back as a second block. The Google account is faked with a listing that
   waits on the test, which drags the event during that wait. No network. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ConnectedCalendar } from '../../domain/types'
import type { RemoteEvent } from '../../adapters/calendar/types'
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

/* the listing answers when the test says so; nothing is pushed (all hidden) */
const google = {
  events: [] as RemoteEvent[],
  gate: null as Promise<void> | null,
  listed: 0,
}
vi.mock('../../adapters/calendar/google', () => ({
  googleAccount: () => ({
    authorize: async () => {},
    listCalendars: async () => [],
    listEvents: async (calId: string) => {
      google.listed++
      if (google.gate) await google.gate
      return google.events.filter((e) => e.calId === calId)
    },
    createEvent: async () => 'g-1',
    updateEvent: async () => {},
    deleteEvent: async () => {},
  }),
}))

import { makeExecutor, useMew } from '../store'
import { runTool } from '../../adapters/model/tools'

const pristine = useMew.getState()
const CAL = 'work@acme'
const AT = new Date(2026, 8, 21, 9, 0) // Monday 09:00
const MON = '2026-09-21'

const review: RemoteEvent = {
  eventId: 'ev-review',
  calId: CAL,
  title: 'Design review',
  dayKey: MON,
  startMin: 10 * 60,
  endMin: 11 * 60,
}

const imported: Block = {
  id: 'review',
  title: 'Design review',
  tag: 'work',
  dayKey: MON,
  startMin: 10 * 60,
  endMin: 11 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [CAL],
  estimateSource: 'user',
  external: { calId: CAL, eventId: 'ev-review' },
}

const st = () => useMew.getState()

const WORK: ConnectedCalendar = {
  id: CAL,
  name: 'Google · Work',
  who: 'me',
  provider: 'google',
  kind: 'live',
  defaultTag: 'work',
}
const FAMILY: ConnectedCalendar = {
  ...WORK,
  id: 'family@home',
  name: 'Google · Family',
  defaultTag: 'private',
}
/* one stored block keeps hydrate on the loaded path (an empty database
   takes the fresh-seed branch, which replaces these settings) */
const anchor: Block = {
  id: 'anchor',
  title: 'Deep work',
  tag: 'work',
  dayKey: MON,
  startMin: 7 * 60,
  endMin: 8 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}
const HIDDEN = { work: 'hidden', private: 'hidden', health: 'hidden' } as const

async function boot(blocks: Block[], calendars = [WORK]) {
  await freshStore(useMew, {
    at: AT,
    blocks: [anchor, ...blocks],
    pristine,
    settings: {
      googleClientId: 'cid-123',
      sustenance: 'off',
      calendars,
      matrix: Object.fromEntries(calendars.map((c) => [c.id, HIDDEN])),
    },
  })
  /* hydrate may start a sync of its own: let it finish before the test's */
  for (let i = 0; i < 20 && st().syncing; i++) await Promise.resolve()
  useMew.setState({ syncing: false })
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(AT)
  google.events = [review]
  google.gate = null
  google.listed = 0
  await boot([imported])
})

afterEach(() => vi.useRealTimers())

describe('#80 m11 — a takeover during a fetch', () => {
  it('an event taken over during a fetch stays taken over', async () => {
    let release!: () => void
    google.gate = new Promise((resolve) => (release = resolve))
    const listedBefore = google.listed
    const sync = st().syncNow()
    /* the calendar's network side loads on first use (PERF 1), so the fetch
       starts once that chunk is in */
    await vi.waitFor(() => expect(google.listed).toBe(listedBefore + 1)) // the fetch is in flight

    /* the owner drags the meeting to 14:00 while the calendar answers */
    st().dragMove('review', MON, 14 * 60)
    const owned = st().blocks.find((b) => b.id === 'review')!
    expect(owned.external).toBeUndefined()
    expect(st().settings.dismissedEvents).toContain(`${CAL}:ev-review`)

    release()
    await sync

    const reviews = st().blocks.filter((b) => b.title === 'Design review')
    expect(reviews).toHaveLength(1)
    expect(reviews[0]).toMatchObject({ id: 'review', startMin: 14 * 60 })
    expect(reviews[0].external).toBeUndefined()
  })

  it('control: with no takeover, the same fetch keeps the one imported block', async () => {
    await st().syncNow()
    const reviews = st().blocks.filter((b) => b.title === 'Design review')
    expect(reviews).toHaveLength(1)
    expect(reviews[0].external).toEqual({ calId: CAL, eventId: 'ev-review' })
  })
})

describe('#80 m12 — one meeting on two calendars, through the store', () => {
  const copies: RemoteEvent[] = [
    { ...review, eventId: 'a1', iCalUID: 'meet-1' },
    { ...review, eventId: 'b1', calId: FAMILY.id, iCalUID: 'meet-1' },
  ]

  beforeEach(async () => {
    google.events = copies
    await boot([], [WORK, FAMILY])
    await st().syncNow()
  })

  const reviews = () => st().blocks.filter((b) => b.title === 'Design review')

  it('the pull lands one block that names both calendars', () => {
    expect(reviews()).toHaveLength(1)
    expect(reviews()[0]).toMatchObject({
      calendarRefs: [CAL, FAMILY.id],
      external: { calId: CAL, eventId: 'a1', alsoOn: [{ calId: FAMILY.id, eventId: 'b1' }] },
    })
  })

  it('taking it over tombstones both copies, so neither comes back', async () => {
    const id = reviews()[0].id
    st().dragMove(id, MON, 14 * 60)
    expect(st().settings.dismissedEvents).toEqual(
      expect.arrayContaining([`${CAL}:a1`, `${FAMILY.id}:b1`])
    )
    await st().syncNow()
    expect(reviews()).toHaveLength(1)
    expect(reviews()[0]).toMatchObject({ id, startMin: 14 * 60 })
    expect(reviews()[0].external).toBeUndefined()
  })

  it('undo brings the meeting back on both calendars and lifts both tombstones', async () => {
    const id = reviews()[0].id
    st().dragMove(id, MON, 14 * 60)
    await st().speak('undo that')
    await settle((ms) => vi.advanceTimersByTime(ms))
    expect(st().settings.dismissedEvents ?? []).not.toContain(`${CAL}:a1`)
    expect(st().settings.dismissedEvents ?? []).not.toContain(`${FAMILY.id}:b1`)
    await st().syncNow()
    expect(reviews()).toHaveLength(1)
    expect(reviews()[0].external?.alsoOn).toEqual([
      { calId: FAMILY.id, eventId: 'b1', iCalUID: 'meet-1' },
    ])
  })

  it('disconnecting one calendar keeps the meeting on the other', () => {
    const id = reviews()[0].id
    st().disconnectCalendar(CAL)
    expect(reviews()).toHaveLength(1)
    expect(reviews()[0]).toMatchObject({
      id,
      calendarRefs: [FAMILY.id],
      external: { calId: FAMILY.id, eventId: 'b1' },
    })
  })
})

describe('task 170 B2 — the way back after a split, then the next sync', () => {
  const tick = () => settle((ms) => vi.advanceTimersByTime(ms))
  const review = () => st().blocks.find((b) => b.id === 'review')!
  const week = () => st().blocks.filter((b) => b.id !== 'anchor')
  const said = () => st().chat.at(-1)!.body
  const split = async () => {
    await st().speak('split the design review around 10:30-10:45')
    await tick()
    expect(week()).toHaveLength(2)
    expect(review().external).toBeUndefined() // MEW's own copy now
  }
  const pickBack = async () => {
    const offer = st()
      .chat.filter((m) => m.choices?.length)
      .at(-1)!
    const back = offer.choices!.find((c) => c.label === 'put it back')!
    await st().pickChoice(offer.id, back.id)
    await tick()
  }

  it("a copy renamed since stays MEW's own: the sync keeps its new name and brings no second block", async () => {
    await split()
    await runTool(
      'edit_block',
      { query: 'design review', at: '10:00', title: 'Roadmap review' },
      await makeExecutor()
    )
    await tick()
    await pickBack()
    expect(review()).toMatchObject({ title: 'Roadmap review', startMin: 10 * 60, endMin: 11 * 60 })
    expect(review().external).toBeUndefined()
    expect(st().settings.dismissedEvents).toContain(`${CAL}:ev-review`)
    expect(said()).toBe(
      "Back where it was — Roadmap review 10:00–11:00. Your changes since stay: its new name. Roadmap review stays MEW's own copy with your edits, and your calendar keeps the original."
    )
    const back = week()
    await st().syncNow()
    expect(week()).toEqual(back)
  })

  it('control: a copy untouched since is linked again, and the sync keeps it as the event', async () => {
    await split()
    await pickBack()
    expect(review()).toEqual({ ...imported, tagBy: review().tagBy })
    expect(st().settings.dismissedEvents ?? []).not.toContain(`${CAL}:ev-review`)
    expect(said()).toBe(
      'Back as it was — Design review 10:00–11:00, your calendar events linked to your calendar again.'
    )
    await st().syncNow()
    expect(week()).toHaveLength(1)
    expect(review()).toMatchObject({
      title: 'Design review',
      external: { calId: CAL, eventId: 'ev-review' },
    })
  })
})
