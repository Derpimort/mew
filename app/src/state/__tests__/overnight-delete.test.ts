/* An overnight event is one thing to the owner (task 82): the pull holds its
   evening to 24:00 and its next morning as a second piece, and one delete
   takes both. The tombstones go together, the next sync keeps both off, and
   one undo brings both back. A move stays per piece. Through the real store;
   the Google account is faked, no network. */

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
const st = () => useMew.getState()
const CAL = 'work@acme'
const AT = new Date(2026, 8, 21, 9, 0) // Monday 09:00
const MON = '2026-09-21'
const TUE = '2026-09-22'

/* a 22:00–10:30 flight, as the pull maps it (allDay.ts timedDays) */
const evening: RemoteEvent = {
  eventId: 'red-eye',
  calId: CAL,
  title: 'Flight',
  dayKey: MON,
  startMin: 22 * 60,
  endMin: 24 * 60,
}
const morning: RemoteEvent = {
  ...evening,
  eventId: 'red-eye~morning',
  dayKey: TUE,
  startMin: 0,
  endMin: 10 * 60 + 30,
}

const WORK: ConnectedCalendar = {
  id: CAL,
  name: 'Google · Work',
  who: 'me',
  provider: 'google',
  kind: 'live',
  defaultTag: 'work',
}
const HIDDEN = { work: 'hidden', private: 'hidden', health: 'hidden' } as const
/* one stored block keeps hydrate on the loaded path */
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

const flights = () =>
  st()
    .blocks.filter((b) => b.title === 'Flight')
    .map((b) => [b.dayKey, b.startMin, b.endMin, b.external?.eventId])
const tombstones = () => (st().settings.dismissedEvents ?? []).filter((k) => k.includes('red-eye'))

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(AT)
  google.events = [evening, morning]
  await freshStore(useMew, {
    at: AT,
    blocks: [anchor],
    pristine,
    settings: {
      googleClientId: 'cid-123',
      sustenance: 'off',
      calendars: [WORK],
      matrix: { [CAL]: HIDDEN },
    },
  })
  for (let i = 0; i < 20 && st().syncing; i++) await Promise.resolve()
  useMew.setState({ syncing: false })
  await st().syncNow()
})

afterEach(() => vi.useRealTimers())

describe('one delete takes an overnight event whole', () => {
  it('the pull holds the evening and the next morning', () => {
    expect(flights()).toEqual([
      [MON, 22 * 60, 24 * 60, 'red-eye'],
      [TUE, 0, 10 * 60 + 30, 'red-eye~morning'],
    ])
  })

  it('deleting the evening takes the morning too; the next sync keeps both off', async () => {
    const id = st().blocks.find((b) => b.external?.eventId === 'red-eye')!.id
    st().removeBlock(id)
    expect(flights()).toEqual([])
    expect(tombstones().sort()).toEqual([`${CAL}:red-eye`, `${CAL}:red-eye~morning`])
    const said = st().chat.at(-1)!.body
    expect(said).toContain('Flight (today 22:00)')
    expect(said).toContain('Flight (Tuesday 0:00)')
    await st().syncNow()
    expect(flights()).toEqual([])
  })

  it('asked in chat, the delete takes the event whole and says both went', async () => {
    await st().speak('remove Flight')
    await settle((ms) => vi.advanceTimersByTime(ms))
    /* one event, asked about once: no "which one?" between its two pieces */
    expect(st().chat.at(-1)!.body).toBe(
      'Removed — Flight (today 22:00), Flight (Tuesday 0:00). (2 from a connected calendar — it stays off the week through the next sync.)'
    )
    expect(flights()).toEqual([])
    expect(tombstones().sort()).toEqual([`${CAL}:red-eye`, `${CAL}:red-eye~morning`])
  })

  it('deleting the morning takes the evening too', () => {
    const id = st().blocks.find((b) => b.external?.eventId === 'red-eye~morning')!.id
    st().removeBlock(id)
    expect(flights()).toEqual([])
    expect(tombstones().sort()).toEqual([`${CAL}:red-eye`, `${CAL}:red-eye~morning`])
  })

  it('one undo brings both back, and the next sync reads both from the calendar again', async () => {
    const id = st().blocks.find((b) => b.external?.eventId === 'red-eye')!.id
    st().removeBlock(id)
    await st().speak('undo that')
    await settle((ms) => vi.advanceTimersByTime(ms))
    expect(flights()).toHaveLength(2)
    expect(tombstones()).toEqual([])
    await st().syncNow()
    expect(flights()).toEqual([
      [MON, 22 * 60, 24 * 60, 'red-eye'],
      [TUE, 0, 10 * 60 + 30, 'red-eye~morning'],
    ])
  })

  it('a move stays per piece: the evening becomes MEW’s own, and the morning stays the calendar’s', () => {
    const id = st().blocks.find((b) => b.external?.eventId === 'red-eye')!.id
    st().dragMove(id, MON, 20 * 60)
    expect(tombstones()).toEqual([`${CAL}:red-eye`])
    expect(st().blocks.find((b) => b.id === id)!.external).toBeUndefined()
    expect(flights()).toContainEqual([TUE, 0, 10 * 60 + 30, 'red-eye~morning'])
  })
})
